import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import type { AppEnv } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import { RedisService } from '../redis/redis.service';
import { normalizePhone } from '../common/utils/phone.util';
import type {
  ChangePinDto,
  ForgotPinConfirmDto,
  ForgotPinRequestDto,
  LoginDto,
  RefreshTokenDto,
  RegisterDto,
} from './dto/auth.dto';
import {
  OTP_SENDER_PROVIDER,
  type OtpSenderProvider,
} from './otp/otp-sender.interface';

interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly redis: RedisService,
    private readonly config: ConfigService<AppEnv, true>,
    @Inject(OTP_SENDER_PROVIDER)
    private readonly otpSender: OtpSenderProvider,
  ) {}

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private generateRefreshToken(): string {
    return randomBytes(48).toString('base64url');
  }

  private async signAccessToken(payload: {
    sub: string;
    sid: string;
    phone: string;
    role: string;
  }): Promise<string> {
    const expiresIn = this.config.get('JWT_ACCESS_TTL', { infer: true });
    return this.jwt.signAsync(payload, {
      secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      expiresIn: expiresIn as `${number}${'s' | 'm' | 'h' | 'd'}`,
    });
  }

  private loadDefaultUserTemplates(): {
    defaultScheduleCategories?: Array<{ label: string; isActive: boolean }>;
    defaultDailySchedules?: Array<{
      timePeriod: string;
      timeLabel: string;
      title: string;
      pic: string;
      category: string;
      isActive: boolean;
    }>;
    defaultJournalTags?: Array<{ label: string; isActive: boolean }>;
  } {
    try {
      const candidates = [
        join(process.cwd(), 'prisma', 'master-seed-data.json'),
        join(__dirname, '..', '..', 'prisma', 'master-seed-data.json'),
      ];
      const found = candidates.find((p) => existsSync(p));
      if (!found) return {};
      return JSON.parse(readFileSync(found, 'utf8'));
    } catch {
      return {};
    }
  }

  private getRefreshExpiry(): Date {
    const days = this.config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true });
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  private async createSessionWithTokens(
    user: { id: string; phone: string; name: string; appName: string; role: string },
    device: { deviceId?: string; deviceName?: string },
    meta: RequestMeta,
  ) {
    const maxSessions = this.config.get('MAX_ACTIVE_SESSIONS', { infer: true });
    const refreshToken = this.generateRefreshToken();
    const refreshTokenHash = this.hashToken(refreshToken);
    const expiresAt = this.getRefreshExpiry();

    // Multi-login safe: enforce max active sessions atomically per user
    const session = await this.prisma.$transaction(async (tx) => {
      const activeSessions = await tx.userSession.findMany({
        where: {
          userId: user.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { lastActiveAt: 'asc' },
        select: { id: true },
      });

      if (activeSessions.length >= maxSessions) {
        const overflow = activeSessions.length - maxSessions + 1;
        const toRevoke = activeSessions.slice(0, overflow).map((s) => s.id);
        await tx.userSession.updateMany({
          where: { id: { in: toRevoke } },
          data: { revokedAt: new Date() },
        });
      }

      return tx.userSession.create({
        data: {
          userId: user.id,
          deviceId: device.deviceId?.trim() || `dev_${randomBytes(6).toString('hex')}`,
          deviceName: device.deviceName?.trim() || 'Mobile Device',
          refreshTokenHash,
          ipAddress: meta.ip?.slice(0, 64),
          userAgent: meta.userAgent?.slice(0, 255),
          expiresAt,
        },
        select: { id: true, deviceId: true, deviceName: true, expiresAt: true },
      });
    });

    const accessToken = await this.signAccessToken({
      sub: user.id,
      sid: session.id,
      phone: user.phone,
      role: user.role,
    });

    return {
      user: {
        id: user.id,
        phone: user.phone,
        name: user.name,
        appName: user.appName,
        role: user.role,
      },
      session,
      accessToken,
      refreshToken,
    };
  }

  async register(dto: RegisterDto, meta: RequestMeta) {
    const phone = normalizePhone(dto.phone);
    if (phone.length < 8) {
      throw new BadRequestException({
        code: 'INVALID_PHONE',
        message: 'Nomor HP tidak valid.',
      });
    }

    const existing = await this.prisma.user.findUnique({ where: { phone } });
    if (existing) {
      throw new ConflictException({
        code: 'PHONE_ALREADY_REGISTERED',
        message: 'Nomor HP sudah terdaftar. Silakan masuk.',
      });
    }

    const pinHash = await argon2.hash(dto.pin, { type: argon2.argon2id });
    const appName = dto.appName?.trim() || 'Alma Care';

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          phone,
          name: dto.name.trim(),
          pinHash,
          appName,
        },
      });

      // Seed starter child profile & default templates (matching Google Sheet)
      await tx.childProfile.create({
        data: {
          userId: created.id,
          name: 'Si Kecil',
        },
      });

      const defaults = this.loadDefaultUserTemplates();
      await tx.journalTag.createMany({
        data: (defaults.defaultJournalTags?.length
          ? defaults.defaultJournalTags
          : [
              { label: 'Momen Harian', isActive: true },
              { label: 'Perkembangan', isActive: true },
              { label: 'Kesehatan', isActive: true },
            ]
        ).map((t) => ({ userId: created.id, label: t.label, isActive: t.isActive })),
      });
      await tx.scheduleCategory.createMany({
        data: (defaults.defaultScheduleCategories?.length
          ? defaults.defaultScheduleCategories
          : [
              { label: 'Rutinitas', isActive: true },
              { label: 'Nutrisi', isActive: true },
              { label: 'Stimulasi', isActive: true },
              { label: 'Istirahat', isActive: true },
            ]
        ).map((c) => ({ userId: created.id, label: c.label, isActive: c.isActive })),
      });
      await tx.scheduleMember.create({
        data: { userId: created.id, name: dto.name.trim() },
      });
      if (defaults.defaultDailySchedules?.length) {
        await tx.dailySchedule.createMany({
          data: defaults.defaultDailySchedules.map((s) => ({
            userId: created.id,
            timePeriod: s.timePeriod,
            timeLabel: s.timeLabel,
            title: s.title,
            pic: s.pic,
            category: s.category,
            isActive: s.isActive,
          })),
        });
      }

      return created;
    });

    return this.createSessionWithTokens(
      user,
      { deviceId: dto.deviceId, deviceName: dto.deviceName },
      meta,
    );
  }

  async login(dto: LoginDto, meta: RequestMeta) {
    const phone = normalizePhone(dto.phone);
    if (phone.length < 8) {
      throw new BadRequestException({
        code: 'INVALID_PHONE',
        message: 'Nomor HP tidak valid.',
      });
    }

    const lockKey = `alma:v1:auth:lock:${phone}`;
    const locked = await this.redis.getJson<{ until: string }>(lockKey);
    if (locked) {
      throw new HttpException(
        {
          code: 'ACCOUNT_TEMPORARILY_LOCKED',
          message: 'Terlalu banyak percobaan login gagal. Coba lagi nanti.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Nomor HP atau PIN salah.',
      });
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw new HttpException(
        {
          code: 'ACCOUNT_TEMPORARILY_LOCKED',
          message: 'Akun terkunci sementara karena percobaan gagal berulang.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const ok = await argon2.verify(user.pinHash, dto.pin);
    if (!ok) {
      const maxAttempts = this.config.get('LOGIN_MAX_ATTEMPTS', { infer: true });
      const lockSeconds = this.config.get('LOGIN_LOCK_SECONDS', { infer: true });
      const nextCount = user.failedLoginCount + 1;
      const shouldLock = nextCount >= maxAttempts;

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: shouldLock ? 0 : nextCount,
          lockedUntil: shouldLock
            ? new Date(Date.now() + lockSeconds * 1000)
            : null,
        },
      });
      if (shouldLock) {
        await this.redis.setJson(
          lockKey,
          { until: new Date(Date.now() + lockSeconds * 1000).toISOString() },
          lockSeconds,
        );
      }

      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: shouldLock
          ? 'PIN salah berulang kali. Akun dikunci sementara.'
          : 'Nomor HP atau PIN salah.',
      });
    }

    if (user.failedLoginCount > 0 || user.lockedUntil) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
    }

    return this.createSessionWithTokens(
      user,
      { deviceId: dto.deviceId, deviceName: dto.deviceName },
      meta,
    );
  }

  /**
   * Refresh token rotation with reuse detection.
   * Uses a Redis lock + DB transaction to prevent concurrent double-rotation races.
   */
  async refresh(dto: RefreshTokenDto) {
    const tokenHash = this.hashToken(dto.refreshToken);

    return this.redis.withLock(`lock:refresh:${tokenHash}`, 10, async () => {
      const session = await this.prisma.userSession.findUnique({
        where: { refreshTokenHash: tokenHash },
        include: { user: true },
      });

      if (!session) {
        throw new UnauthorizedException({
          code: 'INVALID_REFRESH_TOKEN',
          message: 'Refresh token tidak valid.',
        });
      }

      // Reuse detection: if session already revoked or expired, reject
      if (
        session.revokedAt !== null ||
        session.expiresAt.getTime() <= Date.now()
      ) {
        throw new UnauthorizedException({
          code: 'SESSION_REVOKED',
          message: 'Sesi sudah tidak berlaku. Silakan login kembali.',
        });
      }

      const newRefreshToken = this.generateRefreshToken();
      const newHash = this.hashToken(newRefreshToken);
      const newExpiry = this.getRefreshExpiry();

      const updated = await this.prisma.userSession.updateMany({
        where: {
          id: session.id,
          refreshTokenHash: tokenHash,
          revokedAt: null,
        },
        data: {
          refreshTokenHash: newHash,
          lastActiveAt: new Date(),
          expiresAt: newExpiry,
        },
      });

      if (updated.count === 0) {
        // Possible replay race: revoke session defensively
        await this.prisma.userSession.update({
          where: { id: session.id },
          data: { revokedAt: new Date() },
        });
        throw new UnauthorizedException({
          code: 'REFRESH_TOKEN_REUSED',
          message: 'Token sudah digunakan. Demi keamanan, sesi dicabut.',
        });
      }

      const accessToken = await this.signAccessToken({
        sub: session.user.id,
        sid: session.id,
        phone: session.user.phone,
        role: session.user.role,
      });

      return {
        accessToken,
        refreshToken: newRefreshToken,
        session: {
          id: session.id,
          deviceId: session.deviceId,
          deviceName: session.deviceName,
          expiresAt: newExpiry,
        },
      };
    });
  }

  async logout(userId: string, sessionId: string) {
    await this.prisma.userSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { loggedOut: true };
  }

  async logoutAll(userId: string) {
    const res = await this.prisma.userSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { revokedCount: res.count };
  }

  async listSessions(userId: string, currentSessionId: string) {
    const sessions = await this.prisma.userSession.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { lastActiveAt: 'desc' },
      select: {
        id: true,
        deviceId: true,
        deviceName: true,
        ipAddress: true,
        lastActiveAt: true,
        createdAt: true,
        expiresAt: true,
      },
    });
    return sessions.map((s) => ({
      ...s,
      isCurrent: s.id === currentSessionId,
    }));
  }

  async revokeSession(userId: string, targetSessionId: string) {
    const res = await this.prisma.userSession.updateMany({
      where: { id: targetSessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (res.count === 0) {
      throw new NotFoundException({
        code: 'SESSION_NOT_FOUND',
        message: 'Sesi tidak ditemukan.',
      });
    }
    return { revoked: true };
  }

  async changePin(userId: string, dto: ChangePinDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User tidak ditemukan.');

    const ok = await argon2.verify(user.pinHash, dto.currentPin);
    if (!ok) {
      throw new UnauthorizedException({
        code: 'INVALID_CURRENT_PIN',
        message: 'PIN lama tidak sesuai.',
      });
    }

    const newHash = await argon2.hash(dto.newPin, { type: argon2.argon2id });
    await this.prisma.user.update({
      where: { id: userId },
      data: { pinHash: newHash },
    });
    return { updated: true };
  }

  /**
   * Sends a one-time 6-digit OTP via WhatsApp (reminder-bot) or dev logger.
   * Never sends permanent PINs and always responds generically to avoid user enumeration.
   */
  async requestForgotPinOtp(dto: ForgotPinRequestDto) {
    const phone = normalizePhone(dto.phone);
    const cooldownKey = `alma:v1:otp:cooldown:${phone}`;
    const otpKey = `alma:v1:otp:reset:${phone}`;
    const cooldownSeconds = this.config.get('OTP_COOLDOWN_SECONDS', { infer: true });
    const ttlSeconds = this.config.get('OTP_TTL_SECONDS', { infer: true });

    const inCooldown = await this.redis.getJson<{ active: true }>(cooldownKey);
    if (inCooldown) {
      throw new HttpException(
        {
          code: 'OTP_COOLDOWN',
          message: `Mohon tunggu ${cooldownSeconds} detik sebelum meminta OTP lagi.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (user) {
      const otpCode = String(randomInt(100000, 1000000));
      const otpHash = this.hashToken(`${phone}:${otpCode}`);
      await this.redis.setJson(
        otpKey,
        { hash: otpHash, attempts: 0 },
        ttlSeconds,
      );
      await this.redis.setJson(cooldownKey, { active: true }, cooldownSeconds);
      await this.otpSender.sendOtp(phone, otpCode, ttlSeconds);
    }

    return {
      sent: true,
      message: 'Jika nomor terdaftar, kode OTP reset PIN telah dikirim ke WhatsApp.',
      expiresInSeconds: ttlSeconds,
    };
  }

  async confirmForgotPinOtp(dto: ForgotPinConfirmDto) {
    const phone = normalizePhone(dto.phone);
    const otpKey = `alma:v1:otp:reset:${phone}`;
    const maxAttempts = this.config.get('OTP_MAX_ATTEMPTS', { infer: true });

    const stored = await this.redis.getJson<{ hash: string; attempts: number }>(
      otpKey,
    );
    if (!stored) {
      throw new BadRequestException({
        code: 'OTP_EXPIRED_OR_INVALID',
        message: 'Kode OTP tidak valid atau sudah kedaluwarsa.',
      });
    }

    if (stored.attempts >= maxAttempts) {
      await this.redis.del(otpKey);
      throw new HttpException(
        {
          code: 'OTP_MAX_ATTEMPTS',
          message: 'Terlalu banyak percobaan OTP salah. Minta kode baru.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const expected = Buffer.from(stored.hash, 'hex');
    const actual = Buffer.from(this.hashToken(`${phone}:${dto.otp}`), 'hex');
    const match =
      expected.length === actual.length && timingSafeEqual(expected, actual);

    if (!match) {
      await this.redis.setJson(
        otpKey,
        { hash: stored.hash, attempts: stored.attempts + 1 },
        this.config.get('OTP_TTL_SECONDS', { infer: true }),
      );
      throw new BadRequestException({
        code: 'OTP_INVALID',
        message: 'Kode OTP salah.',
      });
    }

    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user) {
      await this.redis.del(otpKey);
      throw new BadRequestException({
        code: 'OTP_EXPIRED_OR_INVALID',
        message: 'Kode OTP tidak valid.',
      });
    }

    const newHash = await argon2.hash(dto.newPin, { type: argon2.argon2id });
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          pinHash: newHash,
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });
      // Security: revoke all existing sessions after PIN reset
      await tx.userSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });

    await this.redis.del(otpKey);
    await this.redis.del(`alma:v1:auth:lock:${phone}`);

    return { reset: true, message: 'PIN berhasil direset. Silakan login kembali.' };
  }
}
