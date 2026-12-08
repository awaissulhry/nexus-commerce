/**
 * How the bulk sheet sends one operation (a fill, a paste, an undo, one cell): the studio's batching
 * (`runBulkOperation`, `useMasterSheet`) hands every request to this `post` (lead ruling PAGE-1, 2026-12-08).
 *
 *   - `startDrafts: false` on every save (SAFE-2): a channel change on a product with no listing there is refused, never
 *     started as a draft listing.
 *   - At most `PRODUCTS_PER_REQUEST` (25) products per request, whole families only (lead ruling 12-08 from SAFE-4's
 *     real-PostgreSQL measurement: a master price or a shared text cascades and locks its product until the request
 *     commits; 200 products held the locks 15–18 s and real sales failed). A family is never cut: bulk-save groups a
 *     family's units. A family of more than 25 products goes alone (the server always takes exactly one family; a bigger
 *     part is refused, 422 CASCADE_PART_TOO_BIG). Units that cascade nothing (cost, brand) share the parts, same limit.
 *   - The 2,000 live-push cap is per OPERATION (SAFE-3), so an operation that is cut is counted first — each part through
 *     `POST /api/products/bulk-save/reach` (nothing kept; one reach of the whole operation would hold the same long
 *     locks), the parts' `sends.queued` summed — and sent only when the sum is not over the cap. An operation of one
 *     part goes as one request, and the save enforces the cap itself.
 *   - A part that fails leaves the parts before it saved: every unit gets its own part's answer, so the writer marks
 *     exactly which rows saved and which did not. A part with no answer at all names none of its units: the writer reads
 *     those rows back (the studio's rule for a lost answer).
 *   - What was sent (`sends`, SAFE-2/3) is summed over the parts that saved, for the footer's send note.
 *
 * Part keys are `<operation>:p<n>`; History groups an operation by the id before the first ':'.
 * Pure apart from the two senders it is given, so the tests run in Node.
 */
import { bulkAnswer, postWithBusyRetry, type BulkAnswer, type BulkSavePost, type BulkSaveUnitWire, type OperationPayload } from '@/design-system/grid/sheet/sheetOperation'

/**
 * Products per bulk-save request on this page, whole families (lead ruling 12-08; SAFE-4's server limit is the same
 * number: keep the two equal).
 */
export const PRODUCTS_PER_REQUEST = 25

/** What the saved units sent to the channels (`sends` of the bulk-save answer, SAFE-2/3). */
export interface CatalogueSends {
  queued: number
  held: number
  refused: number
  /** Live listings the queued rows go to. */
  listings: number
  /** Markets they are on; `null` when not counted (an operation sent in several parts: two parts can share a market). */
  markets: number | null
}

export const NO_SENDS: CatalogueSends = { queued: 0, held: 0, refused: 0, listings: 0, markets: 0 }

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

/** The `sends` of one answer; an answer without them sent nothing that this page can count. */
export function readSends(payload: unknown): CatalogueSends {
  const sends = (payload as { sends?: Record<string, unknown> } | null)?.sends
  if (!sends || typeof sends !== 'object') return NO_SENDS
  return { queued: count(sends.queued), held: count(sends.held), refused: count(sends.refused), listings: count(sends.listings), markets: count(sends.markets) }
}

/**
 * Two parts' sends. Queued, held and refused add up. Listings add up too: a listing belongs to one product and a product
 * to one family, which is never in two parts, so no listing is counted twice. Markets do not: two parts can reach the same
 * market (or two different ones), so their sum and their larger count can both be wrong — the markets stay uncounted
 * (`null`) unless only one part reached any.
 */
export function addSends(a: CatalogueSends, b: CatalogueSends): CatalogueSends {
  const markets = a.markets === 0 ? b.markets : b.markets === 0 ? a.markets : null
  return { queued: a.queued + b.queued, held: a.held + b.held, refused: a.refused + b.refused, listings: a.listings + b.listings, markets }
}

/** The product a unit saves (`changes[0].id`, one product per unit). */
export function unitProductId(unit: BulkSaveUnitWire): string | null {
  const id = (unit as { changes?: Array<{ id?: unknown }> }).changes?.[0]?.id
  return typeof id === 'string' && id ? id : null
}

/**
 * The operation's units in requests of whole families, at most `max` products each, families in the order they first
 * appear. A family counts as ALL its members (`familySize`: the root and every variation on the sheet), never only the
 * products its units name: the server counts a parent's cascading change as the parent plus all its children (SAFE-4),
 * so this count is the server's or more, never less. A unit whose product is not known goes with its own key as its
 * "family" (it is never merged into another).
 */
