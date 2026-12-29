/**
 * Publish on a day — what the person saw, and what is different at the hour. PURE.
 *
 * `seenReview` keeps a small copy of a content review: one mark (a hash) for each side of each line, for each row, for each problem.
 * `differences` lays the review made at the hour beside it. ANY difference is a reason not to send, also on a line that is not
 * ticked: the person said yes to what they saw. Three things are left out, on purpose:
 *   - a stock number: it moves with every sale, Publish never decides it, and a new listing starts with the number of that hour;
 *   - what the channel holds in a field that Publish can not send there: its end date moves by itself, and nothing of it goes;
 *   - what is only about the reading (when it was read, when the review ends).
 * The publish door itself checks everything once more when it sends (`claimPublication`).
 */
import { createHash } from 'node:crypto'
import { blockedChanges, type StudioPublishIssue, type StudioPublishReview, type StudioPublishValue } from '@nexus/shared/studio-publication'
import { publicationValueWords } from '../pim/studio-publication-changes.js'
import type { Difference, SeenAction, SeenLine, SeenReview } from './types.js'

/** The stock number of a new listing, by its name at each channel (Amazon, Etsy, Shopify: quantity; eBay: Quantity). Never "Maximum per buyer". */
const STOCK_KEY = /^(quantity|inventoryquantity|totalstock)$/i
/** A mark of a value: the same for the same value, whatever the order of its keys. */
export function markOf(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value ?? null, (_key, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).filter(key => !STOCK_KEY.test(key)).sort().map(key => [key, (entry as Record<string, unknown>)[key]])) : entry)).digest('hex').slice(0, 20)
}
const sideOf = (value: StudioPublishValue): string | null => value.state === 'unknown' ? null : value.state === 'absent' ? 'absent' : markOf(value.value)
const wordsOf = (value: StudioPublishValue, field: string): string | null => value.state === 'absent' ? 'no value' : publicationValueWords(value, field)

type Row = StudioPublishReview['rows'][number]
const rowMark = (row: Row) => markOf([row.sku, row.existing, row.mode ?? 'partial', row.blocked ?? null, row.startsAs ?? null, row.sendsSku ?? null,
  row.skuMove ? [row.skuMove.from, row.skuMove.to, row.skuMove.kind] : null, row.relist ? [row.relist.asin, row.relist.oldReference] : null])
const issueMark = (issue: StudioPublishIssue) => markOf([issue.severity, issue.productId ?? null, issue.field ?? null, issue.message])

/**
 * A mark of the prices that a review would send without showing them in a line: eBay's Full update (one request with the price of
 * every variation) and a variation that is new on an Etsy listing. `changePlan`: as the review is stored. Null: no such price.
 */
export function priceMark(changePlan: unknown): string | null {
  const publication = (changePlan as { publication?: any } | null | undefined)?.publication
  const prices: string[] = []
  let sku = ''
  if (typeof publication?.full?.xml === 'string') for (const [, tag, value] of publication.full.xml.matchAll(/<(SKU|StartPrice)\b[^>]*>([^<]*)</g)) {
    if (tag === 'SKU') sku = value
    else prices.push(`${sku} ${value}`)
  }
  if (publication?.kind === 'etsy' && publication.listingId && publication.live) for (const product of publication.inventory?.products ?? []) {
    if (!publication.live.offerings?.[product.sku]) prices.push(`${product.sku} ${(product.offerings ?? []).map((offer: { price?: unknown }) => offer.price).join(' ')}`)
  }
  return prices.length ? markOf(prices.sort()) : null
}

/** The small copy of one content review. `whole`: Shopify's product mark (`shopifyMark`); where the review has lines, `priceMark`. */
export function seenReview(review: StudioPublishReview, whole: string | null = null): SeenReview {
  return {
    action: review.action, visibility: review.visibility ?? null, excluded: review.excluded, whole,
    rows: Object.fromEntries(review.rows.map(row => [row.productId, [row.sku, rowMark(row)] as [string, string]])),
    lines: (review.changes ?? []).map((change): SeenLine => {
      const quiet = change.status === 'SAME'
      return { id: change.id, sku: change.sku, label: change.label, status: change.status, selectable: change.selectable, ours: sideOf(change.current), theirs: sideOf(change.channel),
        // The words are only for the sentence of a difference: a line that is the same on both sides needs one of them.
        oursWords: wordsOf(change.current, change.field), theirsWords: quiet ? null : wordsOf(change.channel, change.field) }
    }),
    issues: [...new Set(review.issues.map(issueMark))].sort(),
    removals: (review.removals ?? []).map(removal => markOf([removal.productId, removal.field, removal.value])).sort(),
  }
}

/** The review's words for a photo line that the channel shows only as its own copy (studio-publication-changes.ts, `channelCopy`). */
const OWN_COPY = /shows its own copy/
const fromTo = (was: string | null, now: string | null) => was !== null && now !== null && was !== now ? ` (it was ${was}, it is ${now} now)` : ''

/**
 * What is not as the person saw it, on one place. `ticks`: what goes there (an empty list: the whole product). The review must be the
 * one made at the hour. Nothing found: this place may go.
 */
