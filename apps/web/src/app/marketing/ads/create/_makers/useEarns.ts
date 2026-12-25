'use client'

/** What a sale of the picked products leaves before ads, as a part of the price: one read for all of them. */
import { useMemo } from 'react'
import { useRead } from './api'
import type { Product } from './plans'

interface One { earns: number; soldCents: number }
export interface Earns { /** By product; one whose cost Nexus does not really know is not in it. */ of: Readonly<Record<string, One>>; /** Of all together, by what each sold; null when nobody knows. */ all: number | null; state: 'reading' | 'ready' | 'notRead' }
export function together(of: Readonly<Record<string, One>>): number | null {
  const list = Object.values(of), sold = list.reduce((a, x) => a + x.soldCents, 0)
  return sold > 0 ? list.reduce((a, x) => a + x.earns * x.soldCents, 0) / sold : null
}
export function useEarns(market: string, products: ReadonlyArray<Pick<Product, 'id'>>): Earns {
  const ids = useMemo(() => [...new Set(products.map((p) => p.id))].sort().slice(0, 300).join(','), [products]), read = useRead<{ items: Record<string, One> }>(market && ids ? `makers/earns?market=${encodeURIComponent(market)}&products=${encodeURIComponent(ids)}` : null)
  return useMemo(() => ({ of: read.data?.items ?? {}, all: together(read.data?.items ?? {}), state: read.state }), [read.data, read.state])
}
