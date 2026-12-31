import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
import { ChildrenController } from './children.controller';
import { DailyCareController } from './daily-care.controller';
import { HealthRecordsController } from './health-records.controller';

@Module({
  imports: [MediaModule],
  controllers: [ChildrenController, HealthRecordsController, DailyCareController],
})
export class DomainModule {}
