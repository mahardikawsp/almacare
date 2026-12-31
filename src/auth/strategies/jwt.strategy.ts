import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { AppEnv } from '../../config/env.schema';
import { PrismaService } from '../../database/prisma.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService<AppEnv, true>,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get('JWT_ACCESS_SECRET', { infer: true }),
    });
  }

  async validate(payload: AuthUser): Promise<AuthUser> {
    if (!payload?.sub || !payload?.sid) {
      throw new UnauthorizedException({
        code: 'INVALID_TOKEN',
        message: 'Token tidak valid.',
      });
    }

    // Ensure session has not been revoked (enables instant logout / logout-all)
    const session = await this.prisma.userSession.findUnique({
      where: { id: payload.sid },
      select: { id: true, userId: true, revokedAt: true, expiresAt: true },
    });

    if (
      !session ||
      session.userId !== payload.sub ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      throw new UnauthorizedException({
        code: 'SESSION_REVOKED',
        message: 'Sesi sudah berakhir atau dicabut. Silakan login kembali.',
      });
    }

    return {
      sub: payload.sub,
      sid: payload.sid,
      phone: payload.phone,
      role: payload.role,
    };
  }
}
