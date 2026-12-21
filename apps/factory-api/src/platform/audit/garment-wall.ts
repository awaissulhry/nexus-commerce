import type { Prisma } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { seesEveryCustomer } from '../../modules/quality/wall'
import { hiddenLinksOf, linkHidden, type HiddenLinks, type LinkRow, type Reader } from '../../modules/sales/service/store'

/**
 * FR-1e (fix round 2026-12-21, review S3; the Owner's rule: the facts of a garment go only to a person who reaches the customer it
 * was made for and shipped to). The audit rows of a case, a safety report, its accident log, a complaint, a repair and (FR-1h) a
 * return line keep in their values the links to our garment that were stored on the record (`garmentSerial`, `garmentBatch`, the
 * batch filled from them; the accident log's serial and batch are our garment's) and, on a case, the delivery day and the legal
 * guarantee counted from it.
 * An every-customer desk or an outside door (kept for a recall) may have stored another customer's garment on a record a person
 * limited to other customers reads. Every read of the audit values (a record's history, GET /audit, the audit search, one entry
 * and its siblings, the export, a record's timeline) leaves out, for such a person, each such value of a garment or batch they do
 * not reach (as the record itself shows them: modules/sales/service/store.ts wallLinks), and a case's two days while the case links
 * one (store.ts daysFor). The key is left out (not set to null): a change line of it is not shown. People who reach every
 * customer (audit.read for all) read no extra row.
 */

/** The values of each record type that may hold our garment's serial, its batch, or (a case) a day its link filled. */
const GARMENT_KEYS: Readonly<Record<string, { readonly serials: readonly string[]; readonly batches: readonly string[]; readonly days: readonly string[] }>> = Object.freeze({
  ServiceCase: { serials: ['garmentSerial'], batches: ['garmentBatch', 'batchNumber'], days: ['deliveredOn', 'legalGuaranteeEndsOn'] },
  ProductSafetyReport: { serials: ['garmentSerial'], batches: ['garmentBatch', 'batchNumber'], days: [] },
  AccidentLogEntry: { serials: ['serial'], batches: ['batchNumber'], days: [] },
  Complaint: { serials: [], batches: ['batchNumber'], days: [] },
  RepairOrder: { serials: ['garmentSerial'], batches: [], days: [] },
  // FR-1h: a return line's garment and lot of ours, and the lot typed or filled from what shipped (returns, returns-depth).
  ReturnLine: { serials: ['garmentSerial'], batches: ['garmentBatch', 'batchNumber'], days: [] },
})

const AUDIT_READ = 'audit.read' as const

export interface AuditValues {
  readonly recordType: string
  readonly recordId: string
  readonly before: Prisma.JsonValue | null
  readonly after: Prisma.JsonValue | null
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const textAt = (values: unknown, key: string): string | null => (isPlainObject(values) && typeof values[key] === 'string' && values[key] !== '' ? (values[key] as string) : null)

/** The garment links an audit row's values name (before and after). */
function linksIn(row: AuditValues): LinkRow[] {
  const keys = GARMENT_KEYS[row.recordType]
  if (!keys) return []
  const out: LinkRow[] = []
  for (const values of [row.before, row.after]) {
    for (const key of keys.serials) out.push({ garmentSerial: textAt(values, key) })
    for (const key of keys.batches) out.push({ garmentBatch: textAt(values, key) })
  }
  return out
}

/** One side of a row (before or after) with the values the person may not see left out. */
function walled(values: Prisma.JsonValue | null, keys: (typeof GARMENT_KEYS)[string], hidden: HiddenLinks, daysHidden: boolean): Prisma.JsonValue | null {
  if (!isPlainObject(values)) return values
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (keys.serials.includes(key) && typeof value === 'string' && hidden.serials.has(value)) continue
    if (keys.batches.includes(key) && typeof value === 'string' && hidden.batches.has(value)) continue
    if (daysHidden && keys.days.includes(key)) continue
    out[key] = value
  }
  return out as Prisma.JsonValue
}

/**
 * The audit rows with the garment values the reader may not see left out (the rows of other record types as they are). A case's days
 * are left out when the case links (now, or in any row read) a serial or batch the reader does not reach.
 */
export async function wallGarmentValues<R extends AuditValues>(db: Reader, actor: Actor, rows: readonly R[]): Promise<R[]> {
  const about = rows.filter((row) => GARMENT_KEYS[row.recordType])
  if (about.length === 0 || seesEveryCustomer(actor, AUDIT_READ)) return [...rows]
  // The cases' links as they are now (a page may not hold the row that linked them).
  const caseIds = [...new Set(about.filter((row) => row.recordType === 'ServiceCase').map((row) => row.recordId))]
  const cases = caseIds.length > 0 ? await db.serviceCase.findMany({ where: { id: { in: caseIds } }, select: { id: true, garmentSerial: true, garmentBatch: true, deliveredOn: true } }) : []
  const hidden = await hiddenLinksOf(db, { actor, permission: AUDIT_READ }, [...about.flatMap(linksIn), ...cases])
  // FR-1h (review N-R2): a garment the reader sees only as their customer's from a work order of no customer may still wall the days.
  if (hidden.serials.size === 0 && hidden.batches.size === 0 && (hidden.stockDays?.size ?? 0) === 0) return [...rows]
  const casesWalled = new Set(cases.filter((row) => linkHidden(row, hidden)).map((row) => row.id))
  // A row that linked (or unlinked) a hidden garment or batch: the days of that time may be its customer's (as daysFor reads the case);
  // FR-1h (N-R2): or that linked such a garment with a delivery day that is not its own shipment's.
  for (const row of about) {
    if (row.recordType !== 'ServiceCase') continue
    if ([row.before, row.after].some((values) => linkHidden({ garmentSerial: textAt(values, 'garmentSerial'), garmentBatch: textAt(values, 'garmentBatch'), deliveredOn: textAt(values, 'deliveredOn') }, hidden))) casesWalled.add(row.recordId)
  }
  return rows.map((row) => {
    const keys = GARMENT_KEYS[row.recordType]
    if (!keys) return row
    const daysHidden = row.recordType === 'ServiceCase' && casesWalled.has(row.recordId)
    return { ...row, before: walled(row.before, keys, hidden, daysHidden), after: walled(row.after, keys, hidden, daysHidden) }
  })
}
