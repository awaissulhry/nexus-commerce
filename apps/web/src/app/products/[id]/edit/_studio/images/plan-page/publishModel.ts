import { blockedChanges, isPhotoChangeId, leftOutReason, type StudioPublishChange, type StudioPublishResult, type StudioPublishReview } from '@nexus/shared/studio-publication'

import type { MediaDestinationRow } from './model'

/**
 * Images rebuild P4c — "Review & publish photos" (PLAN.md §5.6), pure: what each destination would receive, and what it
 * answered. Only photos are sent: eBay through the studio publication review with its photo fields selected (the gallery,
 * the colour sets), Amazon through its image run (image attributes only). Titles, prices and stock are never selected.
 */

export interface EbaySend { channel: 'EBAY'; reviewId: string; selectedIds: string[] }
export interface AmazonSend { channel: 'AMAZON'; path: string; runId: string; revision: string }

export type PhotoCheck =
  | { kind: 'checking' }
  /** This window cannot send here (Shopify sends whole products; Etsy is a later step; a paused account). */
  | { kind: 'unsupported'; reason: string }
  /** Something must be fixed first — the channel's or Nexus's own sentence. */
  | { kind: 'blocked'; reason: string }
  /** The channel already shows these photos. */
  | { kind: 'same'; summary: string }
  | { kind: 'ready'; summary: string; send: EbaySend | AmazonSend; note?: string }

/** Why this window does not send to a destination, or null when it can. */
export function unsupportedReason(d: Pick<MediaDestinationRow, 'channel' | 'targetable' | 'refusal' | 'accountActive' | 'shopifyProducts'>): string | null {
  if (!d.targetable) return d.refusal ?? 'This destination cannot receive photos.'
  if (!d.accountActive) return 'This account is paused. Reconnect it before publishing.'
  if (d.channel === 'SHOPIFY' && d.shopifyProducts?.length) return 'Each colour is its own Shopify product: its photos go with the next Shopify product-sheet sync (Review, then Synchronize).'
  if (d.channel === 'SHOPIFY') return 'Shopify sends the whole product: its photos go with the next Shopify publish.'
  if (d.channel === 'ETSY') return 'Publishing to Etsy comes in a later step.'
  return null
}

const FIELD_LABEL: Record<string, string> = { pictures: 'Gallery', Pictures: 'Colour sets', variationPictures: 'Colour sets' }
const fieldOf = (change: StudioPublishChange) => FIELD_LABEL[change.field] ?? change.label

/** An eBay listing's photo rows from its change review: the gallery and the colour sets, each same / replaced / refused. */
export function ebayCheck(review: StudioPublishReview): PhotoCheck {
  // Only an error that names no field blocks a photos-only send (P4c), so it is the reason to show first.
  const errors = review.issues.filter(i => i.severity === 'error')
  if (!review.id) return { kind: 'blocked', reason: (errors.find(i => !i.field) ?? errors[0])?.message ?? 'The eBay review could not be completed. Refresh it.' }
  const photos = (review.changes ?? []).filter(c => isPhotoChangeId(c.id))
  if (!photos.length) return { kind: 'blocked', reason: 'This eBay listing has no photos to compare. Refresh the review.' }
  const differ = photos.filter(c => c.status !== 'SAME')
  if (!differ.length) return { kind: 'same', summary: 'eBay already shows these photos.' }
  // Option A (Owner 2026-10-19) — a photo change a problem leaves out is not sent; it says which problem.
  const left = blockedChanges(review)
  const why = (c: StudioPublishChange) => left.has(c.id) ? leftOutReason(left.get(c.id)!) : c.reason
  const send = differ.filter(c => c.selectable && !left.has(c.id))
  if (!send.length) return { kind: 'blocked', reason: differ.map(why).filter(Boolean).join(' ') || 'The photo change cannot be sent.' }
  const summary = photos.map(c => `${fieldOf(c)}: ${c.status === 'SAME' ? 'same on eBay' : c.selectable && !left.has(c.id) ? 'will be replaced' : `not sent — ${why(c)}`}`).join(' · ')
  return { kind: 'ready', summary, send: { channel: 'EBAY', reviewId: review.id, selectedIds: send.map(c => c.id) },
    ...(review.photosOnly ? { note: 'Other fields of this listing have problems; only photos are sent.' } : {}) }
}

export interface AmazonRunLike {
  id: string; status: string; revision: string
  items: Array<{ sku: string; changes: Array<{ slot: string }>; issues: string[] }>
  receipts: Array<{ listingId: string; status: string; message?: string }>
}