export function familyParts(
  units: readonly BulkSaveUnitWire[],
  familyOf: (productId: string) => string | null,
  max = PRODUCTS_PER_REQUEST,
  familySize: (family: string) => number = () => 0,
): BulkSaveUnitWire[][] {
  const families = new Map<string, { units: BulkSaveUnitWire[]; products: Set<string> }>()
  for (const unit of units) {
    const product = unitProductId(unit)
    const family = (product && familyOf(product)) ?? product ?? `unit:${unit.key}`
    const entry = families.get(family) ?? { units: [], products: new Set<string>() }
    entry.units.push(unit)
    entry.products.add(product ?? `unit:${unit.key}`)
    families.set(family, entry)
  }
  const parts: BulkSaveUnitWire[][] = []
  let current: BulkSaveUnitWire[] = []
  let products = 0
  for (const [key, family] of families) {
    const size = Math.max(family.products.size, familySize(key))
    if (current.length && products + size > max) {
      parts.push(current)
      current = []
      products = 0
    }
    current.push(...family.units)
    products += size
  }
  if (current.length) parts.push(current)
  return parts
}

/**
 * The save's own sentence for an operation over the cap (`bulk-save.service.ts`, `LIVE_PUSH_CAP`). The reach answer
 * carries the cap but no sentence, so a cut operation whose parts' counts add up over the cap says the same words here.
 */
export function livePushCapWords(cap: number): string {
  const n = cap.toLocaleString('en-GB')
  return `This change sends more than ${n} updates to live listings. One change may send at most ${n}. Nothing was saved. Split it into smaller changes.`
}

/** The reach could not be read, so the cap could not be checked: nothing is sent. */
export const REACH_UNREAD = 'Nexus could not count the listings this change reaches, so nothing was saved. Try again.'

interface ReachPayload { livePushCap?: unknown; sends?: unknown }

/** The live-push cap when a reach answer does not state it (`BULK_SAVE_MAX_LIVE_PUSHES`). */
export const LIVE_PUSH_CAP = 2_000

export interface CatalogueBulkPostOptions {
  /** The product's family root (a parent is its own); `null` when the row is not on the sheet. */
  familyOf: (productId: string) => string | null
  /** How many products a family has on the sheet (its root and every variation). */
  familySize?: (family: string) => number
  /** One bulk-save request (with `startDrafts: false`). */
  save: BulkSavePost
  /** The rehearsal of one part: `POST /api/products/bulk-save/reach`, nothing kept. */
  reach: BulkSavePost
  /** What the saved parts of one request sent; `operation` is the operation's id (before the first ':'). */
  onSent: (operation: string, sends: CatalogueSends) => void
  max?: number
}

/** The id an operation's requests share: History and the footer group by it. */
export const operationOf = (requestId: string) => requestId.split(':', 1)[0]

export function createCatalogueBulkPost(options: CatalogueBulkPostOptions): BulkSavePost {
  const { familyOf, familySize, save, reach, onSent, max = PRODUCTS_PER_REQUEST } = options
  return async (requestId, units): Promise<BulkAnswer> => {
    const parts = familyParts(units, familyOf, max, familySize)
    if (parts.length <= 1) {
      // One request: the save enforces the cap itself; `runBulkOperation` retries a known rollback around it.
      const answer = await save(requestId, units)
      if (answer.ok) onSent(operationOf(requestId), readSends(await answer.json().catch(() => null)))
      return answer
    }
    // Cut: count every part first and add the counts (the cap is per operation; the parts must not get around it).
    let queued = 0
    let cap = LIVE_PUSH_CAP
    for (const [index, part] of parts.entries()) {
      const counted = await reach(`${requestId}:p${index + 1}`, part).catch(() => null)
      const reached = counted?.ok ? (await counted.json().catch(() => null)) as ReachPayload | null : null
      if (!reached) return bulkAnswer(503, { error: REACH_UNREAD, nothingSaved: true })
      queued += readSends(reached).queued
      if (typeof reached.livePushCap === 'number') cap = reached.livePushCap
    }
    if (queued > cap) return bulkAnswer(422, { code: 'LIVE_PUSH_CAP', error: livePushCapWords(cap), livePushCap: cap, nothingSaved: true })
    const answered: NonNullable<NonNullable<OperationPayload>['units']> = []
    let sent = NO_SENDS
    for (const [index, part] of parts.entries()) {
      try {
        const { res, payload } = await postWithBusyRetry(save, `${requestId}:p${index + 1}`, part)
        if (res.ok && Array.isArray(payload?.units)) {
          answered.push(...payload.units)
          sent = addSends(sent, readSends(payload))
        } else {
          // The whole part was refused or failed: each of its units hears the part's own answer (as `runBulkOperation` does).
          for (const unit of part) answered.push({ key: unit.key, status: res.status, body: payload ?? { error: `The save answered ${res.status}.` } })
        }
      } catch {
        // No answer for this part: its units stay unnamed, so the writer reads those rows back to learn whether they saved.
      }
    }
    onSent(operationOf(requestId), sent)
    return bulkAnswer(200, { units: answered, sends: sent, parts: parts.length })
  }
}
