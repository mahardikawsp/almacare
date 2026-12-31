import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MediaPurpose } from '@prisma/client';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../config/env.schema';
import {
  CurrentUser,
  type AuthUser,
} from '../common/decorators/current-user.decorator';
import { Idempotent, Public } from '../common/decorators/metadata.decorators';
import { MediaService } from './media.service';

@ApiTags('Media (Google Drive)')
@Controller('media')
export class MediaController {
  constructor(
    private readonly media: MediaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<AppEnv, true>,
  ) {}

  @ApiBearerAuth()
  @Idempotent()
  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Upload photo directly to Google Drive (zero server disk storage)',
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body('purpose') rawPurpose?: string,
  ) {
    const purpose = (rawPurpose || 'JOURNAL_PHOTO').toUpperCase() as MediaPurpose;
    if (!Object.values(MediaPurpose).includes(purpose)) {
      throw new BadRequestException({
        code: 'INVALID_PURPOSE',
        message: 'purpose harus CHILD_AVATAR, JOURNAL_PHOTO, atau MENU_PHOTO.',
      });
    }
    return this.media.uploadImage({ userId: user.sub, purpose, file });
  }

  /**
   * Streams private Drive file either via Bearer JWT OR short-lived HMAC signed query params.
   */
  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Stream private photo from Google Drive' })
  async stream(
    @Param('id') id: string,
    @Query('uid') uid: string | undefined,
    @Query('exp') exp: string | undefined,
    @Query('sig') sig: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    let ownerUserId: string | null = null;

    if (uid && exp && sig) {
      const valid = this.media.verifySignedParams(id, uid, exp, sig);
      if (!valid) {
        throw new UnauthorizedException({
          code: 'INVALID_SIGNATURE',
          message: 'Signed URL tidak valid atau sudah kedaluwarsa.',
        });
      }
      ownerUserId = uid;
    } else {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        try {
          const payload = await this.jwt.verifyAsync<AuthUser>(token, {
            secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
          });
          ownerUserId = payload.sub;
        } catch {
          throw new UnauthorizedException({
            code: 'INVALID_TOKEN',
            message: 'Token tidak valid.',
          });
        }
      }
    }

    if (!ownerUserId) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Diperlukan Authorization Bearer token atau signed URL valid.',
      });
    }

    const file = await this.media.openMediaStream(id, ownerUserId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('ETag', `"${file.sha256}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    file.stream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).json({
          success: false,
          error: { code: 'DRIVE_STREAM_ERROR', message: 'Gagal membaca file dari Google Drive.' },
        });
      } else {
        res.end();
      }
    });
    file.stream.pipe(res);
  }

  @ApiBearerAuth()
  @Delete(':id')
  @ApiOperation({ summary: 'Delete photo from Google Drive and database' })
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.media.deleteMedia(id, user.sub);
  }
}
