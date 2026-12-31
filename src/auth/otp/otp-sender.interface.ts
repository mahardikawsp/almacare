export interface OtpSenderProvider {
  sendOtp(phone: string, otpCode: string, ttlSeconds: number): Promise<void>;
}

export const OTP_SENDER_PROVIDER = Symbol('OTP_SENDER_PROVIDER');
