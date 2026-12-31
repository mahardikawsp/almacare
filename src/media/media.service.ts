import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MediaPurpose } from '@prisma/client';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import type { Readable } from 'stream';
import type { AppEnv } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import { GoogleDriveService } from './google-drive.service';

const ALLOWED_SIGNATURES: Array<{ mime: string; ext: string; match: (b: Buffer) => boolean }> = [
  {
    mime: 'image/jpeg',
    ext: 'jpg',
    match: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mime: 'image/png',
    ext: 'png',
    match: (b) =>
      b.length >= 8 &&
      b[0] === 0x89 &&
      b[1] === 0x50 &&
      b[2] === 0x4e &&
      b[3] === 0x47 &&
      b[4] === 0x0d &&
      b[5] === 0x0a &&
      b[6] === 0x1a &&
      b[7] === 0x0a,
  },
  {
    mime: 'image/webp',
    ext: 'webp',
    match: (b) =>
      b.length >= 12 &&
      b.subarray(0, 4).toString('ascii') === 'RIFF' &&
      b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
];

@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drive: GoogleDriveService,
    private readonly config: ConfigService<AppEnv, true>,
  ) {}

  private detectImageType(buffer: Buffer): { mime: string; ext: string } | null {
    for (const sig of ALLOWED_SIGNATURES) {
      if (sig.match(buffer)) return { mime: sig.mime, ext: sig.ext };
    }
    return null;
  }

  signMediaUrl(mediaId: string, userId: string, ttlSeconds = 3600): string {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const secret = this.config.get('MEDIA_SIGNING_SECRET', { infer: true });
    const sig = createHmac('sha256', secret)
      .update(`${mediaId}:${userId}:${exp}`)
      .digest('hex');
    return `/api/v1/media/${mediaId}?uid=${encodeURIComponent(userId)}&exp=${exp}&sig=${sig}`;
  }

  verifySignedParams(
    mediaId: string,
    uid: string,
    expStr: string,
    sig: string,
  ): boolean {
    const exp = parseInt(expStr, 10);
    if (!uid || !sig || Number.isNaN(exp) || exp < Math.floor(Date.now() / 1000)) {
      return false;
    }
    const secret = this.config.get('MEDIA_SIGNING_SECRET', { infer: true });
    const expected = createHmac('sha256', secret)
      .update(`${mediaId}:${uid}:${exp}`)
      .digest('hex');
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(sig, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async uploadImage(params: {
    userId: string;
    purpose: MediaPurpose;
    file: Express.Multer.File;
  }) {
    const maxBytes = this.config.get('MEDIA_MAX_UPLOAD_BYTES', { infer: true });
    if (!params.file?.buffer || params.file.size === 0) {
      throw new BadRequestException({
        code: 'EMPTY_FILE',
        message: 'File foto wajib diunggah.',
      });
    }
    if (params.file.size > maxBytes) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: `Ukuran foto maksimal ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
      });
    }

    // Verify magic bytes (never trust client MIME or extension alone)
    const detected = this.detectImageType(params.file.buffer);
    if (!detected) {
      throw new BadRequestException({
        code: 'INVALID_IMAGE_TYPE',
        message: 'Format file tidak didukung. Gunakan JPG, PNG, atau WebP.',
      });
    }

    const sha256 = createHash('sha256').update(params.file.buffer).digest('hex');
    const driveFileName = `${params.userId}_${params.purpose.toLowerCase()}_${randomUUID()}.${detected.ext}`;

    // Upload directly from memory buffer to Google Drive (zero server disk usage)
    const { fileId, folderId } = await this.drive.uploadBuffer({
      buffer: params.file.buffer,
      fileName: driveFileName,
      mimeType: detected.mime,
    });

    try {
      const record = await this.prisma.mediaFile.create({
        data: {
          userId: params.userId,
          purpose: params.purpose,
          driveFileId: fileId,
          driveFolderId: folderId,
          originalName: (params.file.originalname || driveFileName).slice(0, 255),
          mimeType: detected.mime,
          sizeBytes: params.file.size,
          sha256,
        },
        select: {
          id: true,
          purpose: true,
          mimeType: true,
          sizeBytes: true,
          sha256: true,
          createdAt: true,
        },
      });

      return {
        ...record,
        url: this.signMediaUrl(record.id, params.userId),
      };
    } catch (err) {
      // Compensating delete in Drive so we never leave orphan files if DB insert fails
      await this.drive.deleteFile(fileId);
      throw err;
    }
  }

  async openMediaStream(
    mediaId: string,
    ownerUserId: string,
  ): Promise<{ stream: Readable; mimeType: string; sizeBytes: number; sha256: string }> {
    const file = await this.prisma.mediaFile.findFirst({
      where: { id: mediaId, deletedAt: null },
    });
    if (!file) {
      throw new NotFoundException({
        code: 'MEDIA_NOT_FOUND',
        message: 'Foto tidak ditemukan.',
      });
    }
    if (file.userId !== ownerUserId) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Anda tidak memiliki akses ke foto ini.',
      });
    }

    const stream = await this.drive.getFileStream(file.driveFileId);
    return {
      stream,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
    };
  }

  async deleteMedia(mediaId: string, userId: string) {
    const file = await this.prisma.mediaFile.findFirst({
      where: { id: mediaId, userId, deletedAt: null },
    });
    if (!file) {
      throw new NotFoundException({
        code: 'MEDIA_NOT_FOUND',
        message: 'Foto tidak ditemukan.',
      });
    }

    await this.prisma.mediaFile.update({
      where: { id: file.id },
      data: { deletedAt: new Date() },
    });
    await this.drive.deleteFile(file.driveFileId);
    return { deleted: true };
  }
}
