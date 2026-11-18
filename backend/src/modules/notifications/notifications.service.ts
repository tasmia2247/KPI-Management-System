import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import nodemailer, { type Transporter } from 'nodemailer';
import { type EntityManager, In, Repository } from 'typeorm';
import type { AuthUser } from '../../common/auth.js';
import { NotificationType, Role } from '../../common/enums.js';
import { Page, pageParams } from '../../common/http.js';
import { env } from '../../config/env.js';
import { Notification, User } from '../../entities/index.js';

export interface NotifyInput {
  userIds: string[];
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  /** Stable key that makes a scheduled reminder idempotent per user. */
  dedupKey?: string;
  manager?: EntityManager;
}

/**
 * In-app notifications are mandatory; email is sent as well only when SMTP is
 * configured (FR-10.1, FR-10.2). Email failures never fail the business action.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly mailer: Transporter | null;

  constructor(
    @InjectRepository(Notification)
    private readonly repo: Repository<Notification>,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {
    this.mailer = env.smtp.host
      ? nodemailer.createTransport({
          host: env.smtp.host,
          port: env.smtp.port,
          secure: env.smtp.secure,
          auth: env.smtp.user
            ? { user: env.smtp.user, pass: env.smtp.password }
            : undefined,
        })
      : null;
  }

  get emailEnabled(): boolean {
    return this.mailer !== null;
  }

  async notify(input: NotifyInput): Promise<void> {
    const userIds = [...new Set(input.userIds)].filter(Boolean);
    if (!userIds.length) return;
    const repo = input.manager
      ? input.manager.getRepository(Notification)
      : this.repo;
    const result = await repo
      .createQueryBuilder()
      .insert()
      .values(
        userIds.map((userId) => ({
          userId,
          type: input.type,
          title: input.title,
          message: input.message,
          link: input.link ?? null,
          dedupKey: input.dedupKey ? `${input.dedupKey}:${userId}` : null,
          emailStatus: this.mailer ? null : ('SKIPPED' as const),
        })),
      )
      .orIgnore()
      .returning(['id', 'userId'])
      .execute();

    if (this.mailer) {
      const inserted = result.raw as { id: string; user_id: string }[];
      // Fire and forget: delivery must not block or fail the request.
      void this.sendEmails(inserted, input);
    }
  }

  private async sendEmails(
    rows: { id: string; user_id: string }[],
    input: NotifyInput,
  ): Promise<void> {
    if (!rows.length || !this.mailer) return;
    const users = await this.users.find({
      where: { id: In(rows.map((r) => r.user_id)), isActive: true },
      select: ['id', 'email'],
    });
    const emailById = new Map(users.map((u) => [u.id, u.email]));
    for (const row of rows) {
      const to = emailById.get(row.user_id);
      if (!to) continue;
      try {
        await this.mailer.sendMail({
          from: env.smtp.from,
          to,
          subject: `[KPI] ${input.title}`,
          text: `${input.message}\n\n${input.link ? env.appUrl + input.link : env.appUrl}`,
        });
        await this.repo.update(row.id, { emailStatus: 'SENT' });
      } catch (err) {
        this.logger.error(
          `Email notification ${row.id} to ${to} failed: ${(err as Error).message}`,
        );
        await this.repo.update(row.id, { emailStatus: 'FAILED' });
      }
    }
  }

  /** Sends a transactional email (e.g. password reset). Returns success. */
  async sendMail(to: string, subject: string, text: string): Promise<boolean> {
    if (!this.mailer) return false;
    try {
      await this.mailer.sendMail({ from: env.smtp.from, to, subject, text });
      return true;
    } catch (err) {
      this.logger.error(`Email to ${to} failed: ${(err as Error).message}`);
      return false;
    }
  }

  async userIdsForEmployees(
    employeeIds: (string | null | undefined)[],
  ): Promise<string[]> {
    const ids = employeeIds.filter((id): id is string => !!id);
    if (!ids.length) return [];
    const users = await this.users.find({
      where: { employeeId: In(ids), isActive: true },
      select: ['id'],
    });
    return users.map((u) => u.id);
  }

  async userIdsByRole(...roles: Role[]): Promise<string[]> {
    const users = await this.users.find({
      where: { role: In(roles), isActive: true },
      select: ['id'],
    });
    return users.map((u) => u.id);
  }

  async list(
    user: AuthUser,
    q: { page?: number; pageSize?: number; unread?: string },
  ): Promise<Page<Notification>> {
    const { page, pageSize, skip, take } = pageParams(q);
    const [items, total] = await this.repo.findAndCount({
      where: {
        userId: user.id,
        ...(q.unread === 'true' ? { isRead: false } : {}),
      },
      order: { createdAt: 'DESC' },
      skip,
      take,
    });
    return new Page(items, total, page, pageSize);
  }

  unreadCount(user: AuthUser): Promise<number> {
    return this.repo.count({ where: { userId: user.id, isRead: false } });
  }

  async markRead(user: AuthUser, id: string): Promise<void> {
    await this.repo.update(
      { id, userId: user.id, isRead: false },
      { isRead: true, readAt: new Date() },
    );
  }

  async markAllRead(user: AuthUser): Promise<void> {
    await this.repo.update(
      { userId: user.id, isRead: false },
      { isRead: true, readAt: new Date() },
    );
  }

  failedEmailCount(): Promise<number> {
    return this.repo.count({ where: { emailStatus: 'FAILED' } });
  }
}
