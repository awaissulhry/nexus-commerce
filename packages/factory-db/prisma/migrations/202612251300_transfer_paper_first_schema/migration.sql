-- A transfer between two plants gets its paper (the DDT, with its number) before it leaves: the office makes it, and whoever loads the van
-- says "It left" later. When, and by whom. Null: the paper and the leaving were one press, as until now.
SET lock_timeout = '5s';
ALTER TABLE "TransferOrder" ADD COLUMN "preparedAt" TIMESTAMPTZ(3), ADD COLUMN "preparedById" UUID;
