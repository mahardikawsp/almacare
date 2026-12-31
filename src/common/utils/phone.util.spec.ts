import { normalizePhone, toWhatsAppPhone } from './phone.util';

describe('phone.util', () => {
  it('normalizes Indonesian phone numbers to 08xxx', () => {
    expect(normalizePhone('+62 812-3456-7890')).toBe('081234567890');
    expect(normalizePhone('6281234567890')).toBe('081234567890');
    expect(normalizePhone('81234567890')).toBe('081234567890');
    expect(normalizePhone('081234567890')).toBe('081234567890');
  });

  it('converts phone numbers to WhatsApp 62xxx format', () => {
    expect(toWhatsAppPhone('081234567890')).toBe('6281234567890');
    expect(toWhatsAppPhone('81234567890')).toBe('6281234567890');
    expect(toWhatsAppPhone('6281234567890')).toBe('6281234567890');
  });
});
