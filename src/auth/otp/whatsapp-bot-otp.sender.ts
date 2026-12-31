import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../../config/env.schema';
import { toWhatsAppPhone } from '../../common/utils/phone.util';
import type { OtpSenderProvider } from './otp-sender.interface';

@Injectable()
export class WhatsAppBotOtpSender implements OtpSenderProvider {
  private readonly logger = new Logger(WhatsAppBotOtpSender.name);

  constructor(private readonly config: ConfigService<AppEnv, true>) {}

  async sendOtp(
    phone: string,
    otpCode: string,
    ttlSeconds: number,
  ): Promise<void> {
    const baseUrl = this.config.get('WA_BOT_URL', { infer: true }).replace(/\/+$/, '');
    const apiKey = this.config.get('WA_BOT_API_KEY', { infer: true });

    if (!baseUrl || !apiKey) {
      throw new ServiceUnavailableException({
        code: 'OTP_SENDER_NOT_CONFIGURED',
        message: 'Layanan WhatsApp OTP belum dikonfigurasi.',
      });
    }

    const minutes = Math.max(1, Math.ceil(ttlSeconds / 60));
    const waPhone = toWhatsAppPhone(phone);
    const message =
      `Kode OTP reset PIN Alma Care Anda: *${otpCode}*\n\n` +
      `Berlaku selama ${minutes} menit. Jangan bagikan kode ini kepada siapa pun.`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const resp = await fetch(`${baseUrl}/send-message`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-KEY': apiKey,
        },
        body: JSON.stringify({ phone: waPhone, message }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        this.logger.error(
          `reminder-bot returned HTTP ${resp.status}: ${text.slice(0, 200)}`,
        );
        throw new ServiceUnavailableException({
          code: 'OTP_DELIVERY_FAILED',
          message: 'Gagal mengirim OTP ke WhatsApp. Coba beberapa saat lagi.',
        });
      }
    } catch (err) {
      if (err instanceof ServiceUnavailableException) throw err;
      this.logger.error(`Failed calling reminder-bot: ${(err as Error).message}`);
      throw new ServiceUnavailableException({
        code: 'OTP_DELIVERY_FAILED',
        message: 'Layanan WhatsApp sedang tidak tersedia.',
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
