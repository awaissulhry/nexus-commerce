/**
 * FBA v3 FB-19 — the claim of an FBA shipment on the wire (boards design/fba-v3/F57 Receiving, F59 states, Inbound I20):
 * what GET …/shipments/:id/reconcile and the claim routes (apps/api routes/fba-claims.routes.ts) answer, one set of types
 * for the API (services/fba-inbound/claims.service.ts) and the web. Types, statuses and words only: no I/O, no clock.
 */

export const FBA_CLAIM_STATUSES = ['DRAFT', 'READY', 'FILED', 'RESOLVED', 'REJECTED'] as const
export type FbaClaimStatus = (typeof FBA_CLAIM_STATUSES)[number]
export const FBA_CLAIM_REASONS = ['MISSING_UNITS', 'DAMAGED', 'WRONG_ITEM', 'OTHER'] as const
export type FbaClaimReason = (typeof FBA_CLAIM_REASONS)[number]
export const FBA_CLAIM_STATUS_WORDS: Record<FbaClaimStatus, string> = {
  DRAFT: 'Draft', READY: 'Ready to file', FILED: 'Filed in Seller Central', RESOLVED: 'Resolved', REJECTED: 'Rejected by Amazon',
}
/** F57: "Amazon may still find them (up to 25 days after check-in)". Words only: Nexus waits for Amazon's CLOSED. */
export const FBA_RECEIVING_OPEN_WORDS = 'not yet · Amazon may still find them (up to 25 days after check-in)'
/** Amazon's claim window is not read from Amazon: a person types it from Seller Central, else these words. */
export const FBA_CLAIM_DEADLINE_UNKNOWN = 'Amazon\'s claim window is not known to Nexus: check it in Seller Central and type it here'

/** The `code` of a refused claim call ({ ok: false, code, error }). */
export type FbaClaimErrorCode = 'NOT_FOUND' | 'REFUSED' | 'FORBIDDEN' | 'WRONG_STATE' | 'CONFLICT' | 'NO_GAP' | 'NOT_SHIPPED'

/* ── shapes ───────────────────────────────────────────────────────────────────────────────────── */

/** One box of the plan that held a SKU (from the packing station). */
export interface FbaClaimBox { boxNumber: number; units: number; weightKg: number | null; weightVerified: boolean; state: string }
/** One SKU of the shipment: sent / received / difference (received − sent). */
export interface FbaReconcileLine {
  productId: string
  sku: string
  msku: string | null
  fnsku: string | null
  sent: number
  received: number
  diff: number
  /** Amazon's QuantityShipped for the line; null until the poll read it. */
  amazonShipped: number | null
  boxes: FbaClaimBox[]
}
/** One short SKU on the claim (FbaInboundClaim.lines). */
export interface FbaClaimLine {
  productId: string
  sku: string
  msku: string | null
  fnsku: string | null
  sent: number
  received: number
  missing: number
  /** The product's cost per unit in cents (weighted average, else cost price); null = none known. */
  unitValueCents: number | null
  boxes: FbaClaimBox[]
}
export type FbaClaimEvidenceKey = 'RECEIVING_CLOSED' | 'CARRIER_PROOF' | 'BOX_CONTENT' | 'BOX_WEIGHT' | 'BOX_PHOTOS'
export interface FbaClaimEvidence {
  key: FbaClaimEvidenceKey
  ok: boolean
  /** READY waits for it (BOX_WEIGHT / BOX_PHOTOS: either one is enough). */
  required: boolean
  words: string
}
export interface FbaClaimSummary { id: string; status: FbaClaimStatus; unitsMissing: number; caseId: string | null; version: number }

export interface FbaShipmentReconcile {
  shipment: {
    id: string
    shipmentConfirmationId: string
    destinationFc: string
    status: string
    amazonStatus: string | null
    planId: string | null
    planName: string | null
    /** The first unit Amazon counted (ISO); null = none yet. */
    checkedInAt: string | null
    receivedSyncedAt: string | null
  }
  /** Nothing left yet (not marked shipped, not seen shipped at Amazon): no numbers. */
  left: boolean
  /** Amazon closed receiving: the numbers are final. */
  receivingClosed: boolean
  receivingWords: string
  sent: number
  received: number
  missing: number
  extra: number
  lines: FbaReconcileLine[]
  /** "Every unit arrived" (F57 No gap) once receiving closed with nothing missing. */
  noGap: boolean
  claim: FbaClaimSummary | null
}

export interface FbaClaimProof {
  id: string
  kind: string
  boxRef: string | null
  productId: string | null
  url: string | null
  filename: string | null
  weightGrams: number | null
  takenAt: string | null
  createdAt: string
  uploadedBy: string
  /** This claim holds it (another claim may have held it first: it is still named and still cannot be deleted). */
  heldHere: boolean
}

export interface FbaClaimView {
  id: string
  planId: string
  shipmentId: string
  shipmentConfirmationId: string
  destinationFc: string | null
  status: FbaClaimStatus
  statusWords: string
  reason: FbaClaimReason
  lines: FbaClaimLine[]
  unitsMissing: number
  expectedCents: number | null
  currency: string
  valueBasis: 'COST' | 'TYPED' | null
  evidence: FbaClaimEvidence[]
  /** Required evidence still missing, in words; empty = READY may be reached. */
  missingEvidence: string[]
  proof: FbaClaimProof[]
  /** The text for Amazon: a person's edit, else Nexus's own. */
  text: string
  textEdited: boolean
  note: string | null
  deadlineAt: string | null
  deadlineWords: string | null
  caseId: string | null
  filedBy: string | null
  filedAt: string | null
  resolvedBy: string | null
  resolvedAt: string | null
  reimbursedCents: number | null
  resolution: string | null
  createdBy: string
  updatedBy: string | null
  version: number
  createdAt: string
  updatedAt: string
  /** What a person may press now. */
  actions: { refresh: boolean; change: boolean; file: boolean; resolve: boolean; reject: boolean }
}

/** POST …/shipments/:id/claim: `created` false = an open draft was refreshed. */
export interface FbaClaimAnswer { claim: FbaClaimView; created: boolean }
/** POST …/claims/:id/file: what was still missing when it was filed. */
export interface FbaClaimFileAnswer { claim: FbaClaimView; warnings: string[] }
