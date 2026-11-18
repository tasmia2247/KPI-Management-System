import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { map, Observable, tap } from 'rxjs';

/** A page of results; the envelope interceptor moves paging info to `meta`. */
export class Page<T> {
  constructor(
    readonly items: T[],
    readonly total: number,
    readonly page: number,
    readonly pageSize: number,
  ) {}
}

export function pageParams(query: { page?: number; pageSize?: number }) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize) || 25));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

/** Assigns every request a correlation id, echoed in `X-Request-Id`. */
export function requestId(
  req: Request & { id?: string },
  res: Response,
  next: NextFunction,
) {
  const incoming = req.headers['x-request-id'];
  req.id =
    typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming)
      ? incoming
      : randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}

/**
 * Standard success envelope for the Web API:
 *
 *   { "data": ..., "meta"?: { page, pageSize, total, totalPages } }
 *
 * File downloads (StreamableFile) are passed through untouched.
 */
@Injectable()
export class EnvelopeInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      map((body) => {
        if (body instanceof StreamableFile) return body;
        if (body instanceof Page) {
          return {
            data: body.items,
            meta: {
              page: body.page,
              pageSize: body.pageSize,
              total: body.total,
              totalPages: Math.ceil(body.total / body.pageSize),
            },
          };
        }
        return { data: body ?? null };
      }),
    );
  }
}

/** Structured access log: one line per request with timing and principal. */
@Injectable()
export class RequestLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx
      .switchToHttp()
      .getRequest<Request & { id?: string; user?: { id: string } }>();
    const started = performance.now();
    const line = (status: number | string) =>
      `${req.method} ${req.originalUrl.split('?')[0]} ${status} ${Math.round(
        performance.now() - started,
      )}ms user=${req.user?.id ?? '-'} rid=${req.id}`;
    return next.handle().pipe(
      tap({
        next: () =>
          this.logger.log(
            line(ctx.switchToHttp().getResponse<Response>().statusCode),
          ),
        error: (err: { status?: number }) =>
          this.logger.warn(line(err?.status ?? 500)),
      }),
    );
  }
}
