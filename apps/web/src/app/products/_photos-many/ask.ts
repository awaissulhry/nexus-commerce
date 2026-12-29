'use client'

/** Opens the window "Send only the photos" from any page where products are ticked (`PhotosManyHost` stands there once). */
import { useSyncExternalStore } from 'react'

let open: { ids: string[] } | null = null
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((l) => l())
/** The ticked products. With none, the window says what to do first. */
export function openPhotosMany(ids: readonly string[]): void { open = { ids: [...new Set(ids)] }; tell() }
export function closePhotosMany(): void { open = null; tell() }
export const usePhotosManyAsk = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, () => open, () => null)
