import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { Role } from './enums.js';

/** The authenticated principal attached to every request by JwtAuthGuard. */
export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  /** Linked employee record — source of truth for department scope. */
  employeeId: string | null;
  departmentId: string | null;
  sessionId: string;
  mustChangePassword: boolean;
  ip?: string;
  userAgent?: string;
}

export const IS_PUBLIC = 'isPublic';
/** Marks a route as not requiring authentication. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'roles';
/** Restricts a route (or controller) to the listed roles. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest().user,
);
