-- « Billets uniquement dans l'app » : QR tournant dans l'app ZAYA, pas de QR dans l'e-mail de commande
ALTER TABLE "Event" ADD COLUMN     "appOnlyTickets" BOOLEAN NOT NULL DEFAULT false;
