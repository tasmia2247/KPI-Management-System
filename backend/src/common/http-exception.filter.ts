import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { QueryFailedError } from 'typeorm';

const DB_ERRORS: Record<string, { status: number; code: string; message: string }> = {
  '23505': {
    status: HttpStatus.CONFLICT,
    code: 'DUPLICATE',
    message: 'A record with the same unique value already exists.',
  },
  '23503': {
    status: HttpStatus.CONFLICT,
    code: 'REFERENCED',
    message:
      'This record is referenced by other records and cannot be changed this way.',
  },
  '22P02': {
    status: HttpStatus.BAD_REQUEST,
    code: 'INVALID_IDENTIFIER',
    message: 'An identifier in the request is not valid.',
  },
};

/**
 * Single error boundary. Every error leaves the API in one envelope:
 *
 *   { "error": { "statusCode", "code", "message", "details"? }, "requestId" }
 *
 * Known HTTP errors pass through, database constraint violations become clear
 * 4xx responses, and anything unexpected is logged with its stack and
 * returned as an opaque 500 (no internals leak to clients).
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();
    const requestId = req.id;

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred. Please try again.';
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else {
        const b = body as Record<string, unknown>;
        if (Array.isArray(b.message)) {
          // class-validator field errors
          message = 'Some fields are not valid. Please correct them and retry.';
          details = b.message;
        } else if (typeof b.message === 'string') {
          message = b.message;
        }
        if (typeof b.code === 'string') code = b.code;
        if (b.details !== undefined) details = b.details;
      }
      if (code === 'INTERNAL_ERROR') {
        code = (HttpStatus[status] as string | undefined) ?? 'ERROR';
      }
    } else if (
      exception instanceof QueryFailedError &&
      DB_ERRORS[(exception as QueryFailedError & { code?: string }).code ?? '']
    ) {
      const mapped =
        DB_ERRORS[(exception as QueryFailedError & { code: string }).code];
      ({ status, code, message } = mapped);
    } else {
      this.logger.error(
        `[${requestId}] ${req.method} ${req.originalUrl} failed`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    if (res.headersSent) return;
    res.status(status).json({
      error: { statusCode: status, code, message, details },
      requestId,
    });
  }
}
