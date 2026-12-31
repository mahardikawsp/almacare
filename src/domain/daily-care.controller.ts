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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags, PartialType } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import {
  CurrentUser,
  type AuthUser,
} from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/metadata.decorators';
import {
  assertChildOwner,
  assertMediaOwner,
} from '../common/utils/ownership.util';
import { PrismaService } from '../database/prisma.service';
import { MediaService } from '../media/media.service';
import { RedisService } from '../redis/redis.service';

class DailyMenuDto {
  @IsString() @MaxLength(60) slotCode!: string;
  @IsString() @MaxLength(180) title!: string;
  @IsOptional() @IsString() @MaxLength(120) texture?: string;
  @IsOptional() @IsString() @MaxLength(160) portionGuide?: string;
  @IsOptional() @IsArray() ingredients?: string[];
  @IsOptional() @IsArray() steps?: string[];
  @IsOptional() @IsArray() nutritionTags?: string[];
  @IsOptional() @IsString() @MaxLength(255) allergens?: string;
  @IsOptional() @IsUUID() imageFileId?: string;
  @IsOptional() @IsString() @MaxLength(500) imageUrl?: string;
  @IsOptional() @IsInt() @Min(1) version?: number;
}

class MealLogDto {
  @IsString() @MaxLength(40) intakeStatus!: string;
  @IsString() @MaxLength(40) recordedDate!: string;
}

class DailyScheduleDto {
  @IsString() @MaxLength(20) timePeriod!: string;
  @IsString() @MaxLength(20) timeLabel!: string;
  @IsString() @MaxLength(180) title!: string;
  @IsOptional() @IsString() @MaxLength(100) pic?: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() @Min(1) version?: number;
}

class ToggleScheduleLogDto {
  @IsUUID() scheduleId!: string;
  @IsString() @MaxLength(100) memberName!: string;
  @IsString() logDate!: string; // YYYY-MM-DD
  @IsString() @MaxLength(60) completedAt!: string;
}

class LabelDto {
  @IsString() @MaxLength(80) label!: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

class MemberDto {
  @IsString() @MaxLength(100) name!: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

class JournalEntryDto {
  @IsUUID() childId!: string;
  @IsString() @MaxLength(40) entryDate!: string;
  @IsOptional() @IsString() @MaxLength(80) tag?: string;
  @IsString() @MaxLength(200) title!: string;
  @IsOptional() @IsString() content?: string;
  @IsOptional() @IsUUID() photoFileId?: string;
  @IsOptional() @IsString() @MaxLength(255) imageAsset?: string;
  @IsOptional() @IsInt() @Min(1) version?: number;
}

class UpdateJournalEntryDto extends PartialType(JournalEntryDto) {}
class UpdateDailyMenuDto extends PartialType(DailyMenuDto) {}
class UpdateDailyScheduleDto extends PartialType(DailyScheduleDto) {}

@ApiTags('Daily Care (Menus, Schedules, Journals)')
@ApiBearerAuth()
@Controller()
export class DailyCareController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly media: MediaService,
  ) {}

