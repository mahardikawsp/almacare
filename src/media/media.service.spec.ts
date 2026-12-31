import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../config/env.schema';
import { MediaService } from './media.service';
import type { PrismaService } from '../database/prisma.service';
import type { GoogleDriveService } from './google-drive.service';

describe('MediaService signed URLs', () => {
  const config = new ConfigService({
    MEDIA_SIGNING_SECRET: 'test-media-signing-secret-1234567890',
    MEDIA_MAX_UPLOAD_BYTES: 5 * 1024 * 1024,
  }) as unknown as ConfigService<AppEnv, true>;
  const service = new MediaService(
    {} as PrismaService,
    {} as GoogleDriveService,
    config,
  );

  it('creates and verifies valid signed URL params', () => {
    const url = service.signMediaUrl('media-1', 'user-1', 60);
    const parsed = new URL(`http://localhost${url}`);
    expect(
      service.verifySignedParams(
        'media-1',
        parsed.searchParams.get('uid') ?? '',
        parsed.searchParams.get('exp') ?? '',
        parsed.searchParams.get('sig') ?? '',
      ),
    ).toBe(true);
  });

  it('rejects tampered signed URLs', () => {
    const url = service.signMediaUrl('media-1', 'user-1', 60);
    const parsed = new URL(`http://localhost${url}`);
    expect(
      service.verifySignedParams(
        'media-2',
        parsed.searchParams.get('uid') ?? '',
        parsed.searchParams.get('exp') ?? '',
        parsed.searchParams.get('sig') ?? '',
      ),
    ).toBe(false);
  });
});
