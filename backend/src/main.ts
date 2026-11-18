import { ConsoleLogger, Logger, ValidationPipe, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { requestId } from './common/http.js';
import { env } from './config/env.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: new ConsoleLogger({ json: env.logJson, prefix: 'kpi-api' }),
  });

  // Behind Nginx (or another reverse proxy) the client IP comes from
  // X-Forwarded-For; needed for audit logs and rate limiting.
  if (env.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(requestId);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: env.appUrl,
    credentials: true,
    exposedHeaders: ['X-Request-Id', 'Content-Disposition'],
  });

  // Web API contract: every route lives under /api/v1/...
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Interactive API reference. Off in production unless explicitly enabled.
  if (!env.isProd || process.env.API_DOCS === 'true') {
    const config = new DocumentBuilder()
      .setTitle('KPI Management System API')
      .setDescription(
        'REST API for the KRA/KPI Management System (HR & ICT pilot). ' +
          'Successful responses are wrapped as { data, meta? }; errors as ' +
          '{ error: { statusCode, code, message, details? }, requestId }.',
      )
      .setVersion('1.0')
      .addCookieAuth('kpi_at')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config));
  }

  app.enableShutdownHooks();
  await app.listen(env.port);
  new Logger('Bootstrap').log(
    `KPI API listening on port ${env.port} (${env.nodeEnv}), base path /api/v1`,
  );
}
await bootstrap();
