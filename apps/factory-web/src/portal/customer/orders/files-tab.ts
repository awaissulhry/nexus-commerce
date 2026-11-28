import { useCallback, useMemo, useRef, useState } from 'react'
import { isApiError } from '../../../lib/api/errors'
import type { ApiClient } from '../../../lib/api/client'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import type { OrderFilesRead } from '../../../lib/record-thread/files-view/model'
import { announceOrderFile, askOrderFile, completeOrderFile, downloadOrderFilesZip, type PortalFileAsk, type PortalOrderFiles } from './api'
import { saveBytes } from './hooks'

/**
 * owb-po-lm4 (LOOK MATCH; prototype files.js `filesTab('portal', …)`) — the Files tab's sentence and its doors:
 *
 *   answer     "**7 files.** 1 file still waits." · "**1 file to check · 7 files.**" · "**No files yet, and nothing is asked.**" — its tone
 *              red (an ask is late) · blue (a file you asked for arrived: check it) · yellow (a file still waits) · green
 *   groups     the customer's own group words over the read's: Your order · Lines & mockups · Asks (the rest as the read says them)
 *   doors      Add a file… (through the order's own upload route: today's portal.comment + portal.upload, or the read's `may.add`) ·
 *              Ask the factory for a file… (the read's `may.ask`, S1 server lms1) · Download all (the read's `may.zip`: ONE zip, logged)
 *
 * The hook keeps the two windows and the zip for the page (OrderPage mounts it: two lines). Never a person, an office note or a series.
 */

/** The customer's side of the files read that the shared files body does not carry: the asks and what the reader may do. */
export interface PortalFilesSide {
  readonly asks: readonly PortalFileAsk[]
  readonly may: PortalOrderFiles['may'] | null
}

export interface FilesAnswer {
  readonly tone: 'red' | 'blue' | 'yellow' | 'emerald'
  /** Files you asked for that arrived: yours to check. */
  readonly check: number
  /** Asks past their day. */
  readonly late: number
  /** Asks that still wait (open or arrived). */
  readonly open: number
  readonly total: number
}

export function filesAnswerOf(total: number, asks: readonly PortalFileAsk[]): FilesAnswer {
  const check = asks.filter((ask) => ask.state === 'ARRIVED' && ask.from === 'YOU').length
  const late = asks.filter((ask) => ask.state === 'OPEN' && ask.lateDays > 0).length
  const open = asks.length
  return { tone: late > 0 ? 'red' : check > 0 ? 'blue' : open > 0 ? 'yellow' : 'emerald', check, late, open, total }
}

/** The groups the customer reads in its own words (Your order · Lines & mockups · Asks); the read's words for the rest. */
export const PORTAL_GROUP_WORDS = ['ORDER', 'LINES', 'REQUESTS'] as const

export function withGroupWords(read: OrderFilesRead, wordOf: (key: (typeof PORTAL_GROUP_WORDS)[number]) => string): OrderFilesRead {
  return {
    ...read,
    groups: read.groups.map((group) => {
      const key = PORTAL_GROUP_WORDS.find((one) => one === group.key)
      if (!key) return group
      const said = wordOf(key)
      return { ...group, words: { it: said, en: said } }
    }),
  }
}

/** The ask window's problem (a key of `filesTab.askWindow.*`), or null: words 1–120, a due day today or later. */
export function askProblemOf(draft: { readonly words: string; readonly due: string }, today: string): 'needWords' | 'past' | null {
  const words = draft.words.trim()
  if (!words || words.length > 120) return 'needWords'
  if (draft.due && draft.due < today) return 'past'
  return null
}

// ── the windows and the zip (the page mounts this hook; the tab draws its model) ─────────────────────────────────────────────────
export type FilesWindow =
  | { readonly kind: 'add'; readonly fileName: string | null; readonly busy: boolean; readonly problem: 'needFile' | null; readonly failed: boolean }
  | { readonly kind: 'ask'; readonly words: string; readonly due: string; readonly busy: boolean; readonly problem: 'needWords' | 'past' | null; readonly failed: boolean }

export interface FilesActsModel {
  readonly window: FilesWindow | null
  readonly zipping: boolean
  /** The last act's outcome (a key of `filesTab.*`: add.done, askWindow.done, zipFailed), or null. */
  readonly said: string | null
  /** Why a door waits (a preview, offline: words), or null. */
  readonly held: string | null
  readonly may: { readonly add: boolean; readonly ask: boolean; readonly zip: boolean }
}

