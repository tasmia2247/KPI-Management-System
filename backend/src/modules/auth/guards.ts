import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { type AuthUser, IS_PUBLIC, ROLES } from '../../common/auth.js';
import { Role } from '../../common/enums.js';
import { AuthService } from './auth.service.js';

export const ACCESS_COOKIE = 'kpi_at';
export const REFRESH_COOKIE = 'kpi_rt';

const ALLOW_PASSWORD_CHANGE = 'allowDuringPasswordChange';
/** Routes still usable while a forced password change is pending. */
export const AllowDuringPasswordChange = () =>
  SetMetadata(ALLOW_PASSWORD_CHANGE, true);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Global authentication guard.
 *  - Browser clients authenticate with an httpOnly access-token cookie.
 *  - API clients may send `Authorization: Bearer <token>` instead.
 *  - CSRF: state-changing requests authenticated by cookie must carry the
 *    `X-Requested-With` header, which a cross-site form or image cannot set
 *    (cookies are also SameSite=Lax).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7)
      : undefined;

    if (
      !bearer &&
      !SAFE_METHODS.has(req.method) &&
      !req.headers['x-requested-with']
    ) {
      throw new ForbiddenException({
        code: 'CSRF_HEADER_MISSING',
        message: 'Request rejected: missing X-Requested-With header.',
      });
    }

    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) {
      return true;
    }

    const token = bearer ?? (req.cookies?.[ACCESS_COOKIE] as string | undefined);
    const unauthenticated = new UnauthorizedException({
      code: 'UNAUTHENTICATED',
      message: 'Please sign in to continue.',
    });
    if (!token) throw unauthenticated;

    let payload: { sub: string; sid: string };
    try {
      payload = await this.auth.verifyAccess(token);
    } catch {
      throw unauthenticated;
    }

    const principal = await this.auth.loadPrincipal(payload.sub, payload.sid);
    req.user = {
      ...principal,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    };

    if (
      principal.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE, targets)
    ) {
      throw new ForbiddenException({
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'You must change your password before continuing.',
      });
    }
    return true;
  }
}

/** Server-side role check for every route that declares @Roles (FR-1.3). */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!roles?.length) return true;
    const user = ctx.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    // Super Admin bypasses role gates: owns every permission in the system.
    if (user?.role === Role.SUPER_ADMIN) return true;
    if (!user || !roles.includes(user.role)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_ROLE',
        message: 'Your role does not permit this action.',
      });
    }
    return true;
  }
}
