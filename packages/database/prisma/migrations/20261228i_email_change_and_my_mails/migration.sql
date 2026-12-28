-- Two things of one person (28 December 2026). One new table and one empty column; the running release reads and writes neither.
--   "EmailChangeToken": a person changes the e-mail they sign in with. The token of the link that goes to the new address, hashed as the
--     password and invitation tokens are. A row belongs to a person, not to a business, like "PasswordResetToken".
--   "NotificationPreference"."mailedAt": until when this person was told by mail. Empty = never. Nobody gets a mail by this step.

-- CreateTable
CREATE TABLE "EmailChangeToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "oldEmail" TEXT NOT NULL,
    "newEmail" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailChangeToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmailChangeToken_tokenHash_key" ON "EmailChangeToken"("tokenHash");

-- CreateIndex
CREATE INDEX "EmailChangeToken_userId_createdAt_idx" ON "EmailChangeToken"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "EmailChangeToken" ADD CONSTRAINT "EmailChangeToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "UserProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A table of people, not of one business: the application role only needs the ordinary grant.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "EmailChangeToken" TO nexus_workspace_runtime;

-- AlterTable
ALTER TABLE "NotificationPreference" ADD COLUMN "mailedAt" TIMESTAMP(3);
