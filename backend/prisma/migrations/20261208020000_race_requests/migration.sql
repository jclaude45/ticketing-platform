-- CreateEnum
CREATE TYPE "CertificateStatus" AS ENUM ('TO_PROVIDE', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "WaitlistStatus" AS ENUM ('WAITING', 'INVITED', 'REGISTERED', 'EXPIRED', 'LEFT');

-- CreateEnum
CREATE TYPE "RaceRequestStatus" AS ENUM ('PENDING', 'DONE', 'CANCELLED');

-- DropIndex
DROP INDEX "Refund_paymentId_key";

-- AlterTable
ALTER TABLE "Race" ADD COLUMN     "waitlistHeld" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Participant" ADD COLUMN     "certificateKey" TEXT,
ADD COLUMN     "certificateNote" TEXT,
ADD COLUMN     "certificateStatus" "CertificateStatus" NOT NULL DEFAULT 'TO_PROVIDE',
ADD COLUMN     "certificateUploadedAt" TIMESTAMP(3),
ADD COLUMN     "transferredFromId" TEXT,
ADD COLUMN     "waitlistEntryId" TEXT;

-- AlterTable
ALTER TABLE "Refund" ADD COLUMN     "participantId" TEXT;

-- CreateTable
CREATE TABLE "ParticipantHistory" (
    "id" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "actorType" TEXT NOT NULL,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ParticipantHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RaceTransfer" (
    "id" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "toEmail" TEXT,
    "toPhone" TEXT,
    "fee" DECIMAL(10,2) NOT NULL,
    "status" "RaceRequestStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "newRunner" JSONB,
    "newCustomerId" TEXT,
    "paymentId" TEXT,
    "newParticipantId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "RaceTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RaceDeferral" (
    "id" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "proofKey" TEXT NOT NULL,
    "fee" DECIMAL(10,2) NOT NULL,
    "status" "RaceRequestStatus" NOT NULL DEFAULT 'PENDING',
    "paymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "RaceDeferral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RaceWaitlistEntry" (
    "id" TEXT NOT NULL,
    "raceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "status" "WaitlistStatus" NOT NULL DEFAULT 'WAITING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "invitedAt" TIMESTAMP(3),
    "inviteExpiresAt" TIMESTAMP(3),
    "inviteTokenHash" TEXT,
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "RaceWaitlistEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ParticipantHistory_participantId_idx" ON "ParticipantHistory"("participantId");

-- CreateIndex
CREATE UNIQUE INDEX "RaceTransfer_tokenHash_key" ON "RaceTransfer"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "RaceTransfer_paymentId_key" ON "RaceTransfer"("paymentId");

-- CreateIndex
CREATE INDEX "RaceTransfer_participantId_idx" ON "RaceTransfer"("participantId");

-- CreateIndex
CREATE UNIQUE INDEX "RaceDeferral_participantId_key" ON "RaceDeferral"("participantId");

-- CreateIndex
CREATE UNIQUE INDEX "RaceDeferral_paymentId_key" ON "RaceDeferral"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "RaceWaitlistEntry_inviteTokenHash_key" ON "RaceWaitlistEntry"("inviteTokenHash");

-- CreateIndex
CREATE INDEX "RaceWaitlistEntry_raceId_status_createdAt_idx" ON "RaceWaitlistEntry"("raceId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RaceWaitlistEntry_raceId_customerId_key" ON "RaceWaitlistEntry"("raceId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "Refund_participantId_key" ON "Refund"("participantId");

-- CreateIndex
CREATE INDEX "Refund_paymentId_idx" ON "Refund"("paymentId");

-- AddForeignKey
ALTER TABLE "ParticipantHistory" ADD CONSTRAINT "ParticipantHistory_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceTransfer" ADD CONSTRAINT "RaceTransfer_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceTransfer" ADD CONSTRAINT "RaceTransfer_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceDeferral" ADD CONSTRAINT "RaceDeferral_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceDeferral" ADD CONSTRAINT "RaceDeferral_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceWaitlistEntry" ADD CONSTRAINT "RaceWaitlistEntry_raceId_fkey" FOREIGN KEY ("raceId") REFERENCES "Race"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceWaitlistEntry" ADD CONSTRAINT "RaceWaitlistEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

