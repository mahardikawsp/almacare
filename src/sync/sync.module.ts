import { Module } from '@nestjs/common';
import { MasterModule } from '../master/master.module';
import { MediaModule } from '../media/media.module';
import { SyncController } from './sync.controller';

@Module({
  imports: [MasterModule, MediaModule],
  controllers: [SyncController],
})
export class SyncModule {}
