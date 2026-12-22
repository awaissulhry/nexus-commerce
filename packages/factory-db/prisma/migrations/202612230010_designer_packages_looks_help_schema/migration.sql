-- CreateEnum
CREATE TYPE "DocumentLookScope" AS ENUM ('EVERYBODY', 'CUSTOMER', 'PAPER');

-- CreateEnum
CREATE TYPE "DesignerContactStep" AS ENUM ('NONE', 'PASS', 'WRITE');

-- CreateEnum
CREATE TYPE "DesignerContactUntil" AS ENUM ('DESIGN_APPROVED', 'DAY', 'NO_END');

-- CreateEnum
CREATE TYPE "DesignerContactEnd" AS ENUM ('CHANGED', 'STOPPED', 'UNDONE', 'DESIGN_APPROVED');

-- CreateEnum
CREATE TYPE "DesignerPassKind" AS ENUM ('MESSAGE', 'DESIGN', 'ASK', 'SHOWN');

-- CreateEnum
CREATE TYPE "DesignerPassState" AS ENUM ('WAITS', 'SENT', 'DECLINED', 'TAKEN_BACK');

-- CreateEnum
CREATE TYPE "PackageState" AS ENUM ('ASKED', 'CHANGED', 'CONFIRMED', 'REFUSED', 'TAKEN_BACK');

-- CreateEnum
CREATE TYPE "PackageMadeBy" AS ENUM ('CUSTOMER', 'OFFICE');

-- CreateEnum
CREATE TYPE "PackageAddressFrom" AS ENUM ('OWN_ADDRESS', 'OWN_CUSTOMER', 'TYPED');

-- CreateEnum
CREATE TYPE "PackageCourier" AS ENUM ('FACTORY_PICKS', 'COURIER', 'OWN_LABEL', 'COLLECTS');

-- CreateEnum
CREATE TYPE "PackagePayer" AS ENUM ('FACTORY', 'CUSTOMER', 'CUSTOMER_ACCOUNT');

-- CreateEnum
CREATE TYPE "PackageWhenNotReady" AS ENUM ('ASK', 'WAIT', 'SEND_REST');

-- CreateEnum
CREATE TYPE "PackagePlace" AS ENUM ('FACTORY', 'OUR_WAREHOUSE');

-- CreateEnum
CREATE TYPE "PackageAnswer" AS ENUM ('KEEP', 'SAME_PIECE', 'WAIT_UNTIL', 'REPLACED', 'LEFT_OUT');

-- CreateEnum
CREATE TYPE "PackageSide" AS ENUM ('CUSTOMER', 'OFFICE', 'FLOOR', 'APP');

-- CreateEnum
CREATE TYPE "PackageStepKind" AS ENUM ('ASKED', 'CHANGED', 'YES', 'NO', 'TAKEN_BACK', 'UNDONE', 'PROPOSED', 'PROPOSAL_NO', 'SWAPPED', 'JOINED', 'LEFT_WITHOUT', 'STOP_ASKED', 'STOP_TOO_LATE', 'LABEL');

-- AlterTable
ALTER TABLE "HelpCall" ADD COLUMN     "perPerson" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "place" TEXT,
ADD COLUMN     "standsElsewhere" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "documentLookId" UUID,
ADD COLUMN     "paperKept" JSONB,
ADD COLUMN     "paperWords" JSONB;

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "packageId" UUID,
ADD COLUMN     "packerSince" TIMESTAMPTZ(3),
ADD COLUMN     "packerUserId" UUID,
ADD COLUMN     "packerWorkerId" UUID;

