/**
 * Did a harvest help? The engine says "worse", "too early", or that it stays; "it stays" also covers an ACoS that is only
 * inside of the target, and a keyword with few clicks. So the page says "it helped" only when the numbers it shows say so:
 * a better ACoS, and no big fall of the orders (or the sales) of a day. Only words and their colour. Pure.
 */
import { plural } from '../../bid/rules/bidRulesModel'
import type { HarvestCandidateRow } from '../_shared/types'

type Row = Pick<HarvestCandidateRow, 'lastHarvest' | 'sinceHarvest'>
/** A fall of more than this many percent a day is told. */
export const FELL_A_LOT = 25
export const pct = (v: number | null | undefined): string => (v === undefined ? 'Hidden' : v === null ? '–' : `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10}%`)

/** How much less a day it sells since it is a keyword of its own: the orders, else the sales. Null: not much less, or not known. */
export function sellsLess(c: Row): { by: number; of: 'orders' | 'sales' } | null {
  const a = c.lastHarvest?.before, b = c.sinceHarvest
  if (!a || !b || !(a.days > 0) || !(b.days > 0)) return null
  const fell = (x: number | undefined, y: number | undefined) => (typeof x === 'number' && typeof y === 'number' && x > 0 ? Math.round((1 - y / b.days / (x / a.days)) * 100) : 0)
  const orders = fell(a.orders, b.orders), sales = fell(a.salesCents, b.salesCents)
  return orders > FELL_A_LOT ? { by: orders, of: 'orders' } : sales > FELL_A_LOT ? { by: sales, of: 'sales' } : null
}

export interface Helped { /** The tag in a list. */ word: string; tone: 'positive' | 'warning' | 'info'; /** The first line of the banner. */ title: string }
/** What a harvest that the engine lets stay did, in words that the numbers on the page carry. */
export function helped(c: Row): Helped {
  const a = c.lastHarvest?.before?.acosPct, b = c.sinceHarvest?.acosPct, both = typeof a === 'number' && typeof b === 'number', from = `${pct(a)} → ${pct(b)}`, less = sellsLess(c)
  const better = both && b < a && pct(a) !== pct(b)
  if (c.sinceHarvest && !c.sinceHarvest.orders) return { word: 'No sale yet', tone: 'info', title: `No sale in ${plural(c.sinceHarvest.days, 'day')}, and too few clicks to call it worse` }
  if (less) {
    const says = less.of === 'orders' ? `it sells ${less.by}% less` : `its sales are ${less.by}% less`
    return { word: 'Sells less', tone: 'warning', title: better ? `Its ACoS is better (${from}), but ${says} a day` : `${says.charAt(0).toUpperCase()}${says.slice(1)} a day${both ? `, and its ACoS is not better: ${from}` : ''}` }
  }
  return better ? { word: 'Better', tone: 'positive', title: `It helped: its ACoS ${from}` } : { word: 'Not worse', tone: 'info', title: `It is not worse than before${both ? `: its ACoS ${from}` : ''}` }
}
