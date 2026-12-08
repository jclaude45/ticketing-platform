-- AlterTable
ALTER TABLE "Race" ADD COLUMN     "gpxUrl" TEXT,
ADD COLUMN     "track" JSONB;

-- AlterTable
ALTER TABLE "RaceSettings" ADD COLUMN     "faq" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "gallery" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "included" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "pickupHours" TEXT,
ADD COLUMN     "pickupMapUrl" TEXT,
ADD COLUMN     "pickupPlace" TEXT,
ADD COLUMN     "videoUrl" TEXT;

