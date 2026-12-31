import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../database/prisma.service';

export async function assertChildOwner(
  prisma: PrismaService,
  userId: string,
  childId: string,
): Promise<void> {
  const child = await prisma.childProfile.findFirst({
    where: { id: childId, deletedAt: null },
    select: { id: true, userId: true },
  });
  if (!child) {
    throw new NotFoundException({
      code: 'CHILD_NOT_FOUND',
      message: 'Profil anak tidak ditemukan.',
    });
  }
  if (child.userId !== userId) {
    throw new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'Anda tidak memiliki akses ke profil anak ini.',
    });
  }
}

export async function assertMediaOwner(
  prisma: PrismaService,
  userId: string,
  mediaId: string | null | undefined,
): Promise<void> {
  if (!mediaId) return;
  const media = await prisma.mediaFile.findFirst({
    where: { id: mediaId, deletedAt: null },
    select: { id: true, userId: true },
  });
  if (!media || media.userId !== userId) {
    throw new ForbiddenException({
      code: 'INVALID_MEDIA_FILE',
      message: 'Referensi foto tidak valid atau bukan milik Anda.',
    });
  }
}
