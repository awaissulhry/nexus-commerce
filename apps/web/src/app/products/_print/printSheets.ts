'use client'

/** Opens the window "Print sheets" from any page that shows the tabs of Products or Listings (`PrintHost` stands in their band). */
import { useSyncExternalStore } from 'react'

export interface PrintAsk { ids: string[]; start: 'LIST' | 'SHEET' }
let open: PrintAsk | null = null
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((l) => l())
/** One product opens as a sheet, more as a price list; the window can change it. */
export function openPrintSheets(ids: readonly string[], start?: PrintAsk['start']): void { if (!ids.length) return; open = { ids: [...new Set(ids)], start: start ?? (ids.length === 1 ? 'SHEET' : 'LIST') }; tell() }
export function closePrintSheets(): void { open = null; tell() }
export const usePrintAsk = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => open, () => null)
/** An old address of the datasheets: `?print=1&ids=a,b`. */
export function askFromAddress(params: { get(name: string): string | null } | null): PrintAsk | null {
  const kind = params?.get('print'), ids = (params?.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  return kind && ids.length ? { ids: [...new Set(ids)].slice(0, 200), start: kind === 'sheet' || ids.length === 1 ? 'SHEET' : 'LIST' } : null
}
