-- CreateEnum
CREATE TYPE "HelpCallAskTo" AS ENUM ('DESIGNER', 'TEAM_LEADER');

-- AlterTable
ALTER TABLE "HelpCall" ADD COLUMN     "askTo" "HelpCallAskTo";
