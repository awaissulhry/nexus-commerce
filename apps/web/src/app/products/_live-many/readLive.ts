'use client'

/** Opens the window "Read from the shop" from any page that shows ticked products (`LiveManyHost` stands in its band). */
import { useSyncExternalStore } from 'react'

let open: readonly string[] | null = null
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((l) => l())
/** The ticked products, or their sizes: a size stands for its family. */
export function openReadLive(ids: readonly string[]): void { if (!ids.length) return; open = [...new Set(ids)]; tell() }
export function closeReadLive(): void { open = null; tell() }
export const useReadLiveAsk = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => open, () => null)