export function differences(label: string, seen: SeenReview, ticks: readonly string[], review: StudioPublishReview, whole: string | null = null): Difference[] {
  const found: Difference[] = []
  const say = (kind: Difference['kind'], text: string) => found.push({ kind, text: `${label}: ${text}` })
  const known = new Set(seen.issues), errors = review.issues.filter(issue => issue.severity === 'error')
  if (review.mode !== 'live' && !errors.length) say('red', 'sending to this channel is switched off on this server.')
  const named = (issue: StudioPublishIssue) => issue.sku && !issue.message.startsWith(issue.sku) ? `${issue.sku}: ${issue.message}` : issue.message
  const spoken = new Set<StudioPublishIssue>()
  // A check that says no for something that goes. A whole product, or a review that cannot be sent at all: every problem counts.
  const blocked = blockedChanges(review), ticked = new Set(ticks)
  const stops = !review.id || !review.changes ? errors : [...blocked].filter(([id]) => ticked.has(id)).map(([, issue]) => issue)
  for (const issue of new Set(stops)) { say('red', named(issue)); spoken.add(issue) }
  if (!review.id && !errors.length) say('red', 'this cannot be sent now.')
  for (const issue of review.issues) if (!spoken.has(issue) && !known.has(issueMark(issue))) say('changed', `this is new: ${named(issue)}`)

  if (review.action !== seen.action) say('changed', seen.action === 'create' ? 'the listing exists there now. It was new when this was planned.' : 'the listing is not there any more.')
  if ((review.visibility ?? null) !== seen.visibility) say('changed', `the new product would start as ${String(review.visibility ?? 'nothing').toLowerCase()} now.`)
  // No price mark at the hour: the channel could not be read, or no such price goes any more. The lines and the checks say that.
  if (whole !== seen.whole && !(review.changes && whole === null)) say('changed', review.changes ? 'a price that goes with it was changed since.' : 'the product was changed since.')
  const rows = new Map(review.rows.map(row => [row.productId, row]))
  for (const [productId, [sku, mark]] of Object.entries(seen.rows)) {
    const row = rows.get(productId)
    if (!row) say('changed', `${sku} is not in this listing any more.`)
    else if (rowMark(row) !== mark) say('changed', row.blocked ? `${row.sku}: ${row.blocked}` : `${row.sku} would go another way than it was planned.`)
  }
  for (const row of review.rows) if (!seen.rows[row.productId]) say('changed', `${row.sku} is new in this listing.`)
  if (review.excluded !== seen.excluded) say('changed', 'other variations are left out now.')

  const lines = new Map((review.changes ?? []).map(change => [change.id, change]))
  for (const line of seen.lines) {
    const change = lines.get(line.id), name = `${line.label} of ${line.sku}`
    if (!change) { say('changed', `${name} is not in the check any more.`); continue }
    const ours = sideOf(change.current), theirs = sideOf(change.channel)
    if (ours !== line.ours) { say('changed', `${name} was changed in Nexus${fromTo(line.oursWords, wordsOf(change.current, change.field))}.`); continue }
    // A channel that shows only its own copy of the photos (`channelCopy`): its address says nothing, Nexus's side alone counts.
    const copy = line.status === 'CANNOT_COMPARE' || OWN_COPY.test(change.reason)
    if (line.theirs !== null && theirs === null) { say('unread', `${name} could not be compared with the channel. ${change.reason}`); continue }
    // A line that Publish can send neither then nor now (eBay's end date of the listing, its policies): what the channel holds there
    // moves by itself and nothing of it goes. Once it can be sent, or no longer matches, the last look below says so.
    const idle = !line.selectable && !change.selectable && line.status === change.status && !ticked.has(line.id)
    if (!copy && !idle && theirs !== line.theirs) {
      say('changed', `${name} is not the same on the channel as it was${line.theirsWords === null ? '' : fromTo(line.theirsWords, wordsOf(change.channel, change.field))}.`)
      continue
    }
    if (change.status !== line.status || change.selectable !== line.selectable) say('changed', `${name}: ${change.reason}`)
  }
  const before = new Set(seen.lines.map(line => line.id))
  for (const change of review.changes ?? []) if (!before.has(change.id)) say('changed', `${change.label} of ${change.sku} is new in the check.`)
  const removals = new Set(seen.removals)
  for (const removal of review.removals ?? []) if (!removals.has(markOf([removal.productId, removal.field, removal.value]))) say('changed', `${removal.label} of ${removal.sku} would be removed there. That was not planned.`)
  return found
}

/** The same for the ticked status changes: the same listings, the same reach, no new warning. */
export function actionDifferences(seen: readonly SeenAction[], now: readonly SeenAction[]): Difference[] {
  const found: Difference[] = [], here = new Map(now.map(action => [action.key, action]))
  for (const was of seen) {
    const is = here.get(was.key)
    const say = (text: string) => found.push({ kind: 'changed', text: `${was.label}: ${text}` })
    if (!is || !is.sends.length) { say('the status change would do nothing now.'); continue }
    if (is.reach !== was.reach || is.sends.join('\n') !== was.sends.join('\n')) say(`the status change would reach other listings than it was planned (${was.sends.length} then, ${is.sends.length} now).`)
    for (const warning of is.warnings) if (!was.warnings.includes(warning)) say(`this is new: ${warning}`)
  }
  return found
}
