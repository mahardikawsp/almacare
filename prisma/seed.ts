import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import { join } from 'path';

interface MasterSeedData {
  mealSchedules: Array<{
    slotCode: string;
    labelId: string;
    defaultTime: string;
  }>;
  activityCategories: Array<{
    id: string;
    nameId: string;
  }>;
  milestones: Array<{
    id: string;
    category: string;
    title: string;
    description: string;
    expectedAgeMin: number;
    expectedAgeMax: number;
    observationGuide: string;
    sourceRef: string;
  }>;
  vaccinations: Array<{
    id: string;
    vaccineName: string;
    doseNumber: number;
    recommendedAgeLabel: string;
    description: string;
  }>;
  activities: Array<{
    id: string;
    categoryId: string;
    title: string;
    difficulty: string;
    durationMinutes: number;
    recommendedAge: string;
    materials: string;
    stepsJson: string[];
    parentGuidance: string;
    benefits: string;
    safetyWarning: string;
    imageAsset: string;
    weekNumber: number;
    dayNumber: number;
  }>;
  monitoringItems: Array<{
    id: string;
    frequency: string;
    category: string;
    questionText: string;
    isMedicalAssessment: boolean;
  }>;
  defaultScheduleCategories?: Array<{ label: string; isActive: boolean }>;
  defaultScheduleMembers?: Array<{ name: string; isActive: boolean }>;
  defaultDailySchedules?: Array<{
    timePeriod: string;
    timeLabel: string;
    title: string;
    pic: string;
    category: string;
    isActive: boolean;
  }>;
  defaultJournalTags?: Array<{ label: string; isActive: boolean }>;
}

const prisma = new PrismaClient();

async function main() {
  const dataPath = join(__dirname, 'master-seed-data.json');
  const data = JSON.parse(readFileSync(dataPath, 'utf8')) as MasterSeedData;

  console.log('Seeding Alma Care master data (synced with Google Sheets)...');

  for (const ms of data.mealSchedules) {
    await prisma.mealSchedule.upsert({
      where: { slotCode: ms.slotCode },
      update: ms,
      create: ms,
    });
  }

  for (const cat of data.activityCategories) {
    await prisma.activityCategory.upsert({
      where: { id: cat.id },
      update: cat,
      create: cat,
    });
  }

  for (const m of data.milestones) {
    await prisma.milestone.upsert({
      where: { id: m.id },
      update: m,
      create: m,
    });
  }

  for (const v of data.vaccinations) {
    await prisma.vaccination.upsert({
      where: { id: v.id },
      update: v,
      create: v,
    });
  }

  for (const act of data.activities) {
    await prisma.activity.upsert({
      where: { id: act.id },
      update: act,
      create: act,
    });
  }

  for (const mon of data.monitoringItems) {
    await prisma.monitoringItem.upsert({
      where: { id: mon.id },
      update: mon,
      create: mon,
    });
  }

  // Seed default daily schedules & related lists idempotently for existing users
  const users = await prisma.user.findMany({ select: { id: true, phone: true } });
  let seededSchedules = 0;
  for (const user of users) {
    if (data.defaultScheduleCategories?.length) {
      const existingCats = await prisma.scheduleCategory.findMany({
        where: { userId: user.id, deletedAt: null },
        select: { label: true },
      });
      const existingCatSet = new Set(existingCats.map((c) => c.label.toLowerCase()));
      const missingCats = data.defaultScheduleCategories.filter(
        (c) => !existingCatSet.has(c.label.toLowerCase()),
      );
      if (missingCats.length > 0) {
        await prisma.scheduleCategory.createMany({
          data: missingCats.map((c) => ({ userId: user.id, label: c.label, isActive: c.isActive })),
        });
      }
    }

    if (data.defaultScheduleMembers?.length) {
      const existingMembers = await prisma.scheduleMember.findMany({
        where: { userId: user.id, deletedAt: null },
        select: { name: true },
      });
      const existingMemberSet = new Set(existingMembers.map((m) => m.name.toLowerCase()));
      const missingMembers = data.defaultScheduleMembers.filter(
        (m) => !existingMemberSet.has(m.name.toLowerCase()),
      );
      if (missingMembers.length > 0) {
        await prisma.scheduleMember.createMany({
          data: missingMembers.map((m) => ({ userId: user.id, name: m.name, isActive: m.isActive })),
        });
      }
    }

    if (data.defaultJournalTags?.length) {
      const existingTags = await prisma.journalTag.findMany({
        where: { userId: user.id, deletedAt: null },
        select: { label: true },
      });
      const existingTagSet = new Set(existingTags.map((t) => t.label.toLowerCase()));
      const missingTags = data.defaultJournalTags.filter(
        (t) => !existingTagSet.has(t.label.toLowerCase()),
      );
      if (missingTags.length > 0) {
        await prisma.journalTag.createMany({
          data: missingTags.map((t) => ({ userId: user.id, label: t.label, isActive: t.isActive })),
        });
      }
    }

    if (data.defaultDailySchedules?.length) {
      const existingSchedules = await prisma.dailySchedule.findMany({
        where: { userId: user.id, deletedAt: null },
        select: { timeLabel: true, title: true },
      });
      const existingSchSet = new Set(
        existingSchedules.map((s) => `${s.timeLabel.toLowerCase()}|${s.title.toLowerCase()}`),
      );
      const missingSchedules = data.defaultDailySchedules.filter(
        (s) => !existingSchSet.has(`${s.timeLabel.toLowerCase()}|${s.title.toLowerCase()}`),
      );
      if (missingSchedules.length > 0) {
        await prisma.dailySchedule.createMany({
          data: missingSchedules.map((s) => ({
            userId: user.id,
            timePeriod: s.timePeriod,
            timeLabel: s.timeLabel,
            title: s.title,
            pic: s.pic,
            category: s.category,
            isActive: s.isActive,
          })),
        });
        seededSchedules += missingSchedules.length;
      }
    }
  }

  console.log(
    `Seed completed: mealSchedules=${data.mealSchedules.length}, activityCategories=${data.activityCategories.length}, milestones=${data.milestones.length}, vaccinations=${data.vaccinations.length}, activities=${data.activities.length}, monitoringItems=${data.monitoringItems.length}, users=${users.length}, insertedDailySchedules=${seededSchedules}`,
  );
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
