/**
 * The kinds of record a customer, a supplier or a subcontractor can open in the portal: those with a partner view (apps/factory-api
 * platform/search/partner/views; its test keeps this list equal). We may write to them on any record of theirs; what has no view has no page
 * there, and its news leads to their own conversation with us, where they can answer.
 */
export const PORTAL_RECORD_TYPES = Object.freeze([
  'ChatGroup',
  'Complaint',
  'Ddt',
  'Inquiry',
  'Invoice',
  'Party',
  'PortalOrderRequest',
  'Project',
  'PurchaseOrder',
  'Quote',
  'RepairOrder',
  'ReturnAuthorisation',
  'SalesOrder',
  'SampleRound',
  'Shipment',
  'Style',
  'SubcontractOrder',
  'SupplierClaim',
] as const)

export const opensInPortal = (recordType: string): boolean => (PORTAL_RECORD_TYPES as readonly string[]).includes(recordType)
