import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import {
  CurrentUser,
  type AuthUser,
} from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/metadata.decorators';
import { assertChildOwner } from '../common/utils/ownership.util';
import { PrismaService } from '../database/prisma.service';
import { RedisService } from '../redis/redis.service';

class GrowthDto {
  @IsString() @MaxLength(40) measuredDate!: string;
  @IsInt() @Min(0) ageMonths!: number;
  @IsNumber() @Min(0) weightKg!: number;
  @IsNumber() @Min(0) heightCm!: number;
  @IsNumber() @Min(0) headCircCm!: number;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsInt() @Min(1) version?: number;
}

class VaccinationRecordDto {
  @IsOptional() @IsString() @MaxLength(80) vaccineId?: string;
  @IsString() @MaxLength(160) vaccineName!: string;
  @IsOptional() @IsInt() @Min(1) doseNumber?: number;
  @IsOptional() @IsString() @MaxLength(80) recommendedAge?: string;
  @IsOptional() @IsString() @MaxLength(40) status?: string;
  @IsOptional() @IsString() @MaxLength(40) actualDate?: string;
  @IsOptional() @IsString() @MaxLength(160) location?: string;
  @IsOptional() @IsString() @MaxLength(160) provider?: string;
  @IsOptional() @IsString() notes?: string;
}

class MilestoneLogDto {
  @IsString() @MaxLength(40) achievedDate!: string;
  @IsOptional() @IsString() parentNote?: string;
}

class MonitoringLogDto {
  @IsString() @MaxLength(40) checkedDate!: string;
}

class ActivityLogDto {
  @IsString() @MaxLength(80) activityId!: string;
  @IsString() @MaxLength(60) completedAt!: string;
  @IsOptional() @IsString() notes?: string;
}

class PoopLogDto {
  @IsString() loggedAt!: string;
  @IsOptional() @IsString() @MaxLength(40) consistency?: string;
  @IsOptional() @IsString() notes?: string;
}

