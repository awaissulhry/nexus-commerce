-- CreateEnum
CREATE TYPE "AgreedPriceState" AS ENUM ('OFFER', 'AGREED');

-- CreateEnum
CREATE TYPE "AgreedPriceAskState" AS ENUM ('OPEN', 'DONE', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "LinePriceSource" AS ENUM ('AGREED', 'HAND');

-- CreateEnum
CREATE TYPE "BrandCustomerKind" AS ENUM ('RIDER', 'TEAM', 'SHOP', 'COMPANY');

-- CreateEnum
CREATE TYPE "BrandPaymentMethod" AS ENUM ('BANK_TRANSFER', 'CASH', 'CARD', 'PAYPAL', 'OTHER');

-- CreateEnum
CREATE TYPE "OrderStructureRouteKind" AS ENUM ('PRODUCT', 'TEMPLATE', 'OWN');

-- CreateEnum
CREATE TYPE "StyleImageView" AS ENUM ('FRONT', 'BACK', 'DETAIL');

-- CreateEnum
CREATE TYPE "StyleArtworkMethod" AS ENUM ('PRINT', 'PATCH', 'EMBROIDERY');

-- AlterEnum
ALTER TYPE "PeoplePurpose" ADD VALUE 'FLOOR_CHAT';

-- AlterTable
ALTER TABLE "HelpCall" ADD COLUMN     "customerAskedAt" TIMESTAMPTZ(3),
ADD COLUMN     "customerAskedById" UUID;

-- AlterTable
ALTER TABLE "OrderStructure" ADD COLUMN     "routeKind" "OrderStructureRouteKind" NOT NULL DEFAULT ('PRODUCT'::text)::"OrderStructureRouteKind",
ADD COLUMN     "routeTemplateId" UUID;

-- AlterTable
ALTER TABLE "PortalOrderRequestLine" ADD COLUMN     "materialValueId" UUID;

-- AlterTable
ALTER TABLE "ProductTypeProfile" ADD COLUMN     "roughStandardCost" INTEGER,
ADD COLUMN     "smallParts" BOOLEAN NOT NULL DEFAULT ('false'::text)::boolean;

-- AlterTable
ALTER TABLE "SalesOrderLine" ADD COLUMN     "agreedUnitPrice" DECIMAL(18,6),
ADD COLUMN     "priceSource" "LinePriceSource";

-- AlterTable
ALTER TABLE "StyleImage" ADD COLUMN     "view" "StyleImageView";

-- CreateTable
CREATE TABLE "AgreedPriceStep" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "fromQty" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "AgreedPriceStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgreedPrice" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "styleId" UUID NOT NULL,
    "materialValueId" UUID NOT NULL,
    "stepId" UUID NOT NULL,
    "unitPrice" DECIMAL(18,6) NOT NULL,
    "currency" TEXT NOT NULL,
    "state" "AgreedPriceState" NOT NULL,
    "offeredAt" TIMESTAMPTZ(3) NOT NULL,
    "offeredById" UUID NOT NULL,
    "agreedAt" TIMESTAMPTZ(3),
    "agreedById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgreedPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgreedPriceAsk" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "styleId" UUID,
    "materialValueId" UUID,
    "stepId" UUID,
    "wish" DECIMAL(18,6),
    "note" TEXT,
    "askedById" UUID NOT NULL,
    "askedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "state" "AgreedPriceAskState" NOT NULL DEFAULT 'OPEN',
    "answeredAt" TIMESTAMPTZ(3),
    "answeredById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgreedPriceAsk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandCustomer" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "BrandCustomerKind" NOT NULL DEFAULT 'RIDER',
    "note" TEXT,
    "archivedAt" TIMESTAMPTZ(3),
    "erasedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,

    CONSTRAINT "BrandCustomer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandCustomerContact" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "name" TEXT,
    "role" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrandCustomerContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandCustomerAddress" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "label" TEXT,
    "lines" TEXT,
    "postcode" TEXT,
    "city" TEXT,
    "country" TEXT,
    "isDelivery" BOOLEAN NOT NULL DEFAULT false,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrandCustomerAddress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandCustomerLink" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "label" TEXT,
    "url" TEXT,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrandCustomerLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandCustomerOrder" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "recordType" TEXT NOT NULL,
    "recordId" UUID NOT NULL,
    "saleAmount" INTEGER,
    "currency" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,

    CONSTRAINT "BrandCustomerOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandCustomerPayment" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "customerOrderId" UUID,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "paidOn" DATE NOT NULL,
    "method" "BrandPaymentMethod" NOT NULL,
    "note" TEXT,
    "byId" UUID NOT NULL,
    "takenOutAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrandCustomerPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandCustomerChange" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "customerId" UUID,
    "what" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "isMoney" BOOLEAN NOT NULL DEFAULT false,
    "byId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrandCustomerChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandBookAgreement" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "textVersion" TEXT NOT NULL,
    "acceptedById" UUID NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrandBookAgreement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderDeliverTo" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "partyId" UUID NOT NULL,
    "recordType" TEXT NOT NULL,
    "recordId" UUID NOT NULL,
    "brandCustomerId" UUID,
    "name" TEXT NOT NULL,
    "lines" TEXT NOT NULL,
    "postcode" TEXT,
    "city" TEXT NOT NULL,
    "country" TEXT,
    "phone" TEXT,
    "endedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID NOT NULL,

    CONSTRAINT "OrderDeliverTo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatGroup" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID,
    "partyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "tone" TEXT NOT NULL,
    "icon" TEXT NOT NULL,
    "photoFileId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMPTZ(3),
    "deletedById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ChatGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatGroupMember" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "groupId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "addedById" UUID NOT NULL,
    "addedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMPTZ(3),
    "endedById" UUID,

    CONSTRAINT "ChatGroupMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMention" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "threadId" UUID NOT NULL,
    "messageId" UUID NOT NULL,
    "partyId" UUID,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMention_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageErasure" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "threadId" UUID NOT NULL,
    "messageId" UUID NOT NULL,
    "partyId" UUID,
    "byId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageErasure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageHide" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "threadId" UUID NOT NULL,
    "messageId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "partyId" UUID,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageHide_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderPortalPerson" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "recordType" TEXT NOT NULL,
    "recordId" UUID NOT NULL,
    "partyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "addedById" UUID NOT NULL,
    "addedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMPTZ(3),
    "endedById" UUID,

    CONSTRAINT "OrderPortalPerson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FloorRoom" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "siteId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "FloorRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerFileAsk" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID,
    "partyId" UUID NOT NULL,
    "recordType" TEXT NOT NULL,
    "recordId" UUID NOT NULL,
    "what" TEXT NOT NULL,
    "dueOn" DATE,
    "askedById" UUID NOT NULL,
    "answeredFileId" UUID,
    "answeredAt" TIMESTAMPTZ(3),
    "answeredById" UUID,
    "withdrawnAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerFileAsk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderStructureStep" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "companyId" UUID NOT NULL,
    "structureId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "departmentId" UUID NOT NULL,
    "minutes" DECIMAL(10,3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "OrderStructureStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StyleArtwork" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL DEFAULT (NULLIF(current_setting('factory.tenant_id'::text, true), ''::text))::uuid,
    "styleId" UUID NOT NULL,
    "revisionId" UUID,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT,
    "place" TEXT,
    "widthMm" INTEGER,
    "heightMm" INTEGER,
    "method" "StyleArtworkMethod" NOT NULL DEFAULT 'PRINT',
    "colourReference" TEXT,
    "fileId" UUID,
    "takenOutAt" TIMESTAMPTZ(3),
    "takenOutById" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "StyleArtwork_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AgreedPriceStep_tenantId_partyId_year_fromQty_key" ON "AgreedPriceStep"("tenantId", "partyId", "year", "fromQty");

-- CreateIndex
CREATE UNIQUE INDEX "AgreedPriceStep_tenantId_partyId_year_id_key" ON "AgreedPriceStep"("tenantId", "partyId", "year", "id");

-- CreateIndex
CREATE INDEX "AgreedPrice_tenantId_styleId_idx" ON "AgreedPrice"("tenantId", "styleId");

-- CreateIndex
CREATE UNIQUE INDEX "AgreedPrice_tenantId_partyId_year_styleId_materialValueId_s_key" ON "AgreedPrice"("tenantId", "partyId", "year", "styleId", "materialValueId", "stepId");

-- CreateIndex
CREATE INDEX "AgreedPriceAsk_tenantId_partyId_year_state_idx" ON "AgreedPriceAsk"("tenantId", "partyId", "year", "state");

-- CreateIndex
CREATE UNIQUE INDEX "BrandCustomer_tenantId_partyId_id_key" ON "BrandCustomer"("tenantId", "partyId", "id");

-- CreateIndex
CREATE INDEX "BrandCustomerContact_tenantId_customerId_idx" ON "BrandCustomerContact"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "BrandCustomerAddress_tenantId_customerId_idx" ON "BrandCustomerAddress"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "BrandCustomerLink_tenantId_customerId_idx" ON "BrandCustomerLink"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "BrandCustomerOrder_tenantId_customerId_idx" ON "BrandCustomerOrder"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "BrandCustomerOrder_tenantId_recordType_recordId_key" ON "BrandCustomerOrder"("tenantId", "recordType", "recordId");

-- CreateIndex
CREATE UNIQUE INDEX "BrandCustomerOrder_tenantId_partyId_id_key" ON "BrandCustomerOrder"("tenantId", "partyId", "id");

-- CreateIndex
CREATE INDEX "BrandCustomerPayment_tenantId_customerId_idx" ON "BrandCustomerPayment"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "BrandCustomerPayment_tenantId_customerOrderId_idx" ON "BrandCustomerPayment"("tenantId", "customerOrderId");

-- CreateIndex
CREATE INDEX "BrandCustomerChange_tenantId_partyId_at_idx" ON "BrandCustomerChange"("tenantId", "partyId", "at");

-- CreateIndex
CREATE INDEX "BrandCustomerChange_tenantId_customerId_idx" ON "BrandCustomerChange"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "BrandBookAgreement_tenantId_partyId_textVersion_key" ON "BrandBookAgreement"("tenantId", "partyId", "textVersion");

-- CreateIndex
CREATE INDEX "OrderDeliverTo_tenantId_recordType_recordId_idx" ON "OrderDeliverTo"("tenantId", "recordType", "recordId");

-- CreateIndex
CREATE INDEX "OrderDeliverTo_tenantId_partyId_idx" ON "OrderDeliverTo"("tenantId", "partyId");

-- CreateIndex
CREATE INDEX "ChatGroup_tenantId_partyId_idx" ON "ChatGroup"("tenantId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatGroup_tenantId_partyId_id_key" ON "ChatGroup"("tenantId", "partyId", "id");

-- CreateIndex
CREATE INDEX "ChatGroupMember_tenantId_groupId_idx" ON "ChatGroupMember"("tenantId", "groupId");

-- CreateIndex
CREATE INDEX "ChatGroupMember_tenantId_userId_idx" ON "ChatGroupMember"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "ChatGroupMember_tenantId_partyId_idx" ON "ChatGroupMember"("tenantId", "partyId");

-- CreateIndex
CREATE INDEX "ChatMention_tenantId_userId_idx" ON "ChatMention"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "ChatMention_tenantId_threadId_idx" ON "ChatMention"("tenantId", "threadId");

-- CreateIndex
CREATE INDEX "ChatMention_tenantId_partyId_idx" ON "ChatMention"("tenantId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMention_tenantId_messageId_userId_key" ON "ChatMention"("tenantId", "messageId", "userId");

-- CreateIndex
CREATE INDEX "MessageErasure_tenantId_threadId_idx" ON "MessageErasure"("tenantId", "threadId");

-- CreateIndex
CREATE INDEX "MessageErasure_tenantId_partyId_idx" ON "MessageErasure"("tenantId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageErasure_tenantId_messageId_key" ON "MessageErasure"("tenantId", "messageId");

-- CreateIndex
CREATE INDEX "MessageHide_tenantId_userId_idx" ON "MessageHide"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "MessageHide_tenantId_partyId_idx" ON "MessageHide"("tenantId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageHide_tenantId_messageId_userId_key" ON "MessageHide"("tenantId", "messageId", "userId");

-- CreateIndex
CREATE INDEX "OrderPortalPerson_tenantId_recordType_recordId_idx" ON "OrderPortalPerson"("tenantId", "recordType", "recordId");

-- CreateIndex
CREATE INDEX "OrderPortalPerson_tenantId_userId_idx" ON "OrderPortalPerson"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "OrderPortalPerson_tenantId_partyId_idx" ON "OrderPortalPerson"("tenantId", "partyId");

-- CreateIndex
CREATE UNIQUE INDEX "FloorRoom_tenantId_siteId_key" ON "FloorRoom"("tenantId", "siteId");

-- CreateIndex
CREATE INDEX "CustomerFileAsk_tenantId_recordType_recordId_idx" ON "CustomerFileAsk"("tenantId", "recordType", "recordId");

-- CreateIndex
CREATE INDEX "CustomerFileAsk_tenantId_partyId_idx" ON "CustomerFileAsk"("tenantId", "partyId");

-- CreateIndex
CREATE INDEX "CustomerFileAsk_tenantId_answeredFileId_idx" ON "CustomerFileAsk"("tenantId", "answeredFileId");

-- CreateIndex
CREATE INDEX "OrderStructureStep_tenantId_departmentId_idx" ON "OrderStructureStep"("tenantId", "departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderStructureStep_tenantId_structureId_seq_key" ON "OrderStructureStep"("tenantId", "structureId", "seq");

-- CreateIndex
CREATE INDEX "StyleArtwork_tenantId_styleId_seq_idx" ON "StyleArtwork"("tenantId", "styleId", "seq");

-- CreateIndex
CREATE INDEX "StyleArtwork_tenantId_fileId_idx" ON "StyleArtwork"("tenantId", "fileId");

-- CreateIndex
CREATE INDEX "OrderStructure_tenantId_routeTemplateId_idx" ON "OrderStructure"("tenantId", "routeTemplateId");

-- AddForeignKey
ALTER TABLE "AgreedPriceStep" ADD CONSTRAINT "AgreedPriceStep_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AgreedPrice" ADD CONSTRAINT "AgreedPrice_tenantId_companyId_fkey" FOREIGN KEY ("tenantId", "companyId") REFERENCES "Company"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AgreedPrice" ADD CONSTRAINT "AgreedPrice_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AgreedPrice" ADD CONSTRAINT "AgreedPrice_tenantId_styleId_fkey" FOREIGN KEY ("tenantId", "styleId") REFERENCES "Style"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AgreedPrice" ADD CONSTRAINT "AgreedPrice_tenantId_materialValueId_fkey" FOREIGN KEY ("tenantId", "materialValueId") REFERENCES "OptionValue"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AgreedPrice" ADD CONSTRAINT "AgreedPrice_tenantId_partyId_year_stepId_fkey" FOREIGN KEY ("tenantId", "partyId", "year", "stepId") REFERENCES "AgreedPriceStep"("tenantId", "partyId", "year", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AgreedPriceAsk" ADD CONSTRAINT "AgreedPriceAsk_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AgreedPriceAsk" ADD CONSTRAINT "AgreedPriceAsk_tenantId_styleId_fkey" FOREIGN KEY ("tenantId", "styleId") REFERENCES "Style"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AgreedPriceAsk" ADD CONSTRAINT "AgreedPriceAsk_tenantId_materialValueId_fkey" FOREIGN KEY ("tenantId", "materialValueId") REFERENCES "OptionValue"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "AgreedPriceAsk" ADD CONSTRAINT "AgreedPriceAsk_tenantId_partyId_year_stepId_fkey" FOREIGN KEY ("tenantId", "partyId", "year", "stepId") REFERENCES "AgreedPriceStep"("tenantId", "partyId", "year", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "HelpCall" ADD CONSTRAINT "HelpCall_tenantId_customerAskedById_fkey" FOREIGN KEY ("tenantId", "customerAskedById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BrandCustomer" ADD CONSTRAINT "BrandCustomer_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BrandCustomerContact" ADD CONSTRAINT "BrandCustomerContact_tenantId_partyId_customerId_fkey" FOREIGN KEY ("tenantId", "partyId", "customerId") REFERENCES "BrandCustomer"("tenantId", "partyId", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BrandCustomerAddress" ADD CONSTRAINT "BrandCustomerAddress_tenantId_partyId_customerId_fkey" FOREIGN KEY ("tenantId", "partyId", "customerId") REFERENCES "BrandCustomer"("tenantId", "partyId", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BrandCustomerLink" ADD CONSTRAINT "BrandCustomerLink_tenantId_partyId_customerId_fkey" FOREIGN KEY ("tenantId", "partyId", "customerId") REFERENCES "BrandCustomer"("tenantId", "partyId", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BrandCustomerOrder" ADD CONSTRAINT "BrandCustomerOrder_tenantId_partyId_customerId_fkey" FOREIGN KEY ("tenantId", "partyId", "customerId") REFERENCES "BrandCustomer"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BrandCustomerPayment" ADD CONSTRAINT "BrandCustomerPayment_tenantId_partyId_customerId_fkey" FOREIGN KEY ("tenantId", "partyId", "customerId") REFERENCES "BrandCustomer"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BrandCustomerPayment" ADD CONSTRAINT "BrandCustomerPayment_tenantId_partyId_customerOrderId_fkey" FOREIGN KEY ("tenantId", "partyId", "customerOrderId") REFERENCES "BrandCustomerOrder"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BrandCustomerChange" ADD CONSTRAINT "BrandCustomerChange_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "BrandBookAgreement" ADD CONSTRAINT "BrandBookAgreement_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderDeliverTo" ADD CONSTRAINT "OrderDeliverTo_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatGroup" ADD CONSTRAINT "ChatGroup_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatGroup" ADD CONSTRAINT "ChatGroup_tenantId_createdById_fkey" FOREIGN KEY ("tenantId", "createdById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatGroup" ADD CONSTRAINT "ChatGroup_tenantId_photoFileId_fkey" FOREIGN KEY ("tenantId", "photoFileId") REFERENCES "StoredFile"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatGroupMember" ADD CONSTRAINT "ChatGroupMember_tenantId_partyId_groupId_fkey" FOREIGN KEY ("tenantId", "partyId", "groupId") REFERENCES "ChatGroup"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatGroupMember" ADD CONSTRAINT "ChatGroupMember_tenantId_userId_fkey" FOREIGN KEY ("tenantId", "userId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatMention" ADD CONSTRAINT "ChatMention_tenantId_threadId_fkey" FOREIGN KEY ("tenantId", "threadId") REFERENCES "Thread"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatMention" ADD CONSTRAINT "ChatMention_tenantId_threadId_messageId_fkey" FOREIGN KEY ("tenantId", "threadId", "messageId") REFERENCES "Message"("tenantId", "threadId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatMention" ADD CONSTRAINT "ChatMention_tenantId_partyId_messageId_fkey" FOREIGN KEY ("tenantId", "partyId", "messageId") REFERENCES "Message"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ChatMention" ADD CONSTRAINT "ChatMention_tenantId_userId_fkey" FOREIGN KEY ("tenantId", "userId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MessageErasure" ADD CONSTRAINT "MessageErasure_tenantId_threadId_fkey" FOREIGN KEY ("tenantId", "threadId") REFERENCES "Thread"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MessageErasure" ADD CONSTRAINT "MessageErasure_tenantId_threadId_messageId_fkey" FOREIGN KEY ("tenantId", "threadId", "messageId") REFERENCES "Message"("tenantId", "threadId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MessageErasure" ADD CONSTRAINT "MessageErasure_tenantId_partyId_messageId_fkey" FOREIGN KEY ("tenantId", "partyId", "messageId") REFERENCES "Message"("tenantId", "partyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MessageErasure" ADD CONSTRAINT "MessageErasure_tenantId_byId_fkey" FOREIGN KEY ("tenantId", "byId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MessageHide" ADD CONSTRAINT "MessageHide_tenantId_threadId_fkey" FOREIGN KEY ("tenantId", "threadId") REFERENCES "Thread"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MessageHide" ADD CONSTRAINT "MessageHide_tenantId_threadId_partyId_fkey" FOREIGN KEY ("tenantId", "threadId", "partyId") REFERENCES "Thread"("tenantId", "id", "partyId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MessageHide" ADD CONSTRAINT "MessageHide_tenantId_threadId_messageId_fkey" FOREIGN KEY ("tenantId", "threadId", "messageId") REFERENCES "Message"("tenantId", "threadId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MessageHide" ADD CONSTRAINT "MessageHide_tenantId_userId_fkey" FOREIGN KEY ("tenantId", "userId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderPortalPerson" ADD CONSTRAINT "OrderPortalPerson_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderPortalPerson" ADD CONSTRAINT "OrderPortalPerson_tenantId_userId_fkey" FOREIGN KEY ("tenantId", "userId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "FloorRoom" ADD CONSTRAINT "FloorRoom_tenantId_companyId_siteId_fkey" FOREIGN KEY ("tenantId", "companyId", "siteId") REFERENCES "Site"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CustomerFileAsk" ADD CONSTRAINT "CustomerFileAsk_tenantId_partyId_fkey" FOREIGN KEY ("tenantId", "partyId") REFERENCES "Party"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CustomerFileAsk" ADD CONSTRAINT "CustomerFileAsk_tenantId_askedById_fkey" FOREIGN KEY ("tenantId", "askedById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CustomerFileAsk" ADD CONSTRAINT "CustomerFileAsk_tenantId_answeredFileId_fkey" FOREIGN KEY ("tenantId", "answeredFileId") REFERENCES "StoredFile"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "PortalOrderRequestLine" ADD CONSTRAINT "PortalOrderRequestLine_tenantId_materialValueId_fkey" FOREIGN KEY ("tenantId", "materialValueId") REFERENCES "OptionValue"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderStructure" ADD CONSTRAINT "OrderStructure_tenantId_routeTemplateId_fkey" FOREIGN KEY ("tenantId", "routeTemplateId") REFERENCES "RouteTemplate"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderStructureStep" ADD CONSTRAINT "OrderStructureStep_tenantId_companyId_structureId_fkey" FOREIGN KEY ("tenantId", "companyId", "structureId") REFERENCES "OrderStructure"("tenantId", "companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderStructureStep" ADD CONSTRAINT "OrderStructureStep_tenantId_departmentId_fkey" FOREIGN KEY ("tenantId", "departmentId") REFERENCES "Department"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StyleArtwork" ADD CONSTRAINT "StyleArtwork_tenantId_styleId_fkey" FOREIGN KEY ("tenantId", "styleId") REFERENCES "Style"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StyleArtwork" ADD CONSTRAINT "StyleArtwork_tenantId_styleId_revisionId_fkey" FOREIGN KEY ("tenantId", "styleId", "revisionId") REFERENCES "StyleRevision"("tenantId", "styleId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "StyleArtwork" ADD CONSTRAINT "StyleArtwork_tenantId_fileId_fkey" FOREIGN KEY ("tenantId", "fileId") REFERENCES "StoredFile"("tenantId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

