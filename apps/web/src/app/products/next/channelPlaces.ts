/**
 * "4 live · 1 missing" on the products grid, opened up: where one product sells, how it stands there, why, and the way to
 * that place in the product studio. Built from the Listings page's own answers (`GET /api/catalog-transfer/readiness/
 * families?productIds=<id>` for the places and their names, `…/families/<id>/members` for a family's variations), so the
 * two pages can never say different things. Pure, so the lines are tests.
 */
import type { ReadinessChip, ReadinessDestination, ReadinessFamiliesPage, ReadinessLiveSummary, ReadinessMembersPage } from '@nexus/shared/listing-readiness'
import { SELLING_STATE_WORD } from '@/design-system/grid/renderers/sellingStatus'
import { channelLabel, destinationLookup, orderedChips, plural } from '@/app/listings/_readiness/marketChips'
import { hasChannelProblem, liveTotals, problemParts, stateParts } from '@/app/listings/_readiness/liveMarks'

export type PlaceTone = 'live' | 'problem' | 'off' | 'none'
export interface ChannelPlace {
  key: string
  label: string
  tone: PlaceTone
  /** "Active", "18 Active · 2 Not listed", "Not listed". */
  state: string
  /** Why it stands so, or what stops it; null when there is nothing to say. */
  why: string | null
  /** The place in the product studio (no business prefix: the DS link adds none, the caller does). */
  href: string
}

/** The product studio on one channel, market and account. */
export function studioPlaceHref(productId: string, d: Pick<ReadinessDestination, 'channel' | 'marketplace' | 'accountId' | 'aliasKey'>): string {
  const params = new URLSearchParams({ scope: d.channel })
  if (d.marketplace) params.set('market', d.marketplace)
  if (d.accountId) params.set('account', d.accountId)
  if (d.aliasKey) params.set('alias', d.aliasKey)
  return `/products/${encodeURIComponent(productId)}/edit/studio?${params}`
}

function placeOfChip(chip: ReadinessChip, destination: ReadinessDestination, productId: string): ChannelPlace {
  const { live } = chip
  const totals = liveTotals([live])
  const problems = totals ? problemParts(totals) : []
  const listed = (live?.listed ?? 0) > 0
  const several = (live ? live.listed + live.notListed : 0) > 1
  const state = !live ? 'Not read yet' : several && totals ? stateParts(totals).join(' · ') : SELLING_STATE_WORD[live.state] ?? live.state
  const tone: PlaceTone = live && hasChannelProblem(live) ? 'problem' : live && (live.state === 'active' || (live.byState.active ?? 0) > 0) ? 'live' : listed ? 'off' : 'none'
  // What the channel says first; then what would stop the next publish; then a note about the place itself.
  const why = problems.length ? problems.join(' · ')
    : chip.state === 'blocked' && (several ? chip.counts.blocked : chip.issueCount) > 0 ? (several ? `${plural(chip.counts.blocked, 'variation')} with something to fix` : `${plural(chip.issueCount, 'thing')} to fix before it can publish`)
      : destination.note ?? null
  return { key: chip.destinationKey, label: destination.label || channelLabel(destination.channel), tone, state, why, href: studioPlaceHref(productId, destination) }
}

const sum = (a: ReadinessLiveSummary, b: ReadinessLiveSummary, key: 'listed' | 'notListed' | 'channelErrorCount' | 'suppressedCount' | 'outOfSyncCount' | 'syncFailedCount') => a[key] + b[key]

/** The chips of several products (a family) as one per place: counts added, two different states make "mixed". */
export function familyChips(rows: ReadonlyArray<{ chips: readonly ReadinessChip[] }>): ReadinessChip[] {
  const byKey = new Map<string, ReadinessChip>()
  for (const { chips } of rows) for (const chip of chips) {
    const known = byKey.get(chip.destinationKey)
    if (!known) { byKey.set(chip.destinationKey, chip); continue }
    const a = known.live, b = chip.live
    const live: ReadinessLiveSummary | null = !a || !b ? a ?? b ?? null : {
      ...a, state: a.state === b.state ? a.state : 'mixed',
      listed: sum(a, b, 'listed'), notListed: sum(a, b, 'notListed'), channelErrorCount: sum(a, b, 'channelErrorCount'),
      suppressedCount: sum(a, b, 'suppressedCount'), outOfSyncCount: sum(a, b, 'outOfSyncCount'), syncFailedCount: sum(a, b, 'syncFailedCount'),
      byState: Object.fromEntries([...new Set([...Object.keys(a.byState), ...Object.keys(b.byState)])].map((s) => [s, (a.byState[s as never] ?? 0) + (b.byState[s as never] ?? 0)])),
    }
    byKey.set(chip.destinationKey, { ...known, live, counts: { ...known.counts, blocked: known.counts.blocked + chip.counts.blocked }, issueCount: known.issueCount + chip.issueCount, state: known.state === 'blocked' || chip.state === 'blocked' ? 'blocked' : known.state })
  }
  return [...byKey.values()]
}

/** The places of one product, problems first, then what sells, then what does not. `members`: a main product's family. */
export function channelPlaces(page: Pick<ReadinessFamiliesPage, 'rows' | 'destinations'>, productId: string, members?: Pick<ReadinessMembersPage, 'rows'> | null): ChannelPlace[] {
  const chips = members?.rows.length ? familyChips(members.rows) : page.rows[0]?.chips
  if (!chips) return []
  const of = destinationLookup(page.destinations)
  const order: PlaceTone[] = ['problem', 'live', 'off', 'none']
  return orderedChips(chips, page.destinations)
    .map((chip) => ({ chip, destination: of(chip.destinationKey) }))
    .filter(({ destination }) => destination.channel !== 'SHARED')
    .map(({ chip, destination }) => placeOfChip(chip, destination, productId))
    .map((place, at) => ({ place, at }))
    .sort((a, b) => order.indexOf(a.place.tone) - order.indexOf(b.place.tone) || a.at - b.at)
    .map(({ place }) => place)
}
