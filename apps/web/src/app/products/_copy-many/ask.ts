'use client'

/** Opens the window "Copy to other markets" from any page where products are ticked (`CopyManyHost` stands there once). */
import { useSyncExternalStore } from 'react'

let open: readonly string[] | null = null
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((l) => l())
/** The ticked products, or their sizes. With none, the window says what to do first. */
export function openCopyMany(ids: readonly string[]): void { open = [...new Set(ids)]; tell() }
export function closeCopyMany(): void { open = null; tell() }
export const useCopyManyAsk = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => open, () => null)
