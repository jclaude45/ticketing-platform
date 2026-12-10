-- Dates de réception de la confirmation des coureurs par SMS, e-mail et WhatsApp
-- AlterTable
ALTER TABLE "Participant" ADD COLUMN     "confirmEmailAt" TIMESTAMP(3),
ADD COLUMN     "confirmSmsAt" TIMESTAMP(3),
ADD COLUMN     "confirmWhatsappAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "WhatsappPending" ADD COLUMN     "participantId" TEXT;


-- Historique : ce qui a déjà été reçu, pour ne pas le renvoyer
-- E-mail : la confirmation part à chaque coureur confirmé ayant une adresse
UPDATE "Participant" SET "confirmEmailAt" = "confirmedAt"
WHERE "status" = 'CONFIRMED' AND "confirmedAt" IS NOT NULL AND "email" <> '';

-- SMS : les campagnes SMS envoyées aux coureurs
UPDATE "Participant" p SET "confirmSmsAt" = r."sentAt"
FROM (
  SELECT cr."participantId", MAX(cr."sentAt") AS "sentAt"
  FROM "CampaignRecipient" cr
  JOIN "NotificationCampaign" c ON c."id" = cr."campaignId"
  WHERE cr."status" = 'SENT' AND cr."participantId" IS NOT NULL AND c."channel" = 'SMS'
  GROUP BY cr."participantId"
) r
WHERE p."id" = r."participantId";

-- WhatsApp en attente de validation Meta : rattachés à leur coureur (numéro et dossard)
UPDATE "WhatsappPending" w SET "participantId" = p."id"
FROM "Participant" p
WHERE w."participantId" IS NULL AND w."template" LIKE 'zaya_dossard%'
  AND p."phone" = w."phone" AND p."bibNumber"::text = (w."params"->>3);
