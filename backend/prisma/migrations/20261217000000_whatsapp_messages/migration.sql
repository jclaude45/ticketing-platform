-- CreateTable
CREATE TABLE "WhatsappMessage" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "button" TEXT,
    "participantId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'sent',
    "errorCode" INTEGER,
    "errorTitle" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsappMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WhatsappMessage_participantId_idx" ON "WhatsappMessage"("participantId");

-- CreateIndex
CREATE INDEX "WhatsappMessage_errorCode_updatedAt_idx" ON "WhatsappMessage"("errorCode", "updatedAt");

