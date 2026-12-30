'use client'

import type { ColDef, ICellRendererParams } from '@nexus/ui/grid'
import { Pill } from '@nexus/ui/primitives'
import type { Locale } from '../../../../../lib/i18n/locales'
import { pctText, pctTone } from '../../../../finance/margins/model'
import type { OrderRow } from '../../api'

/** A margin of the list; `ofToday`: the order kept no cost, and what its products cost today is counted. null: it cannot be told. */
export type ListMargin = { readonly pct: string; readonly ofToday: boolean } | null

/** The word beside the figure needs its place. */
export const marginWidth = (margins: ReadonlyMap<string, ListMargin>, plain: number): number => ([...margins.values()].some((margin) => margin?.ofToday) ? 132 : plain)

/**
 * B-W2a-72 — the orders list's Margin % column (design sales.orders orders.grid "Margin % (margin, W2a)"): the order's
 * margin as estimated now, in tone (below zero: danger), "…" while the margins are read and "—" when it cannot be told.
 * Drawn only for a person with costing.view and the margin grain (the caller passes the margins only then).
 */
export function marginColumn(margins: ReadonlyMap<string, ListMargin>, header: string, hint: string, today: { readonly word: string; readonly why: string }, locale: Locale): ColDef<OrderRow> {
  const MarginCell = ({ data }: ICellRendererParams<OrderRow>) => {
    if (!data) return null
    if (!margins.has(data.id)) return <span className="fw-so-hint">…</span>
    const margin = margins.get(data.id) ?? null
    if (margin === null) return <span className="fw-so-hint">—</span>
    const pill = <Pill tone={pctTone(margin.pct)}>{pctText(margin.pct, locale)}</Pill>
    if (!margin.ofToday) return pill
    return (
      <span title={today.why}>
        {pill} <span className="fw-so-hint">{today.word}</span>
      </span>
    )
  }
  return { colId: 'margin', headerName: header, headerTooltip: hint, minWidth: marginWidth(margins, 104), flex: 0.6, type: 'rightAligned', cellRenderer: MarginCell }
}
