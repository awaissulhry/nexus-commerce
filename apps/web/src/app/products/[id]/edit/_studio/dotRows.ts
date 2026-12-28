import type { ReadinessVerdict } from '@nexus/shared/listing-readiness'
import { studioChannelViewPatch } from './navigationHref'
import { ownLanguageVerdict } from './scopeItems'
import { MASTER_SCOPE, type ChannelOption, type ScopeReadinessQuery, type StudioScopeId, type ViewChip } from './types'

/**
 * "Show the row" (2026-12-24): the rows a red or amber dot is about, as one more filter of the sheet's own bar.
 *
 * The rows come from the dot's verdict, so the filter and the dot cannot disagree: when the last of them is repaired the
 * verdict names no row any more, the filter goes and the whole sheet is back.
 */
export const DOT_CHIP = 'dot'

type Show = NonNullable<ReadinessVerdict['show']>

/** The filter for the open sheet. A row is keyed as the sheet keys it: the product on Shared, listing and product on a channel. */
export function dotChip(scope: StudioScopeId, state: string, show: Show): ViewChip {
  const byRow = Object.fromEntries(show.rows.map(row => [scope === MASTER_SCOPE ? row.productId : `${show.aliasId ?? 'primary'}:${row.productId}`,
    // A row without a field (its problem is about the whole listing) still has to be a row of the filter.
    row.fields.length ? row.fields : ['']]))
  const blocked = state === 'blocked'
  return { id: DOT_CHIP, label: blocked ? 'Blocked rows' : 'Rows with warnings', tone: blocked ? 'danger' : 'warning',
    count: { n: show.rows.length, unit: 'rows' }, note: 'The rows the dot of this channel is about.', cells: { byRow } }
}

/** The open scope's dot, in the language its words were read in: its rows, or null when it names none (or is not read yet). */
export function openDotChip(readiness: ScopeReadinessQuery, scope: StudioScopeId, sold: readonly string[], locale: string | null): ViewChip | null {
  const value = readiness.status === 'ready' ? readiness.byScope[scope] : undefined
  if (!value) return null
  const own = scope === MASTER_SCOPE ? undefined : ownLanguageVerdict(value, sold, locale)
  const show = (own ? own.verdict : value.verdict)?.show
  return show ? dotChip(scope, own?.state ?? value.state, show) : null
}

/**
 * One address for "that scope, its sheet, only those rows". `channel: null` = the Shared product. On another scope the
 * account, the listing, the open record and the cell do not travel, exactly as with the Editing menu.
 */
export function dotRowsPatch(from: { scope: StudioScopeId; market: string | null; locale: string | null }, channel: ChannelOption | null, language: string | null): Record<string, string | undefined> {
  const here = from.scope === (channel?.id ?? MASTER_SCOPE)
  const view = channel ? studioChannelViewPatch(from.scope, from.market, channel, 'sheet')
    : { tab: undefined, ...(here ? {} : { scope: undefined, locale: undefined, locales: undefined, account: undefined, listing: undefined }) }
  return { ...view, rec: undefined, cell: undefined, ...(language && !(here && language === from.locale) ? { locale: language, locales: undefined } : {}), chip: DOT_CHIP }
}