  // --- Daily Menus & Meal Logs ---
  @Get('daily-menus')
  async listMenus(@CurrentUser() user: AuthUser) {
    const rows = await this.prisma.dailyMenu.findMany({
      where: { userId: user.sub, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((m) => ({
      ...m,
      imageSignedUrl: m.imageFileId
        ? this.media.signMediaUrl(m.imageFileId, user.sub)
        : m.imageUrl,
    }));
  }

  @Idempotent()
  @Post('daily-menus')
  async createMenu(@CurrentUser() user: AuthUser, @Body() dto: DailyMenuDto) {
    await assertMediaOwner(this.prisma, user.sub, dto.imageFileId);
    const created = await this.prisma.dailyMenu.create({
      data: {
        userId: user.sub,
        slotCode: dto.slotCode,
        title: dto.title.trim(),
        texture: dto.texture ?? '',
        portionGuide: dto.portionGuide ?? '',
        ingredientsJson: dto.ingredients ?? [],
        stepsJson: dto.steps ?? [],
        nutritionTags: dto.nutritionTags ?? [],
        allergens: dto.allergens ?? '-',
        imageFileId: dto.imageFileId,
        imageUrl: dto.imageUrl,
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return created;
  }

  @Patch('daily-menus/:id')
  async updateMenu(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateDailyMenuDto,
  ) {
    await assertMediaOwner(this.prisma, user.sub, dto.imageFileId);
    const res = await this.prisma.dailyMenu.updateMany({
      where: {
        id,
        userId: user.sub,
        deletedAt: null,
        ...(dto.version !== undefined ? { version: dto.version } : {}),
      },
      data: {
        ...(dto.slotCode !== undefined ? { slotCode: dto.slotCode } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.texture !== undefined ? { texture: dto.texture } : {}),
        ...(dto.portionGuide !== undefined ? { portionGuide: dto.portionGuide } : {}),
        ...(dto.ingredients !== undefined ? { ingredientsJson: dto.ingredients } : {}),
        ...(dto.steps !== undefined ? { stepsJson: dto.steps } : {}),
        ...(dto.nutritionTags !== undefined ? { nutritionTags: dto.nutritionTags } : {}),
        ...(dto.allergens !== undefined ? { allergens: dto.allergens } : {}),
        ...(dto.imageFileId !== undefined ? { imageFileId: dto.imageFileId } : {}),
        ...(dto.imageUrl !== undefined ? { imageUrl: dto.imageUrl } : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new ConflictException('Menu tidak ditemukan atau versi sudah berubah.');
    }
    await this.redis.bumpUserCacheVersion(user.sub);
    return this.prisma.dailyMenu.findUnique({ where: { id } });
  }

  @Delete('daily-menus/:id')
  async deleteMenu(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.prisma.dailyMenu.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Menu tidak ditemukan.');
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }

  @Put('children/:childId/meal-logs/:menuId')
  async upsertMealLog(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Param('menuId') dailyMenuId: string,
    @Body() dto: MealLogDto,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    const menu = await this.prisma.dailyMenu.findFirst({
      where: { id: dailyMenuId, userId: user.sub, deletedAt: null },
      select: { id: true },
    });
    if (!menu) throw new NotFoundException('Menu tidak ditemukan.');

    const record = await this.prisma.mealLog.upsert({
      where: {
        userId_childId_dailyMenuId_recordedDate: {
          userId: user.sub,
          childId,
          dailyMenuId,
          recordedDate: dto.recordedDate,
        },
      },
      update: { intakeStatus: dto.intakeStatus },
      create: {
        userId: user.sub,
        childId,
        dailyMenuId,
        intakeStatus: dto.intakeStatus,
        recordedDate: dto.recordedDate,
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return record;
  }

  // --- Daily Schedules & Logs ---
  @Get('daily-schedules')
  listSchedules(@CurrentUser() user: AuthUser) {
    return this.prisma.dailySchedule.findMany({
      where: { userId: user.sub, deletedAt: null },
      orderBy: { timeLabel: 'asc' },
    });
  }

  @Idempotent()
  @Post('daily-schedules')
  async createSchedule(@CurrentUser() user: AuthUser, @Body() dto: DailyScheduleDto) {
    const created = await this.prisma.dailySchedule.create({
      data: {
        userId: user.sub,
        timePeriod: dto.timePeriod,
        timeLabel: dto.timeLabel,
        title: dto.title.trim(),
        pic: dto.pic ?? 'Ibu',
        category: dto.category ?? 'Rutinitas',
        isActive: dto.isActive ?? true,
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return created;
  }

  @Patch('daily-schedules/:id')
  async updateSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateDailyScheduleDto,
  ) {
    const res = await this.prisma.dailySchedule.updateMany({
      where: {
        id,
        userId: user.sub,
        deletedAt: null,
        ...(dto.version !== undefined ? { version: dto.version } : {}),
      },
      data: {
        ...(dto.timePeriod !== undefined ? { timePeriod: dto.timePeriod } : {}),
        ...(dto.timeLabel !== undefined ? { timeLabel: dto.timeLabel } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.pic !== undefined ? { pic: dto.pic } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new ConflictException('Jadwal tidak ditemukan atau versi sudah berubah.');
    }
    await this.redis.bumpUserCacheVersion(user.sub);
    return this.prisma.dailySchedule.findUnique({ where: { id } });
  }

  @Delete('daily-schedules/:id')
  async deleteSchedule(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.prisma.dailySchedule.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Jadwal tidak ditemukan.');
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }

  @Get('children/:childId/schedule-logs')
  async listScheduleLogs(@CurrentUser() user: AuthUser, @Param('childId') childId: string) {
    await assertChildOwner(this.prisma, user.sub, childId);
    return this.prisma.scheduleLog.findMany({
      where: { userId: user.sub, childId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Race-condition-safe toggle using Redis distributed lock + DB unique constraint.
   */
  @Post('children/:childId/schedule-logs/toggle')
  @ApiOperation({ summary: 'Toggle daily schedule completion per member safely' })
  async toggleScheduleLog(
    @CurrentUser() user: AuthUser,
    @Param('childId') childId: string,
    @Body() dto: ToggleScheduleLogDto,
  ) {
    await assertChildOwner(this.prisma, user.sub, childId);
    const schedule = await this.prisma.dailySchedule.findFirst({
      where: { id: dto.scheduleId, userId: user.sub, deletedAt: null },
      select: { id: true },
    });
    if (!schedule) throw new NotFoundException('Jadwal tidak ditemukan.');

    const logDate = new Date(`${dto.logDate}T00:00:00.000Z`);
    const memberName = dto.memberName.trim();
    const lockKey = `lock:schlog:${user.sub}:${childId}:${dto.scheduleId}:${memberName.toLowerCase()}:${dto.logDate}`;

    return this.redis.withLock(lockKey, 5, async () => {
      const existing = await this.prisma.scheduleLog.findUnique({
        where: {
          userId_childId_scheduleId_memberName_logDate: {
            userId: user.sub,
            childId,
            scheduleId: dto.scheduleId,
            memberName,
            logDate,
          },
        },
      });

      if (existing) {
        await this.prisma.scheduleLog.delete({ where: { id: existing.id } });
        await this.redis.bumpUserCacheVersion(user.sub);
        return { completed: false };
      }

      const created = await this.prisma.scheduleLog.create({
        data: {
          userId: user.sub,
          childId,
          scheduleId: dto.scheduleId,
          memberName,
          logDate,
          completedAt: dto.completedAt,
        },
      });
      await this.redis.bumpUserCacheVersion(user.sub);
      return { completed: true, log: created };
    });
  }

  // --- Schedule Categories ---
  @Get('schedule-categories')
  listScheduleCategories(@CurrentUser() user: AuthUser) {
    return this.prisma.scheduleCategory.findMany({
      where: { userId: user.sub, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
  }

  @Idempotent()
  @Post('schedule-categories')
  async createScheduleCategory(@CurrentUser() user: AuthUser, @Body() dto: LabelDto) {
    const created = await this.prisma.scheduleCategory.create({
      data: { userId: user.sub, label: dto.label.trim(), isActive: dto.isActive ?? true },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return created;
  }

  @Delete('schedule-categories/:id')
  async deleteScheduleCategory(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.prisma.scheduleCategory.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Kategori tidak ditemukan.');
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }

  // --- Schedule Members ---
  @Get('schedule-members')
  listScheduleMembers(@CurrentUser() user: AuthUser) {
    return this.prisma.scheduleMember.findMany({
      where: { userId: user.sub, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
  }

  @Idempotent()
  @Post('schedule-members')
  async createScheduleMember(@CurrentUser() user: AuthUser, @Body() dto: MemberDto) {
    const created = await this.prisma.scheduleMember.create({
      data: { userId: user.sub, name: dto.name.trim(), isActive: dto.isActive ?? true },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return created;
  }

  @Delete('schedule-members/:id')
  async deleteScheduleMember(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.prisma.scheduleMember.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Anggota tidak ditemukan.');
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }

  // --- Journal Tags ---
  @Get('journal-tags')
  listJournalTags(@CurrentUser() user: AuthUser) {
    return this.prisma.journalTag.findMany({
      where: { userId: user.sub, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
  }

  @Idempotent()
  @Post('journal-tags')
  async createJournalTag(@CurrentUser() user: AuthUser, @Body() dto: LabelDto) {
    const created = await this.prisma.journalTag.create({
      data: { userId: user.sub, label: dto.label.trim(), isActive: dto.isActive ?? true },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return created;
  }

  @Delete('journal-tags/:id')
  async deleteJournalTag(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.prisma.journalTag.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Tag tidak ditemukan.');
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }

  // --- Journal Entries ---
  @Get('journals')
  async listJournals(@CurrentUser() user: AuthUser) {
    const rows = await this.prisma.journalEntry.findMany({
      where: { userId: user.sub, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((j) => ({
      ...j,
      photoUrl: j.photoFileId
        ? this.media.signMediaUrl(j.photoFileId, user.sub)
        : null,
    }));
  }

  @Idempotent()
  @Post('journals')
  async createJournal(@CurrentUser() user: AuthUser, @Body() dto: JournalEntryDto) {
    await assertChildOwner(this.prisma, user.sub, dto.childId);
    await assertMediaOwner(this.prisma, user.sub, dto.photoFileId);

    const created = await this.prisma.journalEntry.create({
      data: {
        userId: user.sub,
        childId: dto.childId,
        entryDate: dto.entryDate,
        tag: dto.tag ?? 'Momen Harian',
        title: dto.title.trim(),
        content: dto.content ?? '',
        photoFileId: dto.photoFileId,
        imageAsset: dto.imageAsset,
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return {
      ...created,
      photoUrl: created.photoFileId
        ? this.media.signMediaUrl(created.photoFileId, user.sub)
        : null,
    };
  }

  @Patch('journals/:id')
  async updateJournal(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateJournalEntryDto,
  ) {
    await assertMediaOwner(this.prisma, user.sub, dto.photoFileId);
    const res = await this.prisma.journalEntry.updateMany({
      where: {
        id,
        userId: user.sub,
        deletedAt: null,
        ...(dto.version !== undefined ? { version: dto.version } : {}),
      },
      data: {
        ...(dto.entryDate !== undefined ? { entryDate: dto.entryDate } : {}),
        ...(dto.tag !== undefined ? { tag: dto.tag } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.content !== undefined ? { content: dto.content } : {}),
        ...(dto.photoFileId !== undefined ? { photoFileId: dto.photoFileId } : {}),
        ...(dto.imageAsset !== undefined ? { imageAsset: dto.imageAsset } : {}),
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new ConflictException('Jurnal tidak ditemukan atau versi sudah berubah.');
    }
    await this.redis.bumpUserCacheVersion(user.sub);
    const updated = await this.prisma.journalEntry.findUnique({ where: { id } });
    return {
      ...updated,
      photoUrl: updated?.photoFileId
        ? this.media.signMediaUrl(updated.photoFileId, user.sub)
        : null,
    };
  }

  @Delete('journals/:id')
  async deleteJournal(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.prisma.journalEntry.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Jurnal tidak ditemukan.');
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }
}
