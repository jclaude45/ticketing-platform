-- CreateEnum
CREATE TYPE "PlaceStatus" AS ENUM ('ACTIVE', 'HIDDEN', 'CLOSED');

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "hiddenAt" TIMESTAMP(3),
ADD COLUMN     "hiddenById" TEXT,
ADD COLUMN     "hiddenReason" TEXT;

-- CreateTable
CREATE TABLE "Place" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameNorm" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "address" TEXT,
    "commune" TEXT,
    "city" TEXT NOT NULL DEFAULT 'Kinshasa',
    "country" TEXT NOT NULL DEFAULT 'CD',
    "phone" TEXT,
    "website" TEXT,
    "socials" JSONB,
    "status" "PlaceStatus" NOT NULL DEFAULT 'ACTIVE',
    "partner" BOOLEAN NOT NULL DEFAULT false,
    "googlePlaceId" TEXT,
    "lockedFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "hiddenAt" TIMESTAMP(3),
    "hiddenReason" TEXT,
    "hiddenById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Place_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlaceSource" (
    "id" TEXT NOT NULL,
    "placeId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "license" TEXT NOT NULL,
    "sourceCategory" TEXT,
    "sourceUpdatedAt" TIMESTAMP(3),
    "raw" JSONB NOT NULL,
    "missedImports" INTEGER NOT NULL DEFAULT 0,
    "lastImportId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlaceSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CategoryMapping" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceCategory" TEXT NOT NULL,
    "zayaCategory" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CategoryMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRun" (
    "id" TEXT NOT NULL,
    "sources" TEXT[],
    "version" TEXT NOT NULL,
    "area" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "records" INTEGER NOT NULL DEFAULT 0,
    "added" INTEGER NOT NULL DEFAULT 0,
    "updated" INTEGER NOT NULL DEFAULT 0,
    "hidden" INTEGER NOT NULL DEFAULT 0,
    "visibleBefore" INTEGER NOT NULL DEFAULT 0,
    "visibleAfter" INTEGER NOT NULL DEFAULT 0,
    "report" JSONB,
    "plan" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,

    CONSTRAINT "ImportRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Place_status_latitude_longitude_idx" ON "Place"("status", "latitude", "longitude");

-- CreateIndex
CREATE INDEX "Place_status_category_idx" ON "Place"("status", "category");

-- CreateIndex
CREATE INDEX "Place_nameNorm_idx" ON "Place"("nameNorm");

-- CreateIndex
CREATE INDEX "PlaceSource_placeId_idx" ON "PlaceSource"("placeId");

-- CreateIndex
CREATE INDEX "PlaceSource_source_sourceCategory_idx" ON "PlaceSource"("source", "sourceCategory");

-- CreateIndex
CREATE UNIQUE INDEX "PlaceSource_source_sourceId_key" ON "PlaceSource"("source", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "CategoryMapping_source_sourceCategory_key" ON "CategoryMapping"("source", "sourceCategory");

-- CreateIndex
CREATE INDEX "ImportRun_createdAt_idx" ON "ImportRun"("createdAt");

-- AddForeignKey
ALTER TABLE "PlaceSource" ADD CONSTRAINT "PlaceSource_placeId_fkey" FOREIGN KEY ("placeId") REFERENCES "Place"("id") ON DELETE CASCADE ON UPDATE CASCADE;

