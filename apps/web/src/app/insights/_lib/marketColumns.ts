/**
 * The columns of "Channels and markets": as many markets as have room beside each other, each as wide as its own sum; the rest
 * stands together under "Others". A sum is never cut, and the name of a country never breaks in two: when the names have no room,
 * all of them stand with their two letters. Pure.
 */
import type { SalesAnswer } from './answers'
import { euros0, roomFor } from './words'

type Row = Pick<SalesAnswer['channels'][number], 'market' | 'marketName' | 'sales'>
export interface MarketColumn { head: string; of: (r: Pick<Row, 'market'>) => boolean; wide: number }

const MOST = 5
/** Beside the names of the channels, in the box: on a desk and on a phone. */
export const ROOM = 384, ROOM_PHONE = 200

export function marketColumns(rows: readonly Row[], narrow: boolean): { cols: MarketColumn[]; all: number } {
  const sum = (of: MarketColumn['of']) => rows.reduce((n, r) => n + (of(r) ? r.sales : 0), 0)
  const markets = [...new Set(rows.map((r) => r.market))].map((m) => ({ m, sales: sum((r) => r.market === m) })).sort((a, b) => b.sales - a.sales).map((x) => x.m)
  const nameOf = (m: string) => (m === 'UK' ? m : rows.find((r) => r.market === m)?.marketName ?? m)
  const column = (head: string, of: MarketColumn['of']): MarketColumn => ({ head, of, wide: Math.max(roomFor([euros0(sum(of))], 50, 12), Math.ceil(head.length * 8 + 12)) })
  const columnsOf = (many: number, letters: boolean): MarketColumn[] => {
    const shown = markets.slice(0, many)
    return [...shown.map((m) => column(letters ? m : nameOf(m), (r) => r.market === m)), ...(many < markets.length ? [column('Others', (r) => !shown.includes(r.market))] : [])]
  }
  const all = roomFor([euros0(sum(() => true))], 50, 12), most = markets.length > MOST ? MOST - 1 : markets.length
  const fits = (cols: readonly MarketColumn[]) => cols.reduce((n, c) => n + c.wide, all) <= (narrow ? ROOM_PHONE : ROOM)
  let cols = columnsOf(most, narrow)
  for (let many = most; many > 0 && !fits(cols); many--) cols = columnsOf(many, true)
  // Millions on a phone: not even one market has room beside the sum. Then the sum alone, never two numbers on each other.
  return { cols: fits(cols) ? cols : [], all }
}