export interface FilesActs {
  readonly onAddFile: () => void
  readonly onAskFile: () => void
  readonly onDownloadAll: () => void
  readonly onAddPick: (file: File | null) => void
  readonly onAskDraft: (draft: { words?: string; due?: string }) => void
  readonly onWindowSend: () => void
  readonly onWindowClose: () => void
}

/**
 * The Files tab's doors for OrderPage (builder B wires it in lm3):
 *   const filesActs = useFilesTabActs({ api, orderId: id, side: orderFiles.model.portal ?? null, mayUpload: can('portal.upload') && can('portal.comment'), held: preview ? t('held.preview') : offline ? t('held.offline') : null, today, reload: orderFiles.reload })
 *   model: { …, filesActs: filesActs.model } · actions: { …, ...filesActs.actions }
 */
export function useFilesTabActs(input: { api: ApiClient; orderId: string; side: PortalFilesSide | null; mayUpload: boolean; held: string | null; today: string; reload: () => void }): { readonly model: FilesActsModel; readonly actions: FilesActs } {
  const { api, orderId, side, mayUpload, held, today, reload } = input
  const [win, setWin] = useState<FilesWindow | null>(null)
  const [zipping, setZipping] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const picked = useRef<File | null>(null)
  const may = useMemo(() => ({ add: side?.may ? side.may.add : mayUpload, ask: side?.may?.ask === true, zip: side?.may?.zip === true }), [side, mayUpload])

  const send = useCallback(async () => {
    if (!win || win.busy) return
    if (win.kind === 'add') {
      const file = picked.current
      if (!file) return setWin({ ...win, problem: 'needFile' })
      setWin({ ...win, busy: true, problem: null, failed: false })
      try {
        const bytes = await file.arrayBuffer()
        const contentType = file.type || 'application/octet-stream'
        // The order's own upload route (the order's conversation's: portal.comment + portal.upload): the file lands on the order.
        const { file: announced, upload } = await announceOrderFile(api, orderId, { originalName: file.name, contentType, sizeBytes: file.size, sha256: await sha256Hex(bytes) })
        await putToStore(upload, new Blob([bytes], { type: contentType }))
        await completeOrderFile(api, orderId, announced.id)
        picked.current = null
        setWin(null)
        setSaid('add.done')
        reload()
      } catch {
        setWin((current) => (current?.kind === 'add' ? { ...current, busy: false, failed: true } : current))
      }
      return
    }
    const problem = askProblemOf(win, today)
    if (problem) return setWin({ ...win, problem })
    setWin({ ...win, busy: true, problem: null, failed: false })
    try {
      await askOrderFile(api, orderId, { words: win.words.trim(), ...(win.due ? { dueOn: win.due } : {}) })
      setWin(null)
      setSaid('askWindow.done')
      reload()
    } catch (error) {
      setWin((current) => (current?.kind === 'ask' ? { ...current, busy: false, failed: true, problem: isApiError(error) && error.kind === 'invalid' ? 'needWords' : null } : current))
    }
  }, [api, orderId, win, today, reload])

  const actions: FilesActs = {
    onAddFile: () => {
      if (held || !may.add) return
      picked.current = null
      setSaid(null)
      setWin({ kind: 'add', fileName: null, busy: false, problem: null, failed: false })
    },
    onAskFile: () => {
      if (held || !may.ask) return
      setSaid(null)
      setWin({ kind: 'ask', words: '', due: '', busy: false, problem: null, failed: false })
    },
    onDownloadAll: () => {
      if (held || !may.zip || zipping) return
      setZipping(true)
      setSaid(null)
      downloadOrderFilesZip(api, orderId)
        .then(({ bytes, fileName }) => saveBytes(fileName ?? 'files.zip', bytes, 'application/zip'))
        .catch(() => setSaid('zipFailed'))
        .finally(() => setZipping(false))
    },
    onAddPick: (file) => {
      picked.current = file
      setWin((current) => (current?.kind === 'add' ? { ...current, fileName: file?.name ?? null, problem: null } : current))
    },
    onAskDraft: (draft) => setWin((current) => (current?.kind === 'ask' ? { ...current, ...draft, problem: null } : current)),
    onWindowSend: () => void send(),
    onWindowClose: () => setWin((current) => (current?.busy ? current : null)),
  }
  return { model: { window: win, zipping, said, held, may }, actions }
}
