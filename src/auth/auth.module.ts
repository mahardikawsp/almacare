import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import type { AppEnv } from '../config/env.schema';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { OTP_SENDER_PROVIDER } from './otp/otp-sender.interface';
import { LogOtpSender } from './otp/log-otp.sender';
import { WhatsAppBotOtpSender } from './otp/whatsapp-bot-otp.sender';

@Module({
  imports: [PassportModule, JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtStrategy,
    LogOtpSender,
    WhatsAppBotOtpSender,
    {
      provide: OTP_SENDER_PROVIDER,
      inject: [ConfigService, LogOtpSender, WhatsAppBotOtpSender],
      useFactory: (
        config: ConfigService<AppEnv, true>,
        logSender: LogOtpSender,
        waSender: WhatsAppBotOtpSender,
      ) => {
        const mode = config.get('OTP_SENDER_MODE', { infer: true });
        return mode === 'whatsapp' ? waSender : logSender;
      },
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}
