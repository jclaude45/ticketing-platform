-- Consentements WhatsApp (billets et dossards envoyés par WhatsApp)
-- CreateTable
CREATE TABLE "WhatsappContact" (
    "phone" TEXT NOT NULL,
    "optedInAt" TIMESTAMP(3),
    "optedOutAt" TIMESTAMP(3),
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsappContact_pkey" PRIMARY KEY ("phone")
);

