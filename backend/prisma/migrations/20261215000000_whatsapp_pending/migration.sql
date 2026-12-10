-- Messages WhatsApp en attente de la validation de leur modèle par Meta
-- CreateTable
CREATE TABLE "WhatsappPending" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "button" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsappPending_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WhatsappPending_createdAt_idx" ON "WhatsappPending"("createdAt");

