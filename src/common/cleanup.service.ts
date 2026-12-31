import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class CleanupService {
  private readonly logger = new Logger(CleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async cleanupExpiredRecords(): Promise<void> {
    const now = new Date();
    const [idem, sessions] = await Promise.all([
      this.prisma.idempotencyKey.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      this.prisma.userSession.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
    ]);
    this.logger.log(
      `Cleanup finished: idempotencyKeys=${idem.count}, expiredSessions=${sessions.count}`,
    );
  }
}
