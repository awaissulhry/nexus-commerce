import { useCallback, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import type { OrderFilesRead } from '../../../lib/record-thread/files-view/model'
import { announcePortalOrderFile, completePortalOrderFile, downloadOrderFilesZip, type PortalFileAsk, type PortalOrderFiles } from './api'
import { saveBytes } from './hooks'

/**
 * owb-po-lm4 (LOOK MATCH; prototype files.js `filesTab('portal', …)`) — the Files tab's sentence and its doors:
 *
 *   answer     "**7 files.** 1 file still waits." · "**1 file to check · 7 files.**" · "**No files yet, and nothing is asked.**" — its tone
 *              red (an ask is late) · blue (a file you asked for arrived: check it) · yellow (a file still waits) · green
 *   groups     the customer's own group words over the read's: Your order · Lines & mockups · Asks (the rest as the read says them)
 *   doors      Add a file… (the read's `may.add`: POST …/files on the order or one of its lines, S1 server owb-po-lms1) · Download all (the
 *              read's `may.zip`: ONE zip, logged). "Ask the factory for a file…" is NOT built on the server (no place for a customer's ask
 *              without a schema change): its door is not drawn.
 *
 * The hook keeps the add window and the zip for the page (OrderPage mounts it: two lines). Never a person, an office note or a series.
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

// ── the add window and the zip (the page mounts this hook; the tab draws its model) ──────────────────────────────────────────────────
/** "Add a file": the file chosen, where it belongs (your order or one of its lines). */
export interface AddWindow {
  readonly fileName: string | null
  readonly group: 'ORDER' | 'LINES'
  readonly lineId: string | null
  readonly busy: boolean
  readonly problem: 'needFile' | 'needLine' | null
  readonly failed: boolean
}

/** What the add window still needs (a key of `filesTab.add.*`), or null: a file, and the line when it goes on a line. */
export function addProblemOf(window: Pick<AddWindow, 'fileName' | 'group' | 'lineId'>): 'needFile' | 'needLine' | null {
  if (!window.fileName) return 'needFile'
  if (window.group === 'LINES' && !window.lineId) return 'needLine'
  return null
}

export interface FilesActsModel {
  readonly window: AddWindow | null
  readonly zipping: boolean
  /** The last act's outcome (a key of `filesTab.*`: add.done, zipFailed), or null. */
  readonly said: string | null
  /** Why a door waits (a preview, offline: words), or null. */
  readonly held: string | null
  readonly may: { readonly add: boolean; readonly zip: boolean }
}

export interface FilesActs {
  readonly onAddFile: () => void
  readonly onDownloadAll: () => void
  readonly onAddPick: (file: File | null) => void
  readonly onAddPlace: (place: { group: 'ORDER' | 'LINES'; lineId: string | null }) => void
  readonly onWindowSend: () => void
  readonly onWindowClose: () => void
}

/**
 * The Files tab's doors for OrderPage (builder B wires it in lm3):
 *   const filesActs = useFilesTabActs({ api, orderId: id, side: orderFiles.model.portal ?? null, held: preview ? t('held.preview') : offline ? t('held.offline') : null, reload: orderFiles.reload })
 *   model: { …, filesActs: filesActs.model } · actions: { …, ...filesActs.actions }
 */
export function useFilesTabActs(input: { api: ApiClient; orderId: string; side: PortalFilesSide | null; held: string | null; reload: () => void }): { readonly model: FilesActsModel; readonly actions: FilesActs } {
  const { api, orderId, side, held, reload } = input
  const [win, setWin] = useState<AddWindow | null>(null)
  const [zipping, setZipping] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const picked = useRef<File | null>(null)
  const may = useMemo(() => ({ add: side?.may?.add === true, zip: side?.may?.zip === true }), [side])

  const send = useCallback(async () => {
    if (!win || win.busy) return
    const file = picked.current
    const problem = addProblemOf(win)
    if (problem || !file) return setWin({ ...win, problem: problem ?? 'needFile' })
    setWin({ ...win, busy: true, problem: null, failed: false })
    try {
      const bytes = await file.arrayBuffer()
      const contentType = file.type || 'application/octet-stream'
      const { file: announced, upload } = await announcePortalOrderFile(api, orderId, { originalName: file.name, contentType, sizeBytes: file.size, sha256: await sha256Hex(bytes), group: win.group, ...(win.group === 'LINES' && win.lineId ? { lineId: win.lineId } : {}) })
      await putToStore(upload, new Blob([bytes], { type: contentType }))
      await completePortalOrderFile(api, orderId, announced.id)
      picked.current = null
      setWin(null)
      setSaid('add.done')
      reload()
    } catch {
      setWin((current) => (current ? { ...current, busy: false, failed: true } : current))
    }
  }, [api, orderId, win, reload])

  const actions: FilesActs = {
    onAddFile: () => {
      if (held || !may.add) return
      picked.current = null
      setSaid(null)
      setWin({ fileName: null, group: 'ORDER', lineId: null, busy: false, problem: null, failed: false })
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
      setWin((current) => (current ? { ...current, fileName: file?.name ?? null, problem: null } : current))
    },
    onAddPlace: (place) => setWin((current) => (current ? { ...current, group: place.group, lineId: place.group === 'LINES' ? place.lineId : null, problem: null } : current)),
    onWindowSend: () => void send(),
    onWindowClose: () => setWin((current) => (current?.busy ? current : null)),
  }
  return { model: { window: win, zipping, said, held, may }, actions }
}
