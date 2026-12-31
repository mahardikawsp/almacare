import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { GoogleDriveService } from './google-drive.service';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [MediaController],
  providers: [GoogleDriveService, MediaService],
  exports: [MediaService],
})
export class MediaModule {}
