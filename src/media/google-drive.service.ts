import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, type drive_v3 } from 'googleapis';
import { Readable } from 'stream';
import type { AppEnv } from '../config/env.schema';

@Injectable()
export class GoogleDriveService {
  private readonly logger = new Logger(GoogleDriveService.name);
  private driveClient: drive_v3.Drive | null = null;
  private cachedFolderId: string | null = null;

  constructor(private readonly config: ConfigService<AppEnv, true>) {}

  private getDrive(): drive_v3.Drive {
    if (this.driveClient) return this.driveClient;

    const mode = this.config.get('GOOGLE_DRIVE_AUTH_MODE', { infer: true });

    if (mode === 'service_account') {
      const email = this.config.get('GOOGLE_SERVICE_ACCOUNT_EMAIL', {
        infer: true,
      });
      const privateKey = this.config
        .get('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY', { infer: true })
        .replace(/\\n/g, '\n');

      if (!email || !privateKey) {
        throw new ServiceUnavailableException({
          code: 'DRIVE_NOT_CONFIGURED',
          message: 'Kredensial Service Account Google Drive belum lengkap.',
        });
      }

      const auth = new google.auth.JWT({
        email,
        key: privateKey,
        scopes: ['https://www.googleapis.com/auth/drive.file'],
      });
      this.driveClient = google.drive({ version: 'v3', auth });
      return this.driveClient;
    }

    // Default (recommended for personal Gmail): OAuth2 Refresh Token
    const clientId = this.config.get('GOOGLE_CLIENT_ID', { infer: true });
    const clientSecret = this.config.get('GOOGLE_CLIENT_SECRET', { infer: true });
    const refreshToken = this.config.get('GOOGLE_REFRESH_TOKEN', { infer: true });

    if (!clientId || !clientSecret || !refreshToken) {
      throw new ServiceUnavailableException({
        code: 'DRIVE_NOT_CONFIGURED',
        message: 'Kredensial OAuth2 Google Drive belum lengkap.',
      });
    }

    const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
    oauth2.setCredentials({ refresh_token: refreshToken });
    this.driveClient = google.drive({ version: 'v3', auth: oauth2 });
    return this.driveClient;
  }

  async resolveFolderId(): Promise<string> {
    const envFolderId = this.config
      .get('GOOGLE_DRIVE_FOLDER_ID', { infer: true })
      .trim();
    if (envFolderId) return envFolderId;
    if (this.cachedFolderId) return this.cachedFolderId;

    const drive = this.getDrive();
    const folderName =
      this.config.get('GOOGLE_DRIVE_FOLDER_NAME', { infer: true }) ||
      'Alma Care Photos';

    const list = await drive.files.list({
      q: `mimeType='application/vnd.google-apps.folder' and name='${folderName.replace(/'/g, "\\'")}' and trashed=false`,
      fields: 'files(id, name)',
      pageSize: 1,
    });

    if (list.data.files && list.data.files.length > 0 && list.data.files[0].id) {
      this.cachedFolderId = list.data.files[0].id;
      return this.cachedFolderId;
    }

    const created = await drive.files.create({
      requestBody: {
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
      },
      fields: 'id',
    });

    if (!created.data.id) {
      throw new ServiceUnavailableException({
        code: 'DRIVE_FOLDER_CREATE_FAILED',
        message: 'Gagal membuat folder Google Drive.',
      });
    }
    this.cachedFolderId = created.data.id;
    return this.cachedFolderId;
  }

  /**
   * Streams an in-memory buffer straight to Google Drive (zero server disk writes).
   * Files stay private by default (NO ANYONE_WITH_LINK public permission).
   */
  async uploadBuffer(params: {
    buffer: Buffer;
    fileName: string;
    mimeType: string;
  }): Promise<{ fileId: string; folderId: string }> {
    const drive = this.getDrive();
    const folderId = await this.resolveFolderId();

    const created = await drive.files.create({
      requestBody: {
        name: params.fileName,
        parents: [folderId],
      },
      media: {
        mimeType: params.mimeType,
        body: Readable.from(params.buffer),
      },
      fields: 'id',
    });

    if (!created.data.id) {
      throw new ServiceUnavailableException({
        code: 'DRIVE_UPLOAD_FAILED',
        message: 'Gagal mengunggah foto ke Google Drive.',
      });
    }

    return { fileId: created.data.id, folderId };
  }

  async getFileStream(driveFileId: string): Promise<Readable> {
    const drive = this.getDrive();
    const resp = await drive.files.get(
      { fileId: driveFileId, alt: 'media' },
      { responseType: 'stream' },
    );
    return resp.data as Readable;
  }

  async deleteFile(driveFileId: string): Promise<void> {
    try {
      const drive = this.getDrive();
      await drive.files.delete({ fileId: driveFileId });
    } catch (err) {
      this.logger.warn(
        `Failed deleting Drive file ${driveFileId}: ${(err as Error).message}`,
      );
    }
  }
}
