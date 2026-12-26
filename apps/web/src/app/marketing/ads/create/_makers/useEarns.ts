'use client'

/** What a sale of the picked products leaves before ads, as a part of the price: one read for all of them. With the tax in it and without. */
import { useMemo } from 'react'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import { limitsFrom, type Limits } from '../../_shared/leaves'
import { useRead } from './api'
import type { Product } from './plans'

interface One { /** The number in force, 0 to 1. */ earns: number; /** Both numbers; not there while Nexus does not know the tax. */ earnsTax?: AdsTaxPair; soldCents: number }
/** Only what is there: the server takes both out for who may not see margins. */
export const shownOnes = (items: Readonly<Record<string, Partial<One>>>): Record<string, One> => Object.fromEntries(Object.entries(items).filter((x): x is [string, One] => x[1].earns !== undefined && x[1].soldCents !== undefined))
export interface Earns {
  /** By product; one whose cost Nexus does not really know is not in it. */
  of: Readonly<Record<string, One>>
  /** Of all together, by what each sold, in percent: two numbers with their names; null when nobody knows. */
  limits: Limits | null
  /** The lower of the two, 0 to 1: every goal is counted from it. null when it is not known. */
  goal: number | null
  state: 'reading' | 'ready' | 'notRead'
  /** Nexus knows it, and this person may not see it. */
  hidden: boolean
}
export const limitsOne = (x: One): Limits | null => limitsFrom(x.earns * 100, x.earnsTax && { withTax: (x.earnsTax.withTax ?? 0) * 100, withoutTax: (x.earnsTax.withoutTax ?? 0) * 100, held: x.earnsTax.held })
export function together(of: Readonly<Record<string, One>>): Limits | null {
  const list = Object.values(of), sold = list.reduce((a, x) => a + x.soldCents, 0), mean = (v: (x: One) => number) => (list.reduce((a, x) => a + v(x) * x.soldCents, 0) / sold) * 100
  if (!(sold > 0)) return null
  // One product whose tax nobody knows, and nobody knows it for all of them.
  const all = list.every((x) => x.soldCents <= 0 || x.earnsTax)
  return limitsFrom(mean((x) => x.earns), all ? { withTax: mean((x) => x.earnsTax?.withTax ?? 0), withoutTax: mean((x) => x.earnsTax?.withoutTax ?? 0), held: list.find((x) => x.earnsTax?.held)?.earnsTax!.held ?? null } : null)
}
export function useEarns(market: string, products: ReadonlyArray<Pick<Product, 'id'>>): Earns {
  const ids = useMemo(() => [...new Set(products.map((p) => p.id))].sort().slice(0, 300).join(','), [products]), read = useRead<{ items: Record<string, Partial<One>> }>(market && ids ? `makers/earns?market=${encodeURIComponent(market)}&products=${encodeURIComponent(ids)}` : null)
  return useMemo(() => { const items = read.data?.items ?? {}, of = shownOnes(items), limits = together(of); return { of, limits, goal: limits?.safe == null ? null : limits.safe / 100, state: read.state, hidden: Object.keys(of).length < Object.keys(items).length } }, [read.data, read.state])
}
/** Under the goals: what they are counted from, or why they are plain numbers. `NEEDS`: the words for a person who may not see margins. */
export function countedFrom(e: Pick<Earns, 'limits' | 'goal' | 'state' | 'hidden'>, needs: string, leaves: (l: Limits) => string): string {
  if (e.goal !== null) return `${leaves(e.limits!)}${e.limits!.second === null ? '' : ` The goals are counted from ${Math.round(e.goal * 100)}%, the lower one.`}`
  if (e.state === 'reading') return 'Reading what a sale earns…'
  if (e.hidden) return `${needs}, so these are plain numbers.`
  return e.limits ? `${leaves(e.limits)} So these are plain numbers.` : 'Nexus does not know what a sale of this product earns, so these are plain numbers. Give the product a cost, and they follow your profit.'
}
