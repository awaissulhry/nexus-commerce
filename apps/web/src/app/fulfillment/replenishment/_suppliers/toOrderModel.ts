/** Suppliers › To order — the plan (what to order) beside the suggestions (how urgent it is). Pure. */
import type { SupplyLevel } from '@nexus/shared/supply-status'
import { isoDay, longDay } from '../_buying/buyingWords'
import { rowPieces } from '../_buying/sizeModel'
import type { PlanBlock, SizeRow } from '../_buying/types'

export interface Urgent { productId: string; level: SupplyLevel; orderByInDays: number | null; orderByDate: string | null }
const RANK: SupplyLevel[] = ['OUT', 'CRITICAL', 'LOW', 'OK', 'OVER'] as SupplyLevel[]
const worst = (levels: readonly SupplyLevel[]) => [...levels].sort((a, b) => (RANK.indexOf(a) < 0 ? 99 : RANK.indexOf(a)) - (RANK.indexOf(b) < 0 ? 99 : RANK.indexOf(b)))[0] ?? null

export interface ToOrderRow { row: SizeRow; pieces: number; sizes: string; level: SupplyLevel | null; levelSizes: string; sold: number; here: number; way: number; lasts: number | null; byDays: number | null }
export interface ToOrderBand { block: PlanBlock; rows: ToOrderRow[]; pieces: number; byDays: number | null }

export function bandsOf(blocks: readonly PlanBlock[], urgent: ReadonlyMap<string, Urgent>): ToOrderBand[] {
  return blocks.map((block) => {
    const rows = block.rows.map((row) => {
      const wanted = row.cells.filter((c) => c.quantity > 0)
      const facts = wanted.flatMap((c) => { const u = c.productId ? urgent.get(c.productId) : undefined; return u ? [{ c, u }] : [] })
      const level = worst(facts.map((f) => f.u.level))
      const bad = facts.filter((f) => f.u.level === level)
      const [sold, here, way] = (['sold', 'here', 'way'] as const).map((k) => row.cells.reduce((n, c) => n + Math.max(0, c[k] ?? 0) + (k === 'way' ? c.toFba ?? 0 : 0), 0))
      const days = facts.flatMap((f) => (f.u.orderByInDays == null ? [] : [f.u.orderByInDays]))
      const urgentSizes = level === 'OUT' || level === 'CRITICAL'
      return {
        row, pieces: rowPieces(row), sizes: row.cells.length > 1 ? wanted.map((c) => `${c.label}: ${c.quantity}`).join(' · ') : '', level,
        levelSizes: row.cells.length === 1 ? '' : urgentSizes ? `size ${bad.map((f) => f.c.label).join(', ')}` : `${bad.length} ${bad.length === 1 ? 'size' : 'sizes'}`,
        sold, here, way, lasts: sold > 0 ? Math.round(((here + way) / sold) * 30) : null, byDays: days.length ? Math.min(...days) : null,
      }
    }).filter((r) => r.pieces > 0).sort((a, b) => (a.byDays ?? 999) - (b.byDays ?? 999))
    const days = rows.flatMap((r) => (r.byDays == null ? [] : [r.byDays]))
    return { block, rows, pieces: rows.reduce((n, r) => n + r.pieces, 0), byDays: days.length ? Math.min(...days) : null }
  }).filter((b) => b.pieces > 0).sort((a, b) => (a.byDays ?? 999) - (b.byDays ?? 999) || a.block.supplier.name.localeCompare(b.block.supplier.name))
}
/** "Passed" · "Today" · "Tue 12 Jan". */
export const byWords = (days: number | null, now = new Date()): { words: string; tone: 'bad' | 'warn' | null } =>
  days == null ? { words: 'Not known', tone: null } : days < 0 ? { words: 'Passed', tone: 'bad' } : days === 0 ? { words: 'Today', tone: 'warn' } : { words: longDay(isoDay(new Date(now.getTime() + days * 86_400_000)), now), tone: null }