@ApiTags('Health & Growth')
@ApiBearerAuth()
@Controller()
export class HealthRecordsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  // --- Growth Records ---
  @Get('children/:childId/growth')
  async listGrowth(@CurrentUser() user: AuthUser, @Param('childId') childId: string) {
    await assertChildOwner(this.prisma, user.sub, childId);
    return this.prisma.growthRecord.findMany({
      where: { userId: user.sub, childId, deletedAt: null },
      orderBy: { ageMonths: 'asc' },
    });
  }

  @Idempotent()
  @Post('children/:childId/growth')
  async createGrowth(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Body() dto: GrowthDto,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    const created = await this.prisma.growthRecord.create({
      data: {
        userId: user.sub,
        childId,
        measuredDate: dto.measuredDate,
        ageMonths: dto.ageMonths,
        weightKg: dto.weightKg,
        heightCm: dto.heightCm,
        headCircCm: dto.headCircCm,
        notes: dto.notes ?? '',
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return created;
  }

  @Patch('growth/:id')
  async updateGrowth(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: Partial<GrowthDto>,
  ) {
    const existing = await this.prisma.growthRecord.findFirst({
      where: { id, userId: user.sub, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Catatan pertumbuhan tidak ditemukan.');

    const res = await this.prisma.growthRecord.updateMany({
      where: {
        id,
        userId: user.sub,
        deletedAt: null,
        ...(dto.version !== undefined ? { version: dto.version } : {}),
      },
      data: {
        ...(dto.measuredDate !== undefined ? { measuredDate: dto.measuredDate } : {}),
        ...(dto.ageMonths !== undefined ? { ageMonths: dto.ageMonths } : {}),
        ...(dto.weightKg !== undefined ? { weightKg: dto.weightKg } : {}),
        ...(dto.heightCm !== undefined ? { heightCm: dto.heightCm } : {}),
        ...(dto.headCircCm !== undefined ? { headCircCm: dto.headCircCm } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Data telah diubah perangkat lain.',
      });
    }
    await this.redis.bumpUserCacheVersion(user.sub);
    return this.prisma.growthRecord.findUnique({ where: { id } });
  }

  @Delete('growth/:id')
  async deleteGrowth(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.prisma.growthRecord.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Catatan pertumbuhan tidak ditemukan.');
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }

  // --- Vaccination Records ---
  @Get('children/:childId/vaccinations')
  async listVaccinations(@CurrentUser() user: AuthUser, @Param('childId') childId: string) {
    await assertChildOwner(this.prisma, user.sub, childId);
    return this.prisma.vaccinationRecord.findMany({
      where: { userId: user.sub, childId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Idempotent()
  @Post('children/:childId/vaccinations')
  async createVaccination(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Body() dto: VaccinationRecordDto,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    const created = await this.prisma.vaccinationRecord.create({
      data: {
        userId: user.sub,
        childId,
        vaccineId: dto.vaccineId,
        vaccineName: dto.vaccineName.trim(),
        doseNumber: dto.doseNumber ?? 1,
        recommendedAge: dto.recommendedAge ?? '',
        status: dto.status ?? 'Selesai',
        actualDate: dto.actualDate,
        location: dto.location,
        provider: dto.provider,
        notes: dto.notes ?? '',
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return created;
  }

  @Delete('vaccinations/:id')
  async deleteVaccination(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.prisma.vaccinationRecord.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Data imunisasi tidak ditemukan.');
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }

  // --- Milestone Logs (Atomic Upsert) ---
  @Get('children/:childId/milestone-logs')
  async listMilestoneLogs(@CurrentUser() user: AuthUser, @Param('childId') childId: string) {
    await assertChildOwner(this.prisma, user.sub, childId);
    return this.prisma.milestoneLog.findMany({ where: { userId: user.sub, childId } });
  }

  @Put('children/:childId/milestone-logs/:milestoneId')
  @ApiOperation({ summary: 'Atomic upsert milestone achievement' })
  async upsertMilestoneLog(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Param('milestoneId') milestoneId: string,
    @Body() dto: MilestoneLogDto,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    const record = await this.prisma.milestoneLog.upsert({
      where: {
        userId_childId_milestoneId: { userId: user.sub, childId, milestoneId },
      },
      update: {
        achievedDate: dto.achievedDate,
        parentNote: dto.parentNote ?? '',
      },
      create: {
        userId: user.sub,
        childId,
        milestoneId,
        achievedDate: dto.achievedDate,
        parentNote: dto.parentNote ?? '',
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return record;
  }

  @Delete('children/:childId/milestone-logs/:milestoneId')
  async deleteMilestoneLog(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Param('milestoneId') milestoneId: string,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    await this.prisma.milestoneLog.deleteMany({
      where: { userId: user.sub, childId, milestoneId },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }

  // --- Monitoring Logs (Checklist KIA - Atomic Upsert) ---
  @Get('children/:childId/monitoring-logs')
  async listMonitoringLogs(@CurrentUser() user: AuthUser, @Param('childId') childId: string) {
    await assertChildOwner(this.prisma, user.sub, childId);
    return this.prisma.monitoringLog.findMany({ where: { userId: user.sub, childId } });
  }

  @Put('children/:childId/monitoring-logs/:itemId')
  async upsertMonitoringLog(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Param('itemId') monitoringItemId: string,
    @Body() dto: MonitoringLogDto,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    const record = await this.prisma.monitoringLog.upsert({
      where: {
        userId_childId_monitoringItemId: { userId: user.sub, childId, monitoringItemId },
      },
      update: { checkedDate: dto.checkedDate },
      create: {
        userId: user.sub,
        childId,
        monitoringItemId,
        checkedDate: dto.checkedDate,
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return record;
  }

  @Delete('children/:childId/monitoring-logs/:itemId')
  async deleteMonitoringLog(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Param('itemId') monitoringItemId: string,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    await this.prisma.monitoringLog.deleteMany({
      where: { userId: user.sub, childId, monitoringItemId },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }

  // --- Activity Logs ---
  @Get('children/:childId/activity-logs')
  async listActivityLogs(@CurrentUser() user: AuthUser, @Param('childId') childId: string) {
    await assertChildOwner(this.prisma, user.sub, childId);
    return this.prisma.activityLog.findMany({
      where: { userId: user.sub, childId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Idempotent()
  @Post('children/:childId/activity-logs')
  async createActivityLog(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Body() dto: ActivityLogDto,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    const created = await this.prisma.activityLog.create({
      data: {
        userId: user.sub,
        childId,
        activityId: dto.activityId,
        completedAt: dto.completedAt,
        notes: dto.notes ?? '',
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return created;
  }

  // --- Poop Logs ---
  @Get('children/:childId/poop-logs')
  async listPoopLogs(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Query('date') date?: string,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    const where: Record<string, unknown> = {
      userId: user.sub,
      childId,
      deletedAt: null,
    };
    if (date) {
      const start = new Date(`${date}T00:00:00.000Z`);
      const end = new Date(`${date}T23:59:59.999Z`);
      if (!Number.isNaN(start.getTime())) {
        where.loggedAt = { gte: start, lte: end };
      }
    }
    return this.prisma.poopLog.findMany({
      where,
      orderBy: { loggedAt: 'desc' },
    });
  }

  @Idempotent()
  @Post('children/:childId/poop-logs')
  async createPoopLog(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Body() dto: PoopLogDto,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    const created = await this.prisma.poopLog.create({
      data: {
        userId: user.sub,
        childId,
        loggedAt: new Date(dto.loggedAt),
        consistency: dto.consistency ?? 'Normal',
        notes: dto.notes ?? '',
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return created;
  }

  @Patch('poop-logs/:id')
  async updatePoopLog(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: Partial<PoopLogDto>,
  ) {
    const res = await this.prisma.poopLog.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: {
        ...(dto.loggedAt ? { loggedAt: new Date(dto.loggedAt) } : {}),
        ...(dto.consistency !== undefined ? { consistency: dto.consistency } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) throw new NotFoundException('Log BAB tidak ditemukan.');
    await this.redis.bumpUserCacheVersion(user.sub);
    return this.prisma.poopLog.findUnique({ where: { id } });
  }

  @Delete('poop-logs/:id')
  async deletePoopLog(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.prisma.poopLog.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Log BAB tidak ditemukan.');
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }
}

// Keep IsBoolean imported cleanly for potential extensions
export type _Placeholder = typeof IsBoolean;
