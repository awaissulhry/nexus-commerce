/** The CSV of Pricing › Prices: one line for each price, the same rows as on the screen. */
import type { PriceRow, PriceTable } from './prices-read.js'

type Cell = string | number | null | undefined
const amount = (value: number | null | undefined) => (value === null || value === undefined ? '' : (value / 100).toFixed(2))
/** A text that starts like a formula would run in a spreadsheet: it gets a quote mark in front. */
const cell = (value: Cell): string => {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? `'${value}` : String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}
export const csv = (head: string[], rows: Cell[][]) => `\uFEFF${[head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`

const WHY = { SALE: 'Sale', OWN: 'Own', AUTO: 'Auto', RULE: 'Master and %', AMAZON: 'Match Amazon', MASTER: 'Master', NONE: 'No price' } as const
export function pricesFile(table: Pick<PriceTable, 'columns'> & { rows: readonly PriceRow[] }, money: boolean): string {
  return csv(
    ['Product', 'Colour', 'Size', 'SKU', 'Where', 'Currency', 'Price', 'Why', 'Price without sale', 'Sale until', ...(money ? ['You keep', 'Margin %', 'Cost (EUR)'] : []), 'Floor', 'Ceiling', 'Buy Box', 'On the channel now', 'Waits', 'Sold in 30 days'],
    table.rows.flatMap((r) => r.sizes.flatMap((s) => table.columns.flatMap((c) => {
      const p = s.cells[c.key]
      if (!p || p.off) return []
      return [[
        r.name, r.colour, s.size, s.sku, [c.channelName, c.name, c.account].filter(Boolean).join(' '), c.currency, amount(p.priceCents), WHY[p.why], amount(p.normalCents), p.sale?.until ?? '',
        ...(money ? [p.keepCents === null ? 'not known' : amount(p.keepCents), p.margin ?? 'not known', s.costCents === null ? 'not known' : amount(s.costCents)] : []),
        amount(p.floorCents), amount(p.ceilingCents), p.buyBox === 'WON' ? 'won' : p.buyBox === 'LOST' ? 'lost' : '', p.liveCents !== undefined ? amount(p.liveCents) : p.send ? 'not known' : amount(p.priceCents), p.send ? `${p.send.state.toLowerCase()} ${amount(p.send.priceCents)}`.trim() : '', s.sold,
      ]]
    }))),
  )
}
