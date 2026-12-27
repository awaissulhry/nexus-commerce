'use client'

/** Pricing › Prices — what every cell reads from the page, and the one box that is open for typing (its own store: a typed letter redraws one cell). */
import { createContext, useContext, useSyncExternalStore } from 'react'
import type { ChildRowsControl } from '../../fulfillment/_ui/table/useChildRows'
import type { PartsRow, PriceColumn, Yes } from '../_lib/answers'
import type { GridRow } from '../_lib/model'

export type Limit = 'cost' | 'floor' | 'ceiling' | 'master'
export class TypingStore {
  private open: { id: string; text: string | null } | null = null
  private readonly listeners = new Set<() => void>()
  readonly subscribe = (tell: () => void) => { this.listeners.add(tell); return () => { this.listeners.delete(tell) } }
  /** `text`: what stands in the box when it opens; null = the value of now. */
  start(rowId: string, key: string, text: string | null = null) { this.open = { id: `${rowId}|${key}`, text }; this.tell() }
  stop() { if (this.open) { this.open = null; this.tell() } }
  textOf(rowId: string, key: string): string | null | undefined { return this.open?.id === `${rowId}|${key}` ? this.open.text : undefined }
  private tell() { for (const l of [...this.listeners]) l() }
}
/** undefined = no box here; else what stands in it at the start (null = the value of now). */
export const useTypingAt = (store: TypingStore, rowId: string, key: string) => useSyncExternalStore(store.subscribe, () => store.textOf(rowId, key), () => undefined)

export interface PricesApi {
  tree: ChildRowsControl<GridRow>
  columns: ReadonlyMap<string, PriceColumn>
  parts: readonly PartsRow[]
  master: string
  money: boolean
  heldEdit: string | null
  heldCosts: string | null
  typing: TypingStore
  /** null = the price of the master again. */
  save: (row: GridRow, key: string, cents: number | null, yes?: readonly Yes[]) => void
  saveLimit: (row: GridRow, what: Limit, cents: number | null) => void
  why: (row: GridRow, key: string) => void
  show: (row: GridRow, key: string) => void
  sendAgain: (row: GridRow, key: string) => void
  /** Esc and Enter give the keyboard back to the cell. */
  focus: (rowId: string, key: string) => void
}
export const PricesContext = createContext<PricesApi | null>(null)
export function usePrices(): PricesApi {
  const api = useContext(PricesContext)
  if (!api) throw new Error('A price cell stands inside PricesPage.')
  return api
}
