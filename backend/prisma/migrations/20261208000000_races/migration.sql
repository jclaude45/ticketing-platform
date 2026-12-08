-- CreateEnum
CREATE TYPE "RaceSurface" AS ENUM ('ROAD', 'TRAIL', 'MIXED');

-- AlterEnum
ALTER TYPE "EventType" ADD VALUE 'RACE';

-- CreateTable
CREATE TABLE "Race" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "distanceKm" DECIMAL(6,3) NOT NULL,
    "surface" "RaceSurface" NOT NULL DEFAULT 'ROAD',
    "startAt" TIMESTAMP(3) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "availableCount" INTEGER NOT NULL,
    "minAge" INTEGER,
    "bibStart" INTEGER NOT NULL,
    "bibEnd" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Race_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RacePriceTier" (
    "id" TEXT NOT NULL,
    "raceId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RacePriceTier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RaceSettings" (
    "eventId" TEXT NOT NULL,
    "certificateRequired" BOOLEAN NOT NULL DEFAULT false,
    "certificateDeadline" TIMESTAMP(3),
    "transferDeadline" TIMESTAMP(3),
    "transferFee" DECIMAL(10,2),
    "deferralDeadline" TIMESTAMP(3),
    "deferralFee" DECIMAL(10,2),
    "refundPolicy" TEXT,
    "refundDeadline" TIMESTAMP(3),
    "rules" TEXT,
    "tshirtSizes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "customFields" JSONB NOT NULL DEFAULT '[]',
    "maxFreePerOrder" INTEGER NOT NULL DEFAULT 10,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RaceSettings_pkey" PRIMARY KEY ("eventId")
);

-- CreateIndex
CREATE INDEX "Race_eventId_idx" ON "Race"("eventId");

-- CreateIndex
CREATE INDEX "RacePriceTier_raceId_idx" ON "RacePriceTier"("raceId");

-- AddForeignKey
ALTER TABLE "Race" ADD CONSTRAINT "Race_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RacePriceTier" ADD CONSTRAINT "RacePriceTier_raceId_fkey" FOREIGN KEY ("raceId") REFERENCES "Race"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceSettings" ADD CONSTRAINT "RaceSettings_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

