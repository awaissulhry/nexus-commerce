/**
 * Outbound › Pick lists — "Print": every row of the list on paper, in the order of the walk (all pages of the grid, with the
 * search and the warehouse as they stand on screen). The batch's own sheet is batchPrintSheet (batchDetailModel.ts); both are
 * drawn by Paper.tsx. What the paper leaves out is said on it: a picker with a short list must know that it is short.
 */
import { whenInSentence } from '../../_lib/whenWords'
import type { PrintLine, PrintSheet } from './batchDetailModel'
import { itemWords, lineForWords, shipmentWord, stockWords, type PickLine } from './pickModel'

export interface PickPaperInput {
  /** The tab's name: "To pick" / "Picked". */
  tab: string
  rows: readonly PickLine[]
  /** Every row of the tab, without the search. */
  all: number
  search: string
  /** Sentences the page says beside the list: parcels that wait, a list that was too long to read whole. */
  left: readonly (string | null | undefined)[]
  printedAt: string
  now?: number
}

const count = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`

const lineOf = (l: PickLine, now?: number): PrintLine => {
  const stock = stockWords(l)
  return {
    bin: l.bin ?? 'No bin', sku: l.sku, product: itemWords(l), qty: l.quantity,
    note: [`For ${lineForWords(l)}`, l.shipBy ? `ship by ${whenInSentence(l.shipBy, { now })}` : null, stock.tone === 'danger' ? stock.label : null].filter(Boolean).join(' · '),
  }
}

export function pickPaper({ tab, rows, all, search, left, printedAt, now }: PickPaperInput): PrintSheet {
  const wanted = search.trim()
  const byWarehouse = new Map<string, PickLine[]>()
  for (const row of rows) byWarehouse.set(row.warehouseCode, [...(byWarehouse.get(row.warehouseCode) ?? []), row])
  const several = byWarehouse.size > 1
  const hidden = all - rows.length
  return {
    title: `Pick list · ${tab}`,
    facts: [
      { label: 'Warehouse', value: [...byWarehouse.keys()].join(', ') || 'None' },
      { label: 'On this list', value: [count(rows.length, 'row'), count(rows.reduce((n, r) => n + r.quantity, 0), 'unit'), shipmentWord(new Set(rows.flatMap((r) => r.shipments.map((x) => x.shipmentId))).size)].join(' · ') },
      ...(wanted ? [{ label: 'Search', value: `“${wanted}”` }] : []),
      { label: 'Printed', value: printedAt },
    ],
    held: [],
    apart: [hidden > 0 ? `${hidden} more ${hidden === 1 ? 'row is' : 'rows are'} not on this paper: the search leaves ${hidden === 1 ? 'it' : 'them'} out.` : null, ...left]
      .filter((x): x is string => !!x).map((x) => (/[.!?]$/.test(x) ? x : `${x}.`)).join(' ') || null,
    pile: several ? null : rows.map((l) => lineOf(l, now)),
    orders: several ? [...byWarehouse].map(([code, lines]) => ({ ref: code, sub: count(lines.length, 'row'), hold: null, lines: lines.map((l) => lineOf(l, now)) })) : null,
  }
}
