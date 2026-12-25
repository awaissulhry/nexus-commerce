/** What the server gives to a page behind a link (contract: `GET /api/po/ack/:token`, `GET /api/po/approve/:token`). */
export interface PublicCell { sku: string; label: string; theirNumber: string | null; quantity: number; note: string | null; /** null: not known. */ eachCents?: number | null; /** It costs 0 on purpose. */ free?: boolean }
export interface PublicGroup { key: string; name: string; colour: string | null; sku: string; photoUrl: string | null; pieces: number; eachCents: number | null; sumCents: number | null; /** All of it is free of charge. */ free?: boolean; cells: PublicCell[] }
export type SupplierPageState = 'ask' | 'changed' | 'confirmed' | 'new_date' | 'declined' | 'cancelled' | 'received' | 'expired' | 'replaced'
export interface PublicCompany { name: string | null; logoUrl: string | null; email?: string | null; phone?: string | null }

export interface PublicOrderBody {
  state: SupplierPageState
  language: 'en' | 'it' | 'zh'
  company: PublicCompany
  poNumber: string
  supplier: { name: string } | null
  canAnswer: boolean
  canAskNewLink: boolean
  linkAsked: boolean
  theirNumber: string | null
  currencyCode: string
  /** null: a price is not known. */
  totalCents: number | null
  pieces?: number
  expectedDeliveryDate: string | null
  supplierConfirmedDeliveryDate: string | null
  deliverTo?: { city: string | null; country: string | null; lines: string[] } | null
  payment?: string | null
  notes: string | null
  /** Not there when the link has ended: then nothing of the order is shown. */
  groups?: PublicGroup[]
  pdfHref?: string
}

export interface ApproverOrderBody {
  state: 'ask' | 'approved' | 'declined' | 'closed' | 'expired'
  company: PublicCompany
  poNumber: string
  currencyCode: string
  totalCents: number | null
  pieces: number
  expectedDeliveryDate: string | null
  notes: string | null
  goesOutAfter: boolean
  supplier: { name: string; email: string | null } | null
  deliverTo: { city: string | null; lines: string[] } | null
  groups: PublicGroup[]
}
