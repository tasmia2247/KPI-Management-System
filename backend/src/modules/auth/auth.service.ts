import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { IsNull, LessThan, Repository } from 'typeorm';
import type { AuthUser } from '../../common/auth.js';
import { CACHE, CacheService } from '../../common/cache.service.js';
import { env } from '../../config/env.js';
import {
  Employee,
  PasswordResetToken,
  Session,
  User,
} from '../../entities/index.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

// Compared against when the account does not exist, to equalise timing.
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', 4);

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(Employee) private readonly employees: Repository<Employee>,
    @InjectRepository(PasswordResetToken)
    private readonly resetTokens: Repository<PasswordResetToken>,
    private readonly jwt: JwtService,
    private readonly cache: CacheService,
    private readonly settings: SettingsService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
  ) {}

  hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, env.auth.bcryptRounds);
  }

  async assertPasswordPolicy(password: string): Promise<void> {
    const min = await this.settings.get('security.passwordMinLength');
    const ok =
      password.length >= min &&
      password.length <= 128 &&
      /[a-z]/.test(password) &&
      /[A-Z]/.test(password) &&
      /\d/.test(password);
    if (!ok) {
      throw new BadRequestException(
        `Password must be at least ${min} characters and include an upper-case letter, a lower-case letter and a number.`,
      );
    }
  }

  generateTempPassword(): string {
    // 16 URL-safe chars plus a guaranteed mix that satisfies the policy.
    return `${randomBytes(12).toString('base64url')}aA1`;
  }

  async login(
    email: string,
    password: string,
    meta: RequestMeta,
  ): Promise<{ tokens: TokenPair; user: AuthUser }> {
    const normalised = email.trim().toLowerCase();
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.email = :email', { email: normalised })
      .getOne();

    const invalid = new UnauthorizedException({
      code: 'INVALID_CREDENTIALS',
      message: 'Incorrect email or password.',
    });

    if (!user) {
      await bcrypt.compare(password, DUMMY_HASH);
      await this.audit.log({
        actor: null,
        action: 'LOGIN_FAILED',
        entityType: 'User',
        newValue: { email: normalised, cause: 'unknown_account', ip: meta.ip },
      });
      throw invalid;
    }

    const actor = { id: user.id, email: user.email, role: user.role, ...meta };

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const minutes = Math.ceil(
        (user.lockedUntil.getTime() - Date.now()) / 60_000,
      );
      await this.audit.log({
        actor,
        action: 'LOGIN_BLOCKED_LOCKED',
        entityType: 'User',
        entityId: user.id,
      });
      throw new UnauthorizedException({
        code: 'ACCOUNT_LOCKED',
        message: `This account is temporarily locked after repeated failed sign-ins. Try again in ${minutes} minute(s) or contact the Super Admin.`,
      });
    }

    const matches = await bcrypt.compare(password, user.passwordHash);
    if (!matches || !user.isActive) {
      if (!matches) {
        const max = await this.settings.get('security.maxFailedLogins');
        const lockMinutes = await this.settings.get('security.lockoutMinutes');
        const count = user.failedLoginCount + 1;
        const lock = count >= max;
        await this.users.update(user.id, {
          failedLoginCount: lock ? 0 : count,
          lockedUntil: lock
            ? new Date(Date.now() + lockMinutes * 60_000)
            : null,
        });
        await this.audit.log({
          actor,
          action: lock ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
          entityType: 'User',
          entityId: user.id,
          newValue: { failedAttempts: count },
        });
      } else {
        await this.audit.log({
          actor,
          action: 'LOGIN_BLOCKED_INACTIVE',
          entityType: 'User',
          entityId: user.id,
        });
      }
      throw invalid;
    }

    await this.users.update(user.id, {
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
    });

    const secret = randomBytes(32).toString('hex');
    const session = await this.sessions.save(
      this.sessions.create({
        userId: user.id,
        tokenHash: sha256(secret),
        expiresAt: new Date(
          Date.now() + env.auth.refreshTtlDays * 86_400_000,
        ),
        ip: meta.ip ?? null,
        userAgent: meta.userAgent?.slice(0, 400) ?? null,
      }),
    );

    await this.audit.log({
      actor,
      action: 'LOGIN',
      entityType: 'User',
      entityId: user.id,
    });

    return {
      tokens: {
        accessToken: await this.signAccess(user.id, session.id),
        refreshToken: `${session.id}.${secret}`,
      },
      user: await this.loadPrincipal(user.id, session.id),
    };
  }

  private signAccess(userId: string, sessionId: string): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, sid: sessionId },
      { expiresIn: `${env.auth.accessTtlMinutes}m` },
    );
  }

  /**
   * Issues a new access token for a live session and records activity.
   * Sessions idle for longer than the configured timeout are revoked (FR-1.6).
   */
  async refresh(refreshToken: string | undefined): Promise<string> {
    const expired = new UnauthorizedException({
      code: 'SESSION_EXPIRED',
      message: 'Your session has expired. Please sign in again.',
    });
    const [sessionId, secret] = (refreshToken ?? '').split('.');
    if (!sessionId || !secret || !/^[0-9a-f-]{36}$/.test(sessionId)) {
      throw expired;
    }
    const session = await this.sessions.findOne({ where: { id: sessionId } });
    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      throw expired;
    }
    const given = Buffer.from(sha256(secret));
    const stored = Buffer.from(session.tokenHash);
    if (given.length !== stored.length || !timingSafeEqual(given, stored)) {
      throw expired;
    }
    const idleMinutes = await this.settings.get('security.sessionIdleMinutes');
    if (Date.now() - session.lastActivityAt.getTime() > idleMinutes * 60_000) {
      await this.revokeSession(session.id, session.userId);
      throw new UnauthorizedException({
        code: 'SESSION_IDLE',
        message: 'You were signed out after a period of inactivity.',
      });
    }
    await this.sessions.update(session.id, { lastActivityAt: new Date() });
    return this.signAccess(session.userId, session.id);
  }

  async verifyAccess(token: string): Promise<{ sub: string; sid: string }> {
    return this.jwt.verifyAsync(token);
  }

  /**
   * Resolves the authenticated principal. Cached per session for a short TTL
   * so ordinary requests do not hit the database for authentication; the
   * cache is invalidated on logout and on any account or master-data change.
   */
  loadPrincipal(userId: string, sessionId: string): Promise<AuthUser> {
    return this.cache.wrap(
      `${CACHE.principal.ns}:${userId}:${sessionId}`,
      CACHE.principal.ttl,
      async () => {
        const [user, session] = await Promise.all([
          this.users.findOne({ where: { id: userId } }),
          this.sessions.findOne({ where: { id: sessionId, userId } }),
        ]);
        if (
          !user?.isActive ||
          !session ||
          session.revokedAt ||
          session.expiresAt < new Date()
        ) {
          throw new UnauthorizedException({
            code: 'SESSION_EXPIRED',
            message: 'Your session has expired. Please sign in again.',
          });
        }
        const employee = user.employeeId
          ? await this.employees.findOne({ where: { id: user.employeeId } })
          : null;
        return {
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          role: user.role,
          employeeId: employee?.id ?? null,
          departmentId: employee?.departmentId ?? null,
          sessionId,
          mustChangePassword: user.mustChangePassword,
        };
      },
    );
  }

  async revokeSession(sessionId: string, userId: string): Promise<void> {
    await this.sessions.update(
      { id: sessionId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    this.cache.invalidate(`${CACHE.principal.ns}:${userId}`);
  }

  async revokeAllSessions(userId: string): Promise<void> {
    await this.sessions.update(
      { userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    this.cache.invalidate(`${CACHE.principal.ns}:${userId}`);
  }

  async logout(user: AuthUser): Promise<void> {
    await this.revokeSession(user.sessionId, user.id);
    await this.audit.log({
      actor: user,
      action: 'LOGOUT',
      entityType: 'User',
      entityId: user.id,
    });
  }

  async changePassword(
    user: AuthUser,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const row = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.id = :id', { id: user.id })
      .getOneOrFail();
    if (!(await bcrypt.compare(currentPassword, row.passwordHash))) {
      throw new BadRequestException('Your current password is not correct.');
    }
    if (currentPassword === newPassword) {
      throw new BadRequestException(
        'The new password must be different from the current one.',
      );
    }
    await this.assertPasswordPolicy(newPassword);
    await this.users.update(user.id, {
      passwordHash: await this.hashPassword(newPassword),
      mustChangePassword: false,
      passwordChangedAt: new Date(),
    });
    // Sign out every other device; keep the current session alive.
    await this.sessions
      .createQueryBuilder()
      .update()
      .set({ revokedAt: new Date() })
      .where('user_id = :uid AND id <> :sid AND revoked_at IS NULL', {
        uid: user.id,
        sid: user.sessionId,
      })
      .execute();
    this.cache.invalidate(`${CACHE.principal.ns}:${user.id}`);
    await this.audit.log({
      actor: user,
      action: 'PASSWORD_CHANGED',
      entityType: 'User',
      entityId: user.id,
    });
  }

  /** Always succeeds from the caller's view, to avoid account enumeration. */
  async forgotPassword(email: string, meta: RequestMeta): Promise<void> {
    const user = await this.users.findOne({
      where: { email: email.trim().toLowerCase(), isActive: true },
    });
    if (!user) return;
    const token = randomBytes(32).toString('hex');
    await this.resetTokens.insert({
      userId: user.id,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + 30 * 60_000),
    });
    const link = `${env.appUrl}/reset-password?token=${token}`;
    const sent = await this.notifications.sendMail(
      user.email,
      'KPI Management System — password reset',
      `A password reset was requested for your account.\n\nOpen this link within 30 minutes to choose a new password:\n${link}\n\nIf you did not request this, you can ignore this email.`,
    );
    if (!sent && !env.isProd) {
      // Development convenience only: no SMTP server configured.
      this.logger.warn(`Password reset link for ${user.email}: ${link}`);
    }
    await this.audit.log({
      actor: { id: user.id, email: user.email, role: user.role, ...meta },
      action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'User',
      entityId: user.id,
      newValue: { emailSent: sent },
    });
  }

  async resetPassword(
    token: string,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<void> {
    const row = await this.resetTokens.findOne({
      where: { tokenHash: sha256(token) },
      relations: { user: true },
    });
    if (!row || row.usedAt || row.expiresAt < new Date() || !row.user.isActive) {
      throw new BadRequestException(
        'This reset link is invalid or has expired. Please request a new one.',
      );
    }
    await this.assertPasswordPolicy(newPassword);
    await this.users.update(row.userId, {
      passwordHash: await this.hashPassword(newPassword),
      mustChangePassword: false,
      passwordChangedAt: new Date(),
      failedLoginCount: 0,
      lockedUntil: null,
    });
    await this.resetTokens.update(row.id, { usedAt: new Date() });
    await this.revokeAllSessions(row.userId);
    await this.audit.log({
      actor: {
        id: row.user.id,
        email: row.user.email,
        role: row.user.role,
        ...meta,
      },
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: row.userId,
    });
  }

  /** Housekeeping, run by the scheduler. */
  async purgeExpired(): Promise<number> {
    const cutoff = new Date(Date.now() - 30 * 86_400_000);
    const s = await this.sessions.delete({ expiresAt: LessThan(cutoff) });
    const t = await this.resetTokens.delete({ expiresAt: LessThan(cutoff) });
    return (s.affected ?? 0) + (t.affected ?? 0);
  }
}