-- CreateTable
CREATE TABLE "DocumentLook" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "scope" "DocumentLookScope" NOT NULL DEFAULT 'EVERYBODY',
    "partyId" UUID,
    "revision" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "design" JSONB NOT NULL,
    "papers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "usedAt" TIMESTAMPTZ(3),
    "usedById" UUID,
    "stoppedAt" TIMESTAMPTZ(3),
    "stoppedById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "DocumentLook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DesignerContact" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "step" "DesignerContactStep" NOT NULL,
    "recordType" TEXT,
    "recordId" UUID,
    "until" "DesignerContactUntil" NOT NULL,
    "untilDay" DATE,
    "actId" UUID NOT NULL,
    "endedAt" TIMESTAMPTZ(3),
    "endReason" "DesignerContactEnd",
    "endedById" UUID,
    "endActId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,

    CONSTRAINT "DesignerContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DesignerPass" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "recordType" TEXT NOT NULL,
    "recordId" UUID NOT NULL,
    "kind" "DesignerPassKind" NOT NULL,
    "state" "DesignerPassState" NOT NULL,
    "bodyText" TEXT NOT NULL DEFAULT '',
    "attachmentFileIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "threadId" UUID,
    "messageId" UUID,
    "approvalRequestId" UUID,
    "sentMessageId" UUID,
    "movedById" UUID,
    "movedAt" TIMESTAMPTZ(3),
    "movedWords" TEXT,
    "movedActId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,

    CONSTRAINT "DesignerPass_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Package" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "customerSeq" INTEGER,
    "state" "PackageState" NOT NULL DEFAULT 'ASKED',
    "madeBy" "PackageMadeBy" NOT NULL DEFAULT 'CUSTOMER',
    "askedAt" TIMESTAMPTZ(3) NOT NULL,
    "askedById" UUID,
    "toFrom" "PackageAddressFrom" NOT NULL DEFAULT 'TYPED',
    "toName" TEXT NOT NULL,
    "toLines" TEXT NOT NULL,
    "toPostcode" TEXT,
    "toCity" TEXT NOT NULL,
    "toCountry" TEXT,
    "toPhone" TEXT,
    "courier" "PackageCourier" NOT NULL DEFAULT 'FACTORY_PICKS',
    "courierName" TEXT,
    "labelFileId" UUID,
    "payer" "PackagePayer" NOT NULL,
    "transportPrice" INTEGER,
    "transportCurrency" TEXT,
    "wantedOn" DATE,
    "leavesOn" DATE,
    "whenNotReady" "PackageWhenNotReady" NOT NULL DEFAULT 'ASK',
    "word" TEXT,
    "answerWord" TEXT,
    "refusalCode" TEXT,
    "refusalWords" TEXT,
    "answeredAt" TIMESTAMPTZ(3),
    "answeredById" UUID,
    "proposalId" UUID,
    "stopAskedAt" TIMESTAMPTZ(3),
    "remindedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "Package_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackageLine" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "place" "PackagePlace" NOT NULL DEFAULT 'FACTORY',
    "warehouseShipmentId" UUID,
    "salesOrderLineId" UUID NOT NULL,
    "size" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "answer" "PackageAnswer",
    "keeps" INTEGER,
    "insteadSalesOrderLineId" UUID,
    "insteadSize" TEXT,
    "insteadQuantity" INTEGER,
    "waitUntil" DATE,
    "readyOn" DATE,
    "answeredBy" "PackageSide",
    "takenOutAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackageLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackageLineOffer" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "lineId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "answer" "PackageAnswer" NOT NULL,
    "insteadSalesOrderLineId" UUID,
    "insteadSize" TEXT,
    "insteadQuantity" INTEGER,
    "waitUntil" DATE,
    "closedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackageLineOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackageStep" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "packageId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" "PackageStepKind" NOT NULL,
    "side" "PackageSide" NOT NULL,
    "fromState" "PackageState",
    "toState" "PackageState" NOT NULL,
    "byUserId" UUID,
    "byWorkerId" UUID,
    "words" TEXT,
    "undoesId" UUID,
    "picture" JSONB NOT NULL,
    "transportPrice" INTEGER,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PackageStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackageRule" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID,
    "portalOn" BOOLEAN NOT NULL DEFAULT false,
    "couriers" JSONB,
    "payer" "PackagePayer",
    "transportPrice" INTEGER,
    "justTell" BOOLEAN,
    "floorAsksCustomer" BOOLEAN,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "PackageRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DocumentLook_tenantId_companyId_usedAt_idx" ON "DocumentLook"("tenantId", "companyId", "usedAt");

