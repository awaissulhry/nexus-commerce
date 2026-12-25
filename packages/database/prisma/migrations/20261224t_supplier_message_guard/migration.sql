-- A message to a supplier may name a purchase order (20261224e_buying); the guard of this table did not know that link yet.
-- Now it does: the order must be of the same business, as the supplier must. Only the guard is made again: no table or row changes.
--
-- From workspaceModelSql('SupplierComm') (scripts/workspace-policies.mjs). The lock is short: SupplierComm only.
DROP TRIGGER IF EXISTS nexus_workspace_references ON "SupplierComm";
CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "SupplierComm" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard('[{"model":"Supplier","from":"supplierId","to":"id"},{"model":"PurchaseOrder","from":"purchaseOrderId","to":"id"}]');
