import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import type { AppEnv } from './config/env.schema';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));

  const config = app.get<ConfigService<AppEnv, true>>(ConfigService);
  const port = config.get('PORT', { infer: true });
  const host = config.get('HOST', { infer: true });
  const corsRaw = config.get('CORS_ORIGINS', { infer: true });
  const swaggerEnabled =
    config.get('SWAGGER_ENABLED', { infer: true }) ||
    config.get('NODE_ENV', { infer: true }) !== 'production';

  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();

  app.use(helmet());
  app.enableCors({
    origin: corsRaw === '*' ? true : corsRaw.split(',').map((s) => s.trim()),
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  if (swaggerEnabled) {
    const docConfig = new DocumentBuilder()
      .setTitle('Alma Care API')
      .setDescription(
        'Backend NestJS untuk Alma Care: Multi-login auth, Redis cache & lock, Idempotency, dan Google Drive OAuth2 media storage.',
      )
      .setVersion('1.0.0')
      .addBearerAuth()
      .addApiKey(
        { type: 'apiKey', name: 'Idempotency-Key', in: 'header' },
        'Idempotency-Key',
      )
      .build();
    const document = SwaggerModule.createDocument(app, docConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  await app.listen(port, host);
  app.get(Logger).log(`Alma Care API listening on http://${host}:${port}/api/v1`);
}

void bootstrap();
