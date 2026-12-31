import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { RedisService } from '../redis/redis.service';

const MASTER_TTL_SECONDS = 6 * 60 * 60; // 6 hours

@Injectable()
export class MasterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  getBundle() {
    return this.redis.getOrSetGlobal('bundle', MASTER_TTL_SECONDS, async () => {
      const [
        milestones,
        vaccinations,
        activityCategories,
        activities,
        mealSchedules,
        monitoringItems,
      ] = await Promise.all([
        this.prisma.milestone.findMany({ orderBy: { id: 'asc' } }),
        this.prisma.vaccination.findMany({ orderBy: { id: 'asc' } }),
        this.prisma.activityCategory.findMany({ orderBy: { id: 'asc' } }),
        this.prisma.activity.findMany({ orderBy: { dayNumber: 'asc' } }),
        this.prisma.mealSchedule.findMany({ orderBy: { defaultTime: 'asc' } }),
        this.prisma.monitoringItem.findMany({ orderBy: { id: 'asc' } }),
      ]);
      return {
        milestones,
        vaccinations,
        activityCategories,
        activities,
        mealSchedules,
        monitoringItems,
      };
    });
  }
}
