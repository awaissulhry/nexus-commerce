/**
 * What the pages before kept in ONE browser only: the notebook, the reports of the builder and the what-if sums. The new pages
 * take them over, so nothing is lost. Reading never throws; what is taken over is kept under another name, never deleted.
 */
import { SALES_GROUPS, type SalesGroup } from './answers'
import type { WhatIfInput } from './model'

const KEYS = { notes: 'insights.notebook.v1', reports: 'insights.builder.v1', sums: 'insights.scenarios.v1' }
const list = (key: string, store: Pick<Storage, 'getItem'>): Record<string, unknown>[] => {
  try { const value: unknown = JSON.parse(store.getItem(key) ?? '[]'); return Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object') : [] } catch { return [] }
}
const here = (): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> => (typeof window === 'undefined' ? { getItem: () => null, setItem: () => {}, removeItem: () => {} } : window.localStorage)
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const percent = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-90, Math.min(200, Math.round(v))) : 0)

export interface OldNote { day: string; text: string; raw: Record<string, unknown> }
export function oldNotes(store: Pick<Storage, 'getItem'> = here()): OldNote[] {
  return list(KEYS.notes, store).flatMap((n) => {
    const day = text(n.date), words = [text(n.title), text(n.body)].filter(Boolean).join(': ')
    return /^\d{4}-\d{2}-\d{2}$/.test(day) && words ? [{ day, text: words, raw: n }] : []
  })
}
/** The notes that came over leave the list; a copy of the whole notebook stays in this browser. */
export function forgetOldNotes(left: readonly OldNote[], store = here()): void {
  try {
    const all = store.getItem(KEYS.notes)
    if (all && !store.getItem(`${KEYS.notes}.copy`)) store.setItem(`${KEYS.notes}.copy`, all)
    if (left.length) store.setItem(KEYS.notes, JSON.stringify(left.map((n) => n.raw)))
    else store.removeItem(KEYS.notes)
  } catch { /* A full or closed store: the notes are offered again next time. */ }
}

const GROUPS: Record<string, SalesGroup> = { channel: 'channel', market: 'market', brand: 'brand', productType: 'type', fulfillment: 'sentby', date: 'day' }
export function oldReports(store: Pick<Storage, 'getItem'> = here()): { id: string; name: string; by: SalesGroup }[] {
  return list(KEYS.reports, store).flatMap((r) => { const by = GROUPS[text(r.dimension)]; return by && SALES_GROUPS.includes(by) && text(r.name) ? [{ id: `old:${text(r.id) || text(r.name)}`, name: text(r.name), by }] : [] })
}
/** The old sums moved the pieces by a guess of the demand ("elasticity"); the new one asks for the pieces. */
export function oldSums(store: Pick<Storage, 'getItem'> = here()): { id: string; name: string; input: WhatIfInput }[] {
  return list(KEYS.sums, store).flatMap((x) => (text(x.name) ? [{ id: `old:${text(x.id) || text(x.name)}`, name: text(x.name), input: { price: percent(x.pricingDeltaPct), pieces: percent((Number(x.pricingDeltaPct) || 0) * (Number(x.demandElasticity) || 0)), ads: percent(x.adSpendDeltaPct), cost: percent(x.cogsDeltaPct) } }] : []))
}
