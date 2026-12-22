-- CreateEnum
CREATE TYPE "PhoneAlarmState" AS ENUM ('ON', 'OFF', 'BLOCKED', 'NEEDS_HOME_SCREEN', 'NOT_SUPPORTED', 'LOST');

-- CreateEnum
CREATE TYPE "CallAlarmEnd" AS ENUM ('COMING', 'SOLVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CallRingOutcome" AS ENUM ('SENT', 'GONE', 'FAILED');

-- AlterEnum
ALTER TYPE "IntegrationProvider" ADD VALUE 'WEB_PUSH';

-- CreateTable
CREATE TABLE "PhoneAlarm" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "siteId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "state" "PhoneAlarmState" NOT NULL,
    "endpoint" TEXT,
    "keysSecretId" UUID,
    "turnedOnAt" TIMESTAMPTZ(3),
    "lastSentAt" TIMESTAMPTZ(3),
    "lastFailedAt" TIMESTAMPTZ(3),
    "lastShownAt" TIMESTAMPTZ(3),
    "reportedAt" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhoneAlarm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallAlarm" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "siteId" UUID NOT NULL,
    "callId" UUID NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "rounds" INTEGER NOT NULL DEFAULT 0,
    "lastRoundAt" TIMESTAMPTZ(3),
    "nextRoundAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),
    "endReason" "CallAlarmEnd",
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallAlarm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallRing" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "siteId" UUID NOT NULL,
    "alarmId" UUID NOT NULL,
    "phoneAlarmId" UUID,
    "pushSubscriptionId" UUID,
    "rounds" INTEGER NOT NULL DEFAULT 1,
    "outcome" "CallRingOutcome" NOT NULL,
    "lastSentAt" TIMESTAMPTZ(3),
    "shownAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallRing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PhoneAlarm_tenantId_siteId_workerId_idx" ON "PhoneAlarm"("tenantId", "siteId", "workerId");

-- CreateIndex
CREATE UNIQUE INDEX "PhoneAlarm_tenantId_siteId_deviceId_key" ON "PhoneAlarm"("tenantId", "siteId", "deviceId");

-- CreateIndex
CREATE UNIQUE INDEX "PhoneAlarm_tenantId_keysSecretId_key" ON "PhoneAlarm"("tenantId", "keysSecretId");

-- CreateIndex
CREATE UNIQUE INDEX "PhoneAlarm_tenantId_siteId_id_key" ON "PhoneAlarm"("tenantId", "siteId", "id");

-- CreateIndex
CREATE INDEX "CallAlarm_tenantId_nextRoundAt_idx" ON "CallAlarm"("tenantId", "nextRoundAt");

-- CreateIndex
CREATE UNIQUE INDEX "CallAlarm_tenantId_siteId_callId_key" ON "CallAlarm"("tenantId", "siteId", "callId");

-- CreateIndex
CREATE UNIQUE INDEX "CallAlarm_tenantId_siteId_id_key" ON "CallAlarm"("tenantId", "siteId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CallRing_tenantId_alarmId_phoneAlarmId_key" ON "CallRing"("tenantId", "alarmId", "phoneAlarmId");

-- CreateIndex
CREATE UNIQUE INDEX "CallRing_tenantId_alarmId_pushSubscriptionId_key" ON "CallRing"("tenantId", "alarmId", "pushSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_tenantId_id_key" ON "PushSubscription"("tenantId", "id");

-- AddForeignKey
ALTER TABLE "PhoneAlarm" ADD CONSTRAINT "PhoneAlarm_tenantId_siteId_deviceId_fkey" FOREIGN KEY ("tenantId", "siteId", "deviceId") REFERENCES "Device"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PhoneAlarm" ADD CONSTRAINT "PhoneAlarm_tenantId_siteId_workerId_fkey" FOREIGN KEY ("tenantId", "siteId", "workerId") REFERENCES "Worker"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PhoneAlarm" ADD CONSTRAINT "PhoneAlarm_tenantId_keysSecretId_fkey" FOREIGN KEY ("tenantId", "keysSecretId") REFERENCES "SecretValue"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CallAlarm" ADD CONSTRAINT "CallAlarm_tenantId_siteId_callId_fkey" FOREIGN KEY ("tenantId", "siteId", "callId") REFERENCES "HelpCall"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CallRing" ADD CONSTRAINT "CallRing_tenantId_siteId_alarmId_fkey" FOREIGN KEY ("tenantId", "siteId", "alarmId") REFERENCES "CallAlarm"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CallRing" ADD CONSTRAINT "CallRing_tenantId_siteId_phoneAlarmId_fkey" FOREIGN KEY ("tenantId", "siteId", "phoneAlarmId") REFERENCES "PhoneAlarm"("tenantId", "siteId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CallRing" ADD CONSTRAINT "CallRing_tenantId_pushSubscriptionId_fkey" FOREIGN KEY ("tenantId", "pushSubscriptionId") REFERENCES "PushSubscription"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

