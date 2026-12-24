'use client'

import { useEffect, useRef } from 'react'
import type { DraftFile } from '../attachments/model'
import { draftKey, readDraft, writeDraft } from '../helpers/model'

/**
 * What stands in the customer's box, unsent: kept while they look at another chat, another page or close the browser. The words stay on this device
 * (as the office's do, for thirty days); the photos and files stay in this tab, for a file of the device cannot be written down. Nothing of it reaches the
 * factory before Send, and one person's words are never read by another person on the same device.
 */
export interface BoxParts {
  readonly draft: string
  readonly files: readonly DraftFile[]
  readonly replyTo: string | null
}

/** What comes back into the box, and when its words were written. */
export interface KeptParts extends BoxParts {
  readonly savedAt: number | null
}

/**
 * The words went, and this page never heard it (closed in that very moment, an answer lost on the way): the person's own message with the same words,
 * said since they were written down. They leave the box, or the same words would go twice. A minute of grace: two clocks never agree.
 */
export const wentAlready = (kept: { readonly draft: string; readonly savedAt: number | null }, mine: readonly { readonly body: string; readonly at: string }[]): boolean =>
  kept.savedAt !== null && kept.draft.trim() !== '' && mine.some((message) => message.body.trim() === kept.draft.trim() && Date.parse(message.at) >= kept.savedAt! - 60_000)

interface InThisTab {
  readonly files: readonly DraftFile[]
  readonly blobs: ReadonlyMap<string, File>
  readonly replyTo: string | null
}
const inThisTab = new Map<string, InThisTab>()

type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
const device = (): Kept => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** What was kept for this chat; its files' own bytes come back into `blobs`. A file that went up already stays the one that went up. */
export function boxKept(key: string, blobs: Map<string, File>, storage: Kept, now: number): KeptParts | null {
  const written = readDraft(storage, key, now)
  const words = written?.text ?? ''
  const rest = inThisTab.get(key)
  if (words === '' && !rest) return null
  for (const [file, blob] of rest?.blobs ?? []) blobs.set(file, blob)
  return { draft: words, files: (rest?.files ?? []).map((file) => (file.phase === 'uploading' ? { ...file, phase: 'done' as const } : file)), replyTo: rest?.replyTo ?? null, savedAt: written?.savedAt ?? null }
}

/** Keeps the box as it stands; an empty one forgets it (sent, or taken out by its writer). */
export function keepBox(key: string, parts: BoxParts, blobs: ReadonlyMap<string, File>, storage: Kept, now: number): void {
  const before = readDraft(storage, key, now)
  if ((before?.text ?? '') !== parts.draft) writeDraft(storage, key, parts.draft, now)
  if (parts.files.length === 0 && parts.replyTo === null) inThisTab.delete(key)
  else inThisTab.set(key, { files: parts.files, replyTo: parts.replyTo, blobs: new Map([...blobs].filter(([file]) => parts.files.some((one) => one.key === file))) })
}

/**
 * The box of one chat, put back when the chat stands on screen and kept as it changes. `personId` null: nobody to keep it for. Answers how its words leave
 * for another chat: forgotten at once, also when this chat goes off the screen with the same press.
 */
export function useKeptBox(personId: string | null, record: { readonly type: string; readonly id: string }, parts: BoxParts, blobs: { readonly current: Map<string, File> }, putBack: (parts: KeptParts) => void): () => void {
  const key = personId ? draftKey(personId, record, 'portal') : null
  const latest = useRef({ parts, putBack })
  latest.current = { parts, putBack }
  /** The chat whose box is put back: only then is it kept, so an empty box never forgets what it had not taken yet. */
  const ready = useRef<string | null>(null)
  useEffect(() => {
    if (!key) return
    const kept = boxKept(key, blobs.current, device(), Date.now())
    if (kept && latest.current.parts.draft === '' && latest.current.parts.files.length === 0) {
      latest.current.putBack(kept)
      latest.current = { ...latest.current, parts: kept } // the box holds it from the next draw on; one that goes before it keeps it all the same
    }
    ready.current = key
    const keepNow = () => keepBox(key, latest.current.parts, blobs.current, device(), Date.now())
    window.addEventListener('pagehide', keepNow)
    return () => {
      window.removeEventListener('pagehide', keepNow)
      keepNow()
      ready.current = null
    }
  }, [key, blobs])
  const { draft, files, replyTo } = parts
  useEffect(() => {
    if (!key) return
    // An emptied box (sent, or taken out) is forgotten at once: a page closed a moment later must not bring back words that went.
    const now = latest.current.parts
    if (ready.current === key && now.draft === '' && now.files.length === 0) return keepBox(key, now, blobs.current, device(), Date.now())
    const id = setTimeout(() => {
      if (ready.current === key) keepBox(key, { draft, files, replyTo }, blobs.current, device(), Date.now())
    }, 400)
    return () => clearTimeout(id)
  }, [key, draft, files, replyTo, blobs])
  return () => {
    latest.current = { ...latest.current, parts: { ...latest.current.parts, draft: '' } }
    if (key) keepBox(key, latest.current.parts, blobs.current, device(), Date.now())
  }
}