/** An Amazon image run once reviewed: how many SKUs and photo slots change, or why it cannot be sent. */
export function amazonCheck(run: AmazonRunLike, path: string): PhotoCheck {
  if (run.status === 'REVIEW_QUEUED' || run.status === 'REVIEWING') return { kind: 'checking' }
  const problems = run.items.flatMap(i => i.issues.map(issue => `${i.sku}: ${issue}`))
  if (run.status === 'REVIEW_FAILED' || problems.length) return { kind: 'blocked', reason: problems.slice(0, 3).join(' ') + (problems.length > 3 ? ` (+${problems.length - 3} more)` : '') || 'Amazon could not check these photos.' }
  if (run.status !== 'REVIEW') return { kind: 'blocked', reason: 'Amazon still works on photos sent earlier for this product. Wait a few minutes, then check again.' }
  const changed = run.items.filter(i => i.changes.length)
  if (!changed.length) return { kind: 'same', summary: 'Amazon already shows these photos.' }
  const slots = changed.reduce((n, i) => n + i.changes.length, 0)
  return { kind: 'ready', summary: `${changed.length} SKU${changed.length === 1 ? '' : 's'} · ${slots} photo slot${slots === 1 ? '' : 's'} change`,
    send: { channel: 'AMAZON', path, runId: run.id, revision: run.revision } }
}

export type PhotoOutcome = { tone: 'success' | 'info' | 'danger'; text: string; final: boolean }

export function ebayOutcome(result: StudioPublishResult): PhotoOutcome {
  if (result.status === 'VERIFIED' || result.status === 'ACCEPTED') return { tone: 'success', text: 'Sent — eBay accepted it.', final: true }
  if (['UNVERIFIED', 'PUBLISHING', 'SUBMITTED'].includes(result.status)) return { tone: 'info', text: 'Sent — eBay\'s answer is still being checked.', final: false }
  const failed = result.results.filter(r => r.status === 'FAILED').map(r => r.message).filter(Boolean)
  return { tone: 'danger', text: failed[0] ?? result.message ?? 'eBay refused the photos.', final: true }
}

export function amazonOutcome(run: AmazonRunLike): PhotoOutcome {
  const count = (status: string) => run.receipts.filter(r => r.status === status).length
  if (run.status === 'COMPLETE') {
    const rejected = run.receipts.filter(r => r.status === 'REJECTED')
    return rejected.length ? { tone: 'danger', text: `${rejected.length} SKU${rejected.length === 1 ? '' : 's'} refused: ${rejected[0].message ?? 'Amazon gave no reason.'}`, final: true }
      : { tone: 'success', text: `Sent — Amazon accepted ${count('ACCEPTED')} SKU${count('ACCEPTED') === 1 ? '' : 's'}${count('UNCHANGED') ? ` (${count('UNCHANGED')} unchanged)` : ''}.`, final: true }
  }
  if (run.status === 'UNKNOWN') return { tone: 'danger', text: 'Amazon gave no clear answer. Wait a few minutes, then check again before you send: the check reads what Amazon shows now.', final: true }
  return { tone: 'info', text: `Sending to Amazon… ${count('ACCEPTED')} of ${run.receipts.length} accepted so far.`, final: false }
}

/**
 * What an Amazon line sends (2026-09-29, the Owner's option 3): the All Amazon markets photos — Amazon keeps one photo
 * set per ASIN for every market. A market with photos of its own is named: those go only by its Seller Central ZIP.
 */
export function amazonSendNote(markets: readonly string[], ownMarkets: readonly string[]): string {
  const all = `Sends the All Amazon markets photos. Amazon keeps one photo set per ASIN for ${markets.join(', ') || 'every market'}.`
  if (!ownMarkets.length) return all
  const names = ownMarkets.map(m => `Amazon ${m}`).join(', ')
  return `${all} ${names} ${ownMarkets.length === 1 ? 'has' : 'have'} own photos. They are not sent here: they reach Amazon only through `
    + `${ownMarkets.length === 1 ? 'its' : 'each market’s'} ZIP (Seller Central → Image Manager → Country-Specific Upload).`
}

/** Which destinations the window checks: the ones the page shows (one destination, or every listing of one eBay
 *  account and market — aliases, 2026-09-29), else every destination. */
export function destinationsToCheck<T extends { key: string }>(destinations: readonly T[], only: string | readonly string[] | null): T[] {
  if (!only || (Array.isArray(only) && !only.length)) return [...destinations]
  const keys = new Set<string>(typeof only === 'string' ? [only] : only)
  return destinations.filter(d => keys.has(d.key))
}
