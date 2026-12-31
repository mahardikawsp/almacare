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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags, PartialType } from '@nestjs/swagger';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  CurrentUser,
  type AuthUser,
} from '../common/decorators/current-user.decorator';
import { Idempotent } from '../common/decorators/metadata.decorators';
import { assertMediaOwner } from '../common/utils/ownership.util';
import { PrismaService } from '../database/prisma.service';
import { MediaService } from '../media/media.service';
import { RedisService } from '../redis/redis.service';

class CreateChildDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional() @IsString() @MaxLength(40) dob?: string;
  @IsOptional() @IsInt() @Min(0) ageMonths?: number;
  @IsOptional() @IsInt() @Min(0) ageDays?: number;
  @IsOptional() @IsString() @MaxLength(40) gender?: string;
  @IsOptional() @IsNumber() @Min(0) birthWeightKg?: number;
  @IsOptional() @IsNumber() @Min(0) birthLengthCm?: number;
  @IsOptional() @IsNumber() @Min(0) birthHeadCircCm?: number;
  @IsOptional() @IsString() @MaxLength(255) allergies?: string;
  @IsOptional() @IsUUID() avatarFileId?: string;
  @IsOptional() @IsString() @MaxLength(255) avatarAsset?: string;
}

class UpdateChildDto extends PartialType(CreateChildDto) {
  @IsOptional() @IsInt() @Min(1) version?: number;
}

@ApiTags('Children')
@ApiBearerAuth()
@Controller('children')
export class ChildrenController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly media: MediaService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List children for current user' })
  async list(@CurrentUser() user: AuthUser) {
    return this.redis.getOrSetVersioned(user.sub, 'children', 300, async () => {
      const rows = await this.prisma.childProfile.findMany({
        where: { userId: user.sub, deletedAt: null },
        orderBy: { createdAt: 'asc' },
      });
      return rows.map((c) => ({
        ...c,
        avatarUrl: c.avatarFileId
          ? this.media.signMediaUrl(c.avatarFileId, user.sub)
          : null,
      }));
    });
  }

  @Idempotent()
  @Post()
  @ApiOperation({ summary: 'Create child profile' })
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateChildDto) {
    await assertMediaOwner(this.prisma, user.sub, dto.avatarFileId);
    const created = await this.prisma.childProfile.create({
      data: {
        userId: user.sub,
        name: dto.name.trim(),
        dob: dto.dob ?? '-',
        ageMonths: dto.ageMonths ?? 0,
        ageDays: dto.ageDays ?? 0,
        gender: dto.gender ?? '-',
        birthWeightKg: dto.birthWeightKg ?? 0,
        birthLengthCm: dto.birthLengthCm ?? 0,
        birthHeadCircCm: dto.birthHeadCircCm ?? 0,
        allergies: dto.allergies ?? '-',
        avatarFileId: dto.avatarFileId,
        avatarAsset: dto.avatarAsset ?? 'assets/images/generated-1.png',
      },
    });
    await this.redis.bumpUserCacheVersion(user.sub);
    return {
      ...created,
      avatarUrl: created.avatarFileId
        ? this.media.signMediaUrl(created.avatarFileId, user.sub)
        : null,
    };
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update child profile (supports optimistic locking via version)' })
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateChildDto,
  ) {
    await assertMediaOwner(this.prisma, user.sub, dto.avatarFileId);
    const existing = await this.prisma.childProfile.findFirst({
      where: { id, userId: user.sub, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException('Profil anak tidak ditemukan.');
    }

    const res = await this.prisma.childProfile.updateMany({
      where: {
        id,
        userId: user.sub,
        deletedAt: null,
        ...(dto.version !== undefined ? { version: dto.version } : {}),
      },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.dob !== undefined ? { dob: dto.dob } : {}),
        ...(dto.ageMonths !== undefined ? { ageMonths: dto.ageMonths } : {}),
        ...(dto.ageDays !== undefined ? { ageDays: dto.ageDays } : {}),
        ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
        ...(dto.birthWeightKg !== undefined ? { birthWeightKg: dto.birthWeightKg } : {}),
        ...(dto.birthLengthCm !== undefined ? { birthLengthCm: dto.birthLengthCm } : {}),
        ...(dto.birthHeadCircCm !== undefined ? { birthHeadCircCm: dto.birthHeadCircCm } : {}),
        ...(dto.allergies !== undefined ? { allergies: dto.allergies } : {}),
        ...(dto.avatarFileId !== undefined ? { avatarFileId: dto.avatarFileId } : {}),
        ...(dto.avatarAsset !== undefined ? { avatarAsset: dto.avatarAsset } : {}),
        version: { increment: 1 },
      },
    });

    if (res.count === 0) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Data telah diubah perangkat lain. Muat ulang dan coba lagi.',
        details: { currentVersion: existing.version },
      });
    }

    await this.redis.bumpUserCacheVersion(user.sub);
    const updated = await this.prisma.childProfile.findUnique({ where: { id } });
    return {
      ...updated,
      avatarUrl: updated?.avatarFileId
        ? this.media.signMediaUrl(updated.avatarFileId, user.sub)
        : null,
    };
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Soft delete child profile' })
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const res = await this.prisma.childProfile.updateMany({
      where: { id, userId: user.sub, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (res.count === 0) {
      throw new NotFoundException('Profil anak tidak ditemukan.');
    }
    await this.redis.bumpUserCacheVersion(user.sub);
    return { deleted: true };
  }
}
