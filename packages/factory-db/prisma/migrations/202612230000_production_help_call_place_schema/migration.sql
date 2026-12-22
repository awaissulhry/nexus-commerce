-- AlterTable
ALTER TABLE "HelpCall" ADD COLUMN     "perPerson" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "place" TEXT,
ADD COLUMN     "standsElsewhere" BOOLEAN NOT NULL DEFAULT false;

