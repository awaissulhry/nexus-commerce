-- Edit ship-to address (additive): the Nexus-only ship-to an operator types before the label is bought. Nullable;
-- no channel sync writes it, and old code ignores it.
ALTER TABLE "Order" ADD COLUMN "shippingAddressOverride" JSONB;
