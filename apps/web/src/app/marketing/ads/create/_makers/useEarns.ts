'use client'

/** What a sale of the picked products leaves before ads, as a part of the price: one read for all of them. */
import { useMemo } from 'react'
import { useRead } from './api'
import type { Product } from './plans'

interface One { earns: number; soldCents: number }
/** Only what is there: the server takes both out for who may not see margins. */
export const shownOnes = (items: Readonly<Record<string, Partial<One>>>): Record<string, One> => Object.fromEntries(Object.entries(items).filter((x): x is [string, One] => x[1].earns !== undefined && x[1].soldCents !== undefined))
export interface Earns { /** By product; one whose cost Nexus does not really know is not in it. */ of: Readonly<Record<string, One>>; /** Of all together, by what each sold; null when nobody knows. */ all: number | null; state: 'reading' | 'ready' | 'notRead'; /** Nexus knows it, and this person may not see it. */ hidden: boolean }
export function together(of: Readonly<Record<string, One>>): number | null {
  const list = Object.values(of), sold = list.reduce((a, x) => a + x.soldCents, 0)
  return sold > 0 ? list.reduce((a, x) => a + x.earns * x.soldCents, 0) / sold : null
}
export function useEarns(market: string, products: ReadonlyArray<Pick<Product, 'id'>>): Earns {
  const ids = useMemo(() => [...new Set(products.map((p) => p.id))].sort().slice(0, 300).join(','), [products]), read = useRead<{ items: Record<string, Partial<One>> }>(market && ids ? `makers/earns?market=${encodeURIComponent(market)}&products=${encodeURIComponent(ids)}` : null)
  return useMemo(() => { const items = read.data?.items ?? {}, of = shownOnes(items); return { of, all: together(of), state: read.state, hidden: Object.keys(of).length < Object.keys(items).length } }, [read.data, read.state])
}
