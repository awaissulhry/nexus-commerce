'use client'

import { useSyncExternalStore } from 'react'
import type { FileNameContext } from '@nexus/shared/media-plan-files'

import { closeUploads, openUploads, sendFile, UploadBroke, type UploadAnswer, type UploadTarget } from './imagesApi'
import { placeOfAddress, type PlaceRef } from './places'
import { itemFromAnswer, named, rowFromFile, statusOf, type UploadItem } from './uploadModel'
import { pool, UPLOADS_AT_ONCE } from './uploadFiles'

/**
 * The uploads of one product (2026-12-24). They live beside the page, not in the window: closing the window or looking at another
 * tab of the studio stops nothing. What came in and was never placed is asked from the server when the page opens again.
 */
export interface AddOptions { at?: PlaceRef | null; set?: UploadItem['set']; position?: number | null; swatch?: boolean; goes?: UploadItem['goes']; batch?: string | null; target?: UploadTarget | null }

class UploadStore {
  private items: UploadItem[] = []
  private files = new Map<string, File>()
  private targets = new Map<string, UploadTarget | null>()
  private listeners = new Set<() => void>()
  private jobs = pool(UPLOADS_AT_ONCE)
  private restored = false
  /** The language of the words in a library photo: a chart in another language is a version, not a double. */
  languageOf: (assetId: string) => string = () => 'zxx'
  constructor(private productId: string) {}

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  snapshot = () => this.items
  private set(next: UploadItem[]) { this.items = next; for (const listener of this.listeners) listener() }
  patch = (keys: string | readonly string[], change: Partial<UploadItem>) => { const list = typeof keys === 'string' ? [keys] : keys; this.set(this.items.map(i => list.includes(i.key) ? { ...i, ...change } : i)) }

  add(files: readonly File[], context: FileNameContext, options: AddOptions = {}): string[] {
    const made = files.map((file, n): UploadItem => {
      const key = crypto.randomUUID(), row = rowFromFile(key, file.name, URL.createObjectURL(file), context)
      this.files.set(key, file)
      this.targets.set(key, options.target ? { ...options.target, ...(options.target.position ? { position: options.target.position + n } : {}) } : null)
      return { ...row, ...(options.set ? { set: options.set, position: options.position == null ? null : options.position + n, swatch: !!options.swatch, goes: 'set' as const, certain: true } : {}), ...(options.goes ? { goes: options.goes } : {}),
        size: file.size, part: 0, notes: [], at: options.at ?? null, batch: options.batch ?? null, away: false, byHand: !!options.set, byName: named(row) }
    })
    this.set([...this.items, ...made])
    for (const item of made) void this.send(item.key)
    return made.map(i => i.key)
  }

  /** Sends one file. "Try again" is the same call: the server knows the id, so nothing is stored twice. */
  send(key: string, force = false): Promise<void> {
    const file = this.files.get(key)
    if (!file) return Promise.resolve()
    this.patch(key, { status: { kind: 'waiting' }, part: 0, ...(force ? { choice: 'upload' as const } : {}) })
    return this.jobs.add(async () => {
      if (!this.items.some(i => i.key === key)) return
      this.patch(key, { status: { kind: 'uploading' } })
      let sent = 0
      try {
        const answer = await sendFile(this.productId, { uploadId: key, file, force, target: this.targets.get(key) }, part => {
          sent = part
          this.patch(key, part >= 1 ? { part: 1, status: { kind: 'saving' } } : { part })
        })
        this.settle(key, answer)
      } catch (error) {
        this.patch(key, { status: { kind: 'failed', message: (error as Error).message, ...(error instanceof UploadBroke ? { part: sent } : {}) } })
      }
    }).catch(() => undefined)
  }

  private settle(key: string, answer: UploadAnswer) {
    const mine = this.items.find(i => i.key === key)
    if (!mine) return
    const status = statusOf(answer)
    if (status.kind === 'similar' && mine.language !== 'zxx') {
      const twin = this.items.find(i => i.status.kind === 'new' && i.status.assetId === status.candidate.id), theirs = twin?.language ?? this.languageOf(status.candidate.id)
      if (theirs !== 'zxx' && theirs !== mine.language) { void this.send(key, true); return }
    }
    this.patch(key, { status, part: 1, notes: answer.notes })
  }

  /** The place these files go to is this one, also when the window later says another. */
  pin(items: readonly UploadItem[], place: PlaceRef) { const keys = items.map(i => i.key); this.set(this.items.map(i => keys.includes(i.key) ? { ...i, at: items.find(x => x.key === i.key)!.at ?? place } : i)) }

  /** Done with these lines (placed, or left out). `tell`: the server forgets them too — a placed photo it closes by itself. */
  drop(keys: readonly string[], tell = false) {
    for (const item of this.items) if (keys.includes(item.key) && item.preview?.startsWith('blob:')) URL.revokeObjectURL(item.preview)
    for (const key of keys) { this.files.delete(key); this.targets.delete(key) }
    this.set(this.items.filter(i => !keys.includes(i.key)))
    if (tell && keys.length) void closeUploads(this.productId, [...keys]).catch(() => undefined)
  }

  /** What still waits from before. Asked once; it never doubles a file that is here. */
  async restore(context: FileNameContext) {
    if (this.restored) return
    this.restored = true
    try {
      const waiting = (await openUploads(this.productId)).filter(a => !this.items.some(i => i.key === a.id))
      if (waiting.length) this.set([...waiting.map(a => itemFromAnswer(a, context, target => placeOfAddress(target.address as Parameters<typeof placeOfAddress>[0]))), ...this.items])
    } catch { this.restored = false }
  }
}

const stores = new Map<string, UploadStore>()
/** One store per product for as long as the tab of the browser is open. */
export function uploadStoreOf(productId: string): UploadStore {
  const store = stores.get(productId) ?? new UploadStore(productId)
  stores.set(productId, store)
  return store
}
const NONE: UploadItem[] = []
export const useUploads = (store: UploadStore) => useSyncExternalStore(store.subscribe, store.snapshot, () => NONE)
export type { UploadStore }
