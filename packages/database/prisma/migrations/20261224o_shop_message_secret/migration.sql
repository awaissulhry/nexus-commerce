-- Messages from outside find their business (24 December 2026) — additive only: one new nullable column on a business-owned table.
-- No row is written or changed, nothing is sent. The table keeps its grants and policies.
--   ChannelConnection.webhookSecretEnc   the secret a shop signs its messages with when a person made them by hand in the shop,
--                                        encrypted like the other keys (lib/crypto.ts encryptSecret). Empty: the app of Nexus signs.

-- AlterTable
ALTER TABLE "ChannelConnection" ADD COLUMN     "webhookSecretEnc" TEXT;
