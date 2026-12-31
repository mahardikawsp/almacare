import { Injectable, Logger } from '@nestjs/common';
import type { OtpSenderProvider } from './otp-sender.interface';

@Injectable()
export class LogOtpSender implements OtpSenderProvider {
  private readonly logger = new Logger(LogOtpSender.name);

  async sendOtp(
    phone: string,
    otpCode: string,
    ttlSeconds: number,
  ): Promise<void> {
    this.logger.warn(
      `[DEV OTP] phone=${phone} code=${otpCode} ttl=${ttlSeconds}s (set OTP_SENDER_MODE=whatsapp for reminder-bot)`,
    );
  }
}
