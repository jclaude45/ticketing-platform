-- CreateEnum
CREATE TYPE "ResultStatus" AS ENUM ('FINISHED', 'DNF', 'DNS', 'DSQ');

-- AlterTable
ALTER TABLE "RaceSettings" ADD COLUMN     "ageCategories" JSONB,
ADD COLUMN     "rankByNetTime" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "resultsPublishedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "RaceResult" (
    "id" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "raceId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "status" "ResultStatus" NOT NULL,
    "officialMs" INTEGER,
    "netMs" INTEGER,
    "overallRank" INTEGER,
    "sexRank" INTEGER,
    "category" TEXT,
    "categoryRank" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RaceResult_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RaceResult_participantId_key" ON "RaceResult"("participantId");

-- CreateIndex
CREATE INDEX "RaceResult_raceId_overallRank_idx" ON "RaceResult"("raceId", "overallRank");

-- CreateIndex
CREATE INDEX "RaceResult_eventId_idx" ON "RaceResult"("eventId");

-- AddForeignKey
ALTER TABLE "RaceResult" ADD CONSTRAINT "RaceResult_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceResult" ADD CONSTRAINT "RaceResult_raceId_fkey" FOREIGN KEY ("raceId") REFERENCES "Race"("id") ON DELETE CASCADE ON UPDATE CASCADE;

