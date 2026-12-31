import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MasterService } from './master.service';

@ApiTags('Master Data')
@ApiBearerAuth()
@Controller('master')
export class MasterController {
  constructor(private readonly master: MasterService) {}

  @Get('bundle')
  @ApiOperation({ summary: 'Get all global master data (cached in Redis)' })
  bundle() {
    return this.master.getBundle();
  }

  @Get('milestones')
  async milestones() {
    return (await this.master.getBundle()).milestones;
  }

  @Get('vaccinations')
  async vaccinations() {
    return (await this.master.getBundle()).vaccinations;
  }

  @Get('activities')
  async activities() {
    return (await this.master.getBundle()).activities;
  }

  @Get('meal-schedules')
  async mealSchedules() {
    return (await this.master.getBundle()).mealSchedules;
  }

  @Get('monitoring-items')
  async monitoringItems() {
    return (await this.master.getBundle()).monitoringItems;
  }
}
