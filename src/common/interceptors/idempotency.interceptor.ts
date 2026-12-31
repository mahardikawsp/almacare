import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IdempotencyStatus, Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import type { Request, Response } from 'express';
import { Observable, of } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { PrismaService } from '../../database/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { IDEMPOTENT_KEY } from '../decorators/metadata.decorators';
import type { AuthUser } from '../decorators/current-user.decorator';

const IDEMPOTENCY_TTL_HOURS = 24;

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const isIdempotent = this.reflector.getAllAndOverride<boolean>(
      IDEMPOTENT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!isIdempotent) return next.handle();

    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: AuthUser }>();
    const res = http.getResponse<Response>();

    const rawKey = req.headers['idempotency-key'];
    if (!rawKey) {
      // Optional if not provided, so simple curl/dev works; enforced when header is sent
      return next.handle();
    }

    const key = String(rawKey).trim();
    if (key.length < 8 || key.length > 128) {
      throw new BadRequestException({
        code: 'INVALID_IDEMPOTENCY_KEY',
        message: 'Header Idempotency-Key harus 8–128 karakter.',
      });
    }

    const userId = req.user?.sub ?? null;
    const scope = `${req.method}:${req.route?.path ?? req.path}`;
    const requestHash = this.computeRequestHash(req.body);
    const redisCacheKey = `alma:v1:idem:${userId ?? 'anon'}:${scope}:${key}`;

    // 1. Fast-path check in Redis
    const cached = await this.redis.getJson<{
      requestHash: string;
      status: number;
      body: unknown;
    }>(redisCacheKey);
    if (cached) {
      if (cached.requestHash !== requestHash) {
        throw new UnprocessableEntityException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'Idempotency-Key sudah digunakan dengan payload berbeda.',
        });
      }
      res.status(cached.status);
      res.setHeader('X-Idempotent-Replay', 'true');
      return of(cached.body);
    }

    // 2. Durable reservation in PostgreSQL
    const expiresAt = new Date(
      Date.now() + IDEMPOTENCY_TTL_HOURS * 60 * 60 * 1000,
    );

    let recordId: string;
    try {
      const created = await this.prisma.idempotencyKey.create({
        data: {
          userId,
          scope,
          key,
          requestHash,
          status: IdempotencyStatus.PROCESSING,
          expiresAt,
        },
        select: { id: true },
      });
      recordId = created.id;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const existing = await this.prisma.idempotencyKey.findFirst({
          where: { scope, userId, key },
        });
        if (!existing) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Request dengan Idempotency-Key ini sedang diproses.',
          });
        }
        if (existing.requestHash !== requestHash) {
          throw new UnprocessableEntityException({
            code: 'IDEMPOTENCY_KEY_REUSED',
            message: 'Idempotency-Key sudah digunakan dengan payload berbeda.',
          });
        }
        if (existing.status === IdempotencyStatus.COMPLETED) {
          const status = existing.responseStatus ?? 200;
          const body = existing.responseBody;
          await this.redis.setJson(
            redisCacheKey,
            { requestHash, status, body },
            3600,
          );
          res.status(status);
          res.setHeader('X-Idempotent-Replay', 'true');
          return of(body);
        }
        if (existing.status === IdempotencyStatus.PROCESSING) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_IN_PROGRESS',
            message: 'Request sebelumnya dengan Idempotency-Key ini masih diproses.',
          });
        }
        // Previous attempt failed -> allow retry by re-claiming atomically
        const updated = await this.prisma.idempotencyKey.updateMany({
          where: { id: existing.id, status: IdempotencyStatus.FAILED },
          data: { status: IdempotencyStatus.PROCESSING, expiresAt },
        });
        if (updated.count === 0) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_IN_PROGRESS',
            message: 'Request sedang diproses oleh proses lain.',
          });
        }
        recordId = existing.id;
      } else {
        throw err;
      }
    }

    return next.handle().pipe(
      tap((responseBody) => {
        const statusCode = res.statusCode || 200;
        const serializedBody =
          responseBody &&
          typeof responseBody === 'object' &&
          'success' in (responseBody as Record<string, unknown>)
            ? responseBody
            : { success: true, data: responseBody ?? null };

        void this.prisma.idempotencyKey
          .update({
            where: { id: recordId },
            data: {
              status: IdempotencyStatus.COMPLETED,
              responseStatus: statusCode,
              responseBody: serializedBody as Prisma.InputJsonValue,
            },
          })
          .then(() =>
            this.redis.setJson(
              redisCacheKey,
              { requestHash, status: statusCode, body: serializedBody },
              3600,
            ),
          )
          .catch(() => undefined);
      }),
      catchError((err: unknown) => {
        void this.prisma.idempotencyKey
          .update({
            where: { id: recordId },
            data: { status: IdempotencyStatus.FAILED },
          })
          .catch(() => undefined);
        throw err;
      }),
    );
  }

  private computeRequestHash(body: unknown): string {
    const raw = JSON.stringify(this.sortKeys(body ?? {}));
    return createHash('sha256').update(raw).digest('hex');
  }

  private sortKeys(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((v) => this.sortKeys(v));
    if (value && typeof value === 'object') {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(value as Record<string, unknown>).sort()) {
        sorted[k] = this.sortKeys((value as Record<string, unknown>)[k]);
      }
      return sorted;
    }
    return value;
  }
}