-- CreateIndex
CREATE INDEX "DocumentLook_tenantId_partyId_idx" ON "DocumentLook"("tenantId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentLook_tenantId_key_key" ON "DocumentLook"("tenantId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentLook_tenantId_companyId_id_key" ON "DocumentLook"("tenantId", "companyId", "id");

-- CreateIndex
CREATE INDEX "DesignerContact_tenantId_userId_idx" ON "DesignerContact"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "DesignerContact_tenantId_partyId_idx" ON "DesignerContact"("tenantId", "partyId");

-- CreateIndex
CREATE INDEX "DesignerContact_tenantId_actId_idx" ON "DesignerContact"("tenantId", "actId");

-- CreateIndex
CREATE INDEX "DesignerPass_tenantId_recordType_recordId_idx" ON "DesignerPass"("tenantId", "recordType", "recordId");

-- CreateIndex
CREATE INDEX "DesignerPass_tenantId_state_partyId_idx" ON "DesignerPass"("tenantId", "state", "partyId");

-- CreateIndex
CREATE INDEX "DesignerPass_tenantId_userId_idx" ON "DesignerPass"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "DesignerPass_tenantId_threadId_messageId_idx" ON "DesignerPass"("tenantId", "threadId", "messageId");

-- CreateIndex
CREATE INDEX "DesignerPass_tenantId_sentMessageId_idx" ON "DesignerPass"("tenantId", "sentMessageId");

-- CreateIndex
CREATE INDEX "Package_tenantId_companyId_state_idx" ON "Package"("tenantId", "companyId", "state");

-- CreateIndex
CREATE INDEX "Package_tenantId_partyId_state_idx" ON "Package"("tenantId", "partyId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "Package_tenantId_partyId_id_key" ON "Package"("tenantId", "partyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Package_tenantId_companyId_partyId_customerSeq_key" ON "Package"("tenantId", "companyId", "partyId", "customerSeq");

-- CreateIndex
CREATE INDEX "PackageLine_tenantId_packageId_idx" ON "PackageLine"("tenantId", "packageId");

-- CreateIndex
CREATE INDEX "PackageLine_tenantId_salesOrderLineId_idx" ON "PackageLine"("tenantId", "salesOrderLineId");

-- CreateIndex
CREATE INDEX "PackageLine_tenantId_insteadSalesOrderLineId_idx" ON "PackageLine"("tenantId", "insteadSalesOrderLineId");

-- CreateIndex
CREATE INDEX "PackageLine_tenantId_warehouseShipmentId_idx" ON "PackageLine"("tenantId", "warehouseShipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "PackageLine_tenantId_partyId_packageId_id_key" ON "PackageLine"("tenantId", "partyId", "packageId", "id");

-- CreateIndex
CREATE INDEX "PackageLineOffer_tenantId_lineId_idx" ON "PackageLineOffer"("tenantId", "lineId");

-- CreateIndex
CREATE INDEX "PackageLineOffer_tenantId_insteadSalesOrderLineId_idx" ON "PackageLineOffer"("tenantId", "insteadSalesOrderLineId");

-- CreateIndex
CREATE UNIQUE INDEX "PackageStep_tenantId_packageId_seq_key" ON "PackageStep"("tenantId", "packageId", "seq");

-- CreateIndex
CREATE INDEX "PackageRule_tenantId_companyId_partyId_idx" ON "PackageRule"("tenantId", "companyId", "partyId");

-- CreateIndex
CREATE INDEX "Invoice_tenantId_documentLookId_idx" ON "Invoice"("tenantId", "documentLookId");

-- CreateIndex
CREATE INDEX "Shipment_tenantId_packageId_idx" ON "Shipment"("tenantId", "packageId");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_tenantId_partyId_id_key" ON "Shipment"("tenantId", "partyId", "id");

-- AddForeignKey
ALTER TABLE "DocumentLook" ADD CONSTRAINT "DocumentLook_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "Company"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DocumentLook" ADD CONSTRAINT "DocumentLook_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DesignerContact" ADD CONSTRAINT "DesignerContact_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DesignerPass" ADD CONSTRAINT "DesignerPass_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DesignerPass" ADD CONSTRAINT "DesignerPass_tenantId_threadId_messageId_fkey" FOREIGN KEY ("tenantId", "threadId", "messageId") REFERENCES "Message"("tenantId", "threadId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "DesignerPass" ADD CONSTRAINT "DesignerPass_tenantId_sentMessageId_fkey" FOREIGN KEY ("tenantId", "sentMessageId") REFERENCES "Message"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_tenantId_companyId_documentLookId_fkey" FOREIGN KEY ("tenantId", "companyId", "documentLookId") REFERENCES "DocumentLook"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Package" ADD CONSTRAINT "Package_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "Company"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Package" ADD CONSTRAINT "Package_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Package" ADD CONSTRAINT "Package_tenantId_labelFileId_fkey" FOREIGN KEY ("tenantId", "labelFileId") REFERENCES "StoredFile"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PackageLine" ADD CONSTRAINT "PackageLine_tenantId_partyId_packageId_fkey" FOREIGN KEY ("tenantId", "partyId", "packageId") REFERENCES "Package"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PackageLine" ADD CONSTRAINT "PackageLine_tenantId_partyId_salesOrderLineId_fkey" FOREIGN KEY ("tenantId", "partyId", "salesOrderLineId") REFERENCES "SalesOrderLine"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PackageLine" ADD CONSTRAINT "PackageLine_tenantId_partyId_insteadSalesOrderLineId_fkey" FOREIGN KEY ("tenantId", "partyId", "insteadSalesOrderLineId") REFERENCES "SalesOrderLine"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PackageLine" ADD CONSTRAINT "PackageLine_tenantId_partyId_warehouseShipmentId_fkey" FOREIGN KEY ("tenantId", "partyId", "warehouseShipmentId") REFERENCES "Shipment"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PackageLineOffer" ADD CONSTRAINT "PackageLineOffer_tenantId_partyId_packageId_lineId_fkey" FOREIGN KEY ("tenantId", "partyId", "packageId", "lineId") REFERENCES "PackageLine"("tenantId", "partyId", "packageId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PackageLineOffer" ADD CONSTRAINT "PackageLineOffer_tenantId_partyId_insteadSalesOrderLineId_fkey" FOREIGN KEY ("tenantId", "partyId", "insteadSalesOrderLineId") REFERENCES "SalesOrderLine"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PackageStep" ADD CONSTRAINT "PackageStep_tenantId_partyId_packageId_fkey" FOREIGN KEY ("tenantId", "partyId", "packageId") REFERENCES "Package"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PackageRule" ADD CONSTRAINT "PackageRule_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "Company"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PackageRule" ADD CONSTRAINT "PackageRule_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_tenantId_partyId_packageId_fkey" FOREIGN KEY ("tenantId", "partyId", "packageId") REFERENCES "Package"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

