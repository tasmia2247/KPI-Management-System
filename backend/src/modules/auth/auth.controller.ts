import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import type { CookieOptions, Request, Response } from 'express';
import { type AuthUser, CurrentUser, Public } from '../../common/auth.js';
import { env } from '../../config/env.js';
import { AuthService, type TokenPair } from './auth.service.js';
import {
  ACCESS_COOKIE,
  AllowDuringPasswordChange,
  REFRESH_COOKIE,
} from './guards.js';

class LoginDto {
  @IsEmail()
  @MaxLength(255)
  email: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}

class ForgotPasswordDto {
  @IsEmail()
  @MaxLength(255)
  email: string;
}

class ResetPasswordDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  token: string;

  @IsString()
  @MaxLength(128)
  newPassword: string;
}

class ChangePasswordDto {
  @IsString()
  @MaxLength(128)
  currentPassword: string;

  @IsString()
  @MaxLength(128)
  newPassword: string;
}

const baseCookie: CookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.auth.cookieSecure,
  domain: env.auth.cookieDomain,
};
// The refresh token is only ever sent to the auth endpoints.
const REFRESH_PATH = '/api/v1/auth';

const meta = (req: Request) => ({
  ip: req.ip,
  userAgent: req.headers['user-agent'],
});

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private setAccessCookie(res: Response, token: string) {
    res.cookie(ACCESS_COOKIE, token, {
      ...baseCookie,
      path: '/',
      maxAge: env.auth.accessTtlMinutes * 60_000,
    });
  }

  private setCookies(res: Response, tokens: TokenPair) {
    this.setAccessCookie(res, tokens.accessToken);
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      ...baseCookie,
      path: REFRESH_PATH,
      maxAge: env.auth.refreshTtlDays * 86_400_000,
    });
  }

  private clearCookies(res: Response) {
    res.clearCookie(ACCESS_COOKIE, { ...baseCookie, path: '/' });
    res.clearCookie(REFRESH_COOKIE, { ...baseCookie, path: REFRESH_PATH });
  }

  @Public()
  @Throttle({ default: { limit: env.auth.loginRateLimit, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { tokens, user } = await this.auth.login(
      dto.email,
      dto.password,
      meta(req),
    );
    this.setCookies(res, tokens);
    return { user };
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      const accessToken = await this.auth.refresh(
        req.cookies?.[REFRESH_COOKIE] as string | undefined,
      );
      this.setAccessCookie(res, accessToken);
      return { refreshed: true };
    } catch (err) {
      this.clearCookies(res);
      throw err;
    }
  }

  @AllowDuringPasswordChange()
  @Post('logout')
  @HttpCode(200)
  async logout(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(user);
    this.clearCookies(res);
    return { loggedOut: true };
  }

  @AllowDuringPasswordChange()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    const { ip: _ip, userAgent: _ua, sessionId: _sid, ...profile } = user;
    return { user: profile, timezone: env.timezone };
  }

  @AllowDuringPasswordChange()
  @Post('change-password')
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
  ) {
    await this.auth.changePassword(user, dto.currentPassword, dto.newPassword);
    return { changed: true };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('forgot-password')
  @HttpCode(200)
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    await this.auth.forgotPassword(dto.email, meta(req));
    return { requested: true };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(200)
  async resetPassword(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    await this.auth.resetPassword(dto.token, dto.newPassword, meta(req));
    return { reset: true };
  }
}
