-- AlterTable
ALTER TABLE "ControllerEvent" ADD COLUMN     "acceptedAt" TIMESTAMP(3),
ADD COLUMN     "invitationToken" TEXT;

-- CreateIndex
CREATE INDEX "ControllerEvent_invitationToken_idx" ON "ControllerEvent"("invitationToken");


-- Assignments made so far were made directly: they count as accepted
UPDATE "ControllerEvent" SET "acceptedAt" = "assignedAt";
