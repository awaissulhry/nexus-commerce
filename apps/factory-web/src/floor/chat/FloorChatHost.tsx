'use client'

import { useCallback, useEffect, useRef } from 'react'
import type { ApiClient } from '../../lib/api/client'
import { gateClosed, postChatMessage, readChatList, readChatMessages, readChatState, uploadChatFile } from './api'
import { phoneMedia, type MediaKeeper } from './media-kept'
import { baselineOf, countNew, needsCount, type Counted } from './model'
import { withFileUp, withMine, withoutWaiting, withStart } from './seen'
import { floorChat } from './store'

/** The list (and the tab's number) is read again this often while the gate is ON and the network is there. */
export const LIST_EVERY_MS = 60_000

/**
 * owr-s5-3 step 2 — the floor chat's host, ONE per floor app (FloorApp mounts it beside the phone head's host): for a signed-in person
 * of the floor (floor.work) it reads the site's gate, and while it is ON: sends the texts that waited on this phone (the same POST,
 * the same clientEventId: one message), reads the list, and counts each chat's new messages since this phone saw it (only the chats
 * with new talk; the count stays on the device). Again every minute, when the network is back, and when the page asks.
 */
export function FloorChatHost({ api, person, on, online, navigate, sessionEnded }: { readonly api: ApiClient; readonly person: string | null; readonly on: boolean; readonly online: boolean; readonly navigate: (path: string) => void; readonly sessionEnded: () => Promise<void> }) {
  const running = useRef(false)

  useEffect(() => floorChat.forPerson(on ? person : null), [on, person])

  useEffect(() => {
    floorChat.navigate = navigate
    return () => {
      if (floorChat.navigate === navigate) floorChat.navigate = null
    }
  }, [navigate])

  const read = useCallback(async () => {
    if (running.current) return
    running.current = true
    try {
      await readAll(api, sessionEnded)
    } finally {
      running.current = false
    }
  }, [api, sessionEnded])

  useEffect(() => {
    if (!on || !person || !online) return
    floorChat.refresh = read
    void read()
    const timer = window.setInterval(() => void read(), LIST_EVERY_MS)
    return () => {
      window.clearInterval(timer)
      if (floorChat.refresh === read) floorChat.refresh = null
    }
  }, [on, person, online, read])

  return null
}

/** The gate, what waits, the list and its counts: one pass. Exported for the tests. */
export async function readAll(api: ApiClient, sessionEnded: () => Promise<void>): Promise<void> {
  const gate = await readChatState(api)
  if (!gate.ok) {
    if (gate.problem.kind === 'signedOut') void sessionEnded()
    return
  }
  if (!gate.value.on) return floorChat.set({ on: false, rows: null })
  floorChat.set({ on: true })
  await sendWaiting(api)
  const list = await readChatList(api)
  if (!list.ok) {
    if (gateClosed(list)) floorChat.set({ on: false, rows: null })
    return
  }
  const rows = list.value.chats
  const book = withStart(floorChat.getSnapshot().book, baselineOf(rows))
  floorChat.keepBook(book)
  const mine = new Set(book.mine)
  const counted: Record<string, Counted> = { ...floorChat.getSnapshot().counted }
  for (const row of rows) {
    const seen = book.seen[row.key]
    if (!row.lastAt || !needsCount(row, seen, counted[row.key])) continue
    const messages = await readChatMessages(api, row.key, seen?.id ?? null)
    if (messages.ok) counted[row.key] = { lastAt: row.lastAt, count: countNew(messages.value.messages, messages.value.more, seen, mine) }
  }
  floorChat.set({ rows, counted })
}

/** No answer that says anything of the message: it waits on. */
const waitsOn = (kind: string): boolean => kind === 'offline' || kind === 'unavailable' || kind === 'signedOut' || kind === 'rateLimited'

/**
 * What was written, photographed or said with no network, oldest first: sent again under its own id; the network gone again stops the round. A photo and a
 * voice message go up first (once: `media.fileId` is kept), then the message with it. `keeper`: where their bytes are.
 */
export async function sendWaiting(api: ApiClient, keeper: MediaKeeper = phoneMedia()): Promise<void> {
  for (const waiting of floorChat.getSnapshot().book.waiting) {
    const { clientEventId, key, media } = waiting
    const over = async (refused: string | null | undefined) => {
      floorChat.keepBook(withoutWaiting(floorChat.getSnapshot().book, clientEventId))
      if (media) await keeper.drop(clientEventId)
      // The server said no (a word that looks like a price, a closed chat): it never goes; its chat says why once.
      if (refused !== undefined) floorChat.set({ refused: [...floorChat.getSnapshot().refused, { key, text: waiting.text, code: refused }] })
    }
    let fileId = media?.fileId
    if (media && !fileId) {
      const blob = await keeper.get(clientEventId)
      if (!blob) {
        await over('GONE_FROM_PHONE')
        continue
      }
      const up = await uploadChatFile(api, key, blob, media.name, media.seconds ?? undefined)
      if (!up.ok) {
        if (waitsOn(up.problem.kind)) return
        await over(up.problem.kind === 'refused' ? up.problem.code : null)
        continue
      }
      fileId = up.value.fileId
      floorChat.keepBook(withFileUp(floorChat.getSnapshot().book, clientEventId, fileId))
    }
    const answer = await postChatMessage(api, key, {
      clientEventId,
      ...(waiting.text ? { text: waiting.text } : {}),
      ...(fileId ? { fileIds: [fileId] } : {}),
      ...(waiting.mention ? { mention: waiting.mention } : {}),
      ...(waiting.floorKind ? { floorKind: waiting.floorKind } : {}),
      ...(waiting.replyTo ? { replyToMessageId: waiting.replyTo.id } : {}),
      occurredAt: waiting.at,
    })
    if (!answer.ok && waitsOn(answer.problem.kind)) return
    if (answer.ok) {
      floorChat.keepBook(withMine(floorChat.getSnapshot().book, answer.value.messageId))
      await over(undefined)
      continue
    }
    await over(answer.problem.kind === 'refused' ? answer.problem.code : null)
  }
}
