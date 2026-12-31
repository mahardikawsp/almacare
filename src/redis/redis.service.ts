import {
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { randomBytes } from 'crypto';
import type { AppEnv } from '../config/env.schema';

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  public readonly client: Redis;

  constructor(private readonly config: ConfigService<AppEnv, true>) {
    const url = this.config.get('REDIS_URL', { infer: true });
    this.client = new Redis(url, {
      lazyConnect: false,
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      retryStrategy: (times) => Math.min(times * 200, 3000),
    });

    this.client.on('connect', () => this.logger.log('Connected to Redis'));
    this.client.on('error', (err) =>
      this.logger.warn(`Redis error: ${err.message}`),
    );
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }

  async isHealthy(): Promise<boolean> {
    try {
      const pong = await this.client.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  private withJitter(ttlSeconds: number): number {
    const jitter = Math.floor(ttlSeconds * 0.1 * (Math.random() * 2 - 1));
    return Math.max(5, ttlSeconds + jitter);
  }

  async getJson<T>(key: string): Promise<T | null> {
    try {
      const raw = await this.client.get(key);
      if (!raw) return null;
      return JSON.parse(raw) as T;
    } catch (err) {
      this.logger.warn(`Redis getJson failed for ${key}: ${(err as Error).message}`);
      return null;
    }
  }

  async setJson(
    key: string,
    value: unknown,
    ttlSeconds: number,
  ): Promise<void> {
    try {
      await this.client.set(
        key,
        JSON.stringify(value),
        'EX',
        this.withJitter(ttlSeconds),
      );
    } catch (err) {
      this.logger.warn(`Redis setJson failed for ${key}: ${(err as Error).message}`);
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.client.del(key);
    } catch (err) {
      this.logger.warn(`Redis del failed for ${key}: ${(err as Error).message}`);
    }
  }

  /**
   * Versioned per-user cache counter. Incrementing invalidates all cached
   * entries for the user in O(1) without KEYS * and avoids write-read races.
   */
  async getUserCacheVersion(userId: string): Promise<number> {
    const key = `alma:v1:u:${userId}:ver`;
    try {
      const raw = await this.client.get(key);
      return raw ? parseInt(raw, 10) || 1 : 1;
    } catch {
      return 1;
    }
  }

  async bumpUserCacheVersion(userId: string): Promise<number> {
    const key = `alma:v1:u:${userId}:ver`;
    try {
      return await this.client.incr(key);
    } catch (err) {
      this.logger.warn(
        `Redis bumpUserCacheVersion failed for ${userId}: ${(err as Error).message}`,
      );
      return 1;
    }
  }

  async getOrSetVersioned<T>(
    userId: string,
    namespace: string,
    ttlSeconds: number,
    loader: () => Promise<T>,
  ): Promise<T> {
    const ver = await this.getUserCacheVersion(userId);
    const cacheKey = `alma:v1:u:${userId}:v${ver}:${namespace}`;
    const cached = await this.getJson<T>(cacheKey);
    if (cached !== null) {
      return cached;
    }

    return this.withLock(
      `lock:${cacheKey}`,
      10,
      async () => {
        // Double-check after acquiring lock to prevent cache stampede
        const rechecked = await this.getJson<T>(cacheKey);
        if (rechecked !== null) {
          return rechecked;
        }
        const data = await loader();
        await this.setJson(cacheKey, data, ttlSeconds);
        return data;
      },
      // Graceful fallback if lock is busy or Redis unavailable
      async () => loader(),
    );
  }

  async getOrSetGlobal<T>(
    namespace: string,
    ttlSeconds: number,
    loader: () => Promise<T>,
  ): Promise<T> {
    const cacheKey = `alma:v1:master:${namespace}`;
    const cached = await this.getJson<T>(cacheKey);
    if (cached !== null) {
      return cached;
    }
    return this.withLock(
      `lock:${cacheKey}`,
      10,
      async () => {
        const rechecked = await this.getJson<T>(cacheKey);
        if (rechecked !== null) {
          return rechecked;
        }
        const data = await loader();
        await this.setJson(cacheKey, data, ttlSeconds);
        return data;
      },
      async () => loader(),
    );
  }

  /**
   * Acquire distributed lock using SET NX EX and release safely via Lua script.
   */
  async acquireLock(lockKey: string, ttlSeconds: number): Promise<string | null> {
    const token = randomBytes(16).toString('hex');
    try {
      const ok = await this.client.set(lockKey, token, 'EX', ttlSeconds, 'NX');
      return ok === 'OK' ? token : null;
    } catch {
      return null;
    }
  }

  async releaseLock(lockKey: string, token: string): Promise<void> {
    try {
      await this.client.eval(RELEASE_LOCK_LUA, 1, lockKey, token);
    } catch (err) {
      this.logger.warn(`Redis releaseLock failed for ${lockKey}: ${(err as Error).message}`);
    }
  }

  async withLock<T>(
    lockKey: string,
    ttlSeconds: number,
    fn: () => Promise<T>,
    onBusy?: () => Promise<T>,
  ): Promise<T> {
    const token = await this.acquireLock(lockKey, ttlSeconds);
    if (!token) {
      if (onBusy) return onBusy();
      throw new Error(`Could not acquire lock for ${lockKey}`);
    }
    try {
      return await fn();
    } finally {
      await this.releaseLock(lockKey, token);
    }
  }
}
