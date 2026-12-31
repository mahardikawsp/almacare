import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type AuthUser,
} from '../common/decorators/current-user.decorator';
import { PrismaService } from '../database/prisma.service';
import { MasterService } from '../master/master.service';
import { MediaService } from '../media/media.service';
import { RedisService } from '../redis/redis.service';

@ApiTags('Sync')
@ApiBearerAuth()
@Controller('sync')
export class SyncController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly master: MasterService,
    private readonly media: MediaService,
  ) {}

  @Get('bootstrap')
  @ApiOperation({
    summary: 'Fetch full user snapshot + master data (Redis versioned cache)',
  })
  async bootstrap(@CurrentUser() user: AuthUser) {
    const masterBundle = await this.master.getBundle();
    const userData = await this.redis.getOrSetVersioned(
      user.sub,
      'bootstrap',
      300,
      async () => {
        const [
          children,
          growthRecords,
          vaccinationRecords,
          milestoneLogs,
          monitoringLogs,
          activityLogs,
          dailyMenus,
          mealLogs,
          scheduleCategories,
          scheduleMembers,
          dailySchedules,
          scheduleLogs,
          journalTags,
          journalEntries,
          poopLogs,
        ] = await Promise.all([
          this.prisma.childProfile.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { createdAt: 'asc' },
          }),
          this.prisma.growthRecord.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { ageMonths: 'asc' },
          }),
          this.prisma.vaccinationRecord.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { createdAt: 'desc' },
          }),
          this.prisma.milestoneLog.findMany({ where: { userId: user.sub } }),
          this.prisma.monitoringLog.findMany({ where: { userId: user.sub } }),
          this.prisma.activityLog.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { createdAt: 'desc' },
          }),
          this.prisma.dailyMenu.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { createdAt: 'asc' },
          }),
          this.prisma.mealLog.findMany({ where: { userId: user.sub } }),
          this.prisma.scheduleCategory.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { createdAt: 'asc' },
          }),
          this.prisma.scheduleMember.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { createdAt: 'asc' },
          }),
          this.prisma.dailySchedule.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { timeLabel: 'asc' },
          }),
          this.prisma.scheduleLog.findMany({
            where: { userId: user.sub },
            orderBy: { createdAt: 'desc' },
          }),
          this.prisma.journalTag.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { createdAt: 'asc' },
          }),
          this.prisma.journalEntry.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { createdAt: 'desc' },
          }),
          this.prisma.poopLog.findMany({
            where: { userId: user.sub, deletedAt: null },
            orderBy: { loggedAt: 'desc' },
          }),
        ]);

        return {
          children: children.map((c) => ({
            ...c,
            avatarUrl: c.avatarFileId
              ? this.media.signMediaUrl(c.avatarFileId, user.sub)
              : null,
          })),
          growthRecords,
          vaccinationRecords,
          milestoneLogs,
          monitoringLogs,
          activityLogs,
          dailyMenus: dailyMenus.map((m) => ({
            ...m,
            imageSignedUrl: m.imageFileId
              ? this.media.signMediaUrl(m.imageFileId, user.sub)
              : m.imageUrl,
          })),
          mealLogs,
          scheduleCategories,
          scheduleMembers,
          dailySchedules,
          scheduleLogs,
          journalTags,
          journalEntries: journalEntries.map((j) => ({
            ...j,
            photoUrl: j.photoFileId
              ? this.media.signMediaUrl(j.photoFileId, user.sub)
              : null,
          })),
          poopLogs,
        };
      },
    );

    return {
      serverTime: new Date().toISOString(),
      master: masterBundle,
      data: userData,
    };
  }

  @Get('changes')
  @ApiQuery({ name: 'since', required: true, example: '2026-12-01T00:00:00.000Z' })
  @ApiOperation({ summary: 'Incremental sync of records changed after ISO timestamp' })
  async changes(@CurrentUser() user: AuthUser, @Query('since') sinceStr: string) {
    const since = new Date(sinceStr);
    if (Number.isNaN(since.getTime())) {
      return { serverTime: new Date().toISOString(), changes: {} };
    }

    const [
      children,
      growthRecords,
      vaccinationRecords,
      milestoneLogs,
      monitoringLogs,
      dailyMenus,
      dailySchedules,
      scheduleLogs,
      journalEntries,
      poopLogs,
    ] = await Promise.all([
      this.prisma.childProfile.findMany({
        where: { userId: user.sub, updatedAt: { gt: since } },
      }),
      this.prisma.growthRecord.findMany({
        where: { userId: user.sub, updatedAt: { gt: since } },
      }),
      this.prisma.vaccinationRecord.findMany({
        where: { userId: user.sub, updatedAt: { gt: since } },
      }),
      this.prisma.milestoneLog.findMany({
        where: { userId: user.sub, updatedAt: { gt: since } },
      }),
      this.prisma.monitoringLog.findMany({
        where: { userId: user.sub, updatedAt: { gt: since } },
      }),
      this.prisma.dailyMenu.findMany({
        where: { userId: user.sub, updatedAt: { gt: since } },
      }),
      this.prisma.dailySchedule.findMany({
        where: { userId: user.sub, updatedAt: { gt: since } },
      }),
      this.prisma.scheduleLog.findMany({
        where: { userId: user.sub, updatedAt: { gt: since } },
      }),
      this.prisma.journalEntry.findMany({
        where: { userId: user.sub, updatedAt: { gt: since } },
      }),
      this.prisma.poopLog.findMany({
        where: { userId: user.sub, updatedAt: { gt: since } },
      }),
    ]);

    return {
      serverTime: new Date().toISOString(),
      changes: {
        children,
        growthRecords,
        vaccinationRecords,
        milestoneLogs,
        monitoringLogs,
        dailyMenus,
        dailySchedules,
        scheduleLogs,
        journalEntries,
        poopLogs,
      },
    };
  }
}
