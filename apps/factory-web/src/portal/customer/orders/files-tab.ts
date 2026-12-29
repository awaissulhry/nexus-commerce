import { useCallback, useMemo, useRef, useState } from 'react'
import { askTwice } from '../../../lib/api/sure'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import type { OrderFilesRead } from '../../../lib/record-thread/files-view/model'
import { uploadTurns } from '../../../lib/record-thread/files-view/upload-turns' // s3-files
import { acceptFileAsk, announcePortalOrderFile, askFactoryForFile, askFileAgain, ASK_AGAIN_WHY_MAX, completePortalOrderFile, downloadOrderFilesZip, withdrawFileAsk, type PortalFileAsk, type PortalOrderFiles } from './api'
import { saveBytes } from './hooks'
import { foundOf, sendDesign, type DesignOutcome } from './line-design'
import type { PortalTasksValue } from '../../shell/PortalShell' // PR-20: the frame's ONE window for a request asked for by hand

/**
 * owb-po-lm4 (LOOK MATCH; prototype files.js `filesTab('portal', …)`) — the Files tab's sentence and its doors:
 *
 *   answer     "**7 files.** 1 file still waits." · "**1 file to check · 7 files.**" · "**No files yet, and nothing is asked.**" — its tone
 *              red (an ask is late) · blue (a file you asked for arrived: check it) · yellow (a file still waits) · green
 *   groups     the customer's own group words over the read's: Your order · Lines & mockups · Asks (the rest as the read says them)
 *   doors      Add a file… (the read's `may.add`: POST …/files on the order or one of its lines, S1 server owb-po-lms1) · Download all (the
 *              read's `may.zip`: ONE zip, logged) · owr-s2-12 P10: "Ask the factory for a file…" (the read's `may.ask`; the server's
 *              owr-s2-2 customer-file-asks: Which file? · Due day; "Cancel this ask" on your own open one).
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

export function filesAnswerOf(total: number, asks: readonly PortalFileAsk[], waitingLines = 0): FilesAnswer {
  const check = asks.filter((ask) => ask.state === 'ARRIVED' && ask.from === 'YOU').length
  const late = asks.filter((ask) => ask.state === 'OPEN' && ask.lateDays > 0).length
  // owr-s1-p3 (FINISH PORTAL H6; P/files.js:41 `open = asks.length + waits.length`): a line that waits for its mockup waits too.
  const open = asks.length + waitingLines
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
/** "Add a file": the file chosen, its name (owr-s2-13), where it belongs (your order or one of its lines). */
export interface AddWindow {
  readonly fileName: string | null
  /** owr-s2-13 (walk 62 on the portal; prototype files.js `fadd` "Its name"): the name the file gets — filled with the file's own name. */
  readonly name: string
  readonly group: 'ORDER' | 'LINES'
  readonly lineId: string | null
  readonly busy: boolean
  readonly problem: 'needFile' | 'needLine' | 'password' | 'type' | null
  readonly failed: boolean
  /** owr-s1-p3 (FINISH PORTAL H6; P/files.js:31 "Attach a mockup"): the file is the line's mockup (ARTWORK on the server). */
  readonly mockup?: boolean
  /** The server's own sentence why the design does not go on the line (the order is closed …). */
  readonly refused?: string | null
  /** `failed`: why a design is not on the line, or that nobody knows (words of `filesTab.design.*`). */
  readonly why?: 'again' | 'unsure' | 'going' | 'bad' | 'no'
}

/** What the add window still needs (a key of `filesTab.add.*`), or null: a file, and the line when it goes on a line. */
export function addProblemOf(window: Pick<AddWindow, 'fileName' | 'group' | 'lineId'>): 'needFile' | 'needLine' | null {
  if (!window.fileName) return 'needFile'
  if (window.group === 'LINES' && !window.lineId) return 'needLine'
  return null
}

/** owr-s2-12 P10 ("Ask the factory for a file"): which file (the words), the due day (if you want). */
export interface AskWindow {
  readonly what: string
  readonly dueOn: string
  readonly busy: boolean
  readonly problem: 'needWhat' | null
  readonly failed: boolean
}
/** owr-s2-17 (P/files.js `fask|<order>|<ask>`, round 37 W2-43): "Ask again" — the arrived ask, why (1–200), its state. */
export interface AgainWindow {
  readonly ask: PortalFileAsk
  readonly why: string
  readonly busy: boolean
  readonly problem: 'needWhy' | null
  readonly failed: boolean
}
/** owr-s2-17: "Accept" and "Ask again…" are the asker's: the customer's OWN ask (from YOU) that ARRIVED, with its version, for who may add files. */
export const mayAnswerAsk = (ask: PortalFileAsk, may: { readonly ask?: boolean }, held: string | null): boolean => ask.from === 'YOU' && ask.state === 'ARRIVED' && ask.version !== undefined && may.ask === true && held === null

/**
 * PR-20: the factory's open asks to you whose file the frame's window sends here — an UPLOAD_DOCUMENT the office asked for by hand on the
 * order (the ask's id is its request's: portal-orders/files.ts), found in the frame's list as one this person closes (`askAct` 'UPLOAD').
 */
export const uploadForOf = (asks: readonly PortalFileAsk[], askAct: (taskId: string) => string | null): string[] => asks.filter((ask) => ask.from === 'FACTORY' && ask.state === 'OPEN' && askAct(ask.id) === 'UPLOAD').map((ask) => ask.id)

/** The ask's words: 1–200 (the server's limit). */
export const ASK_WHAT_MAX = 200
export const askProblemOf = (window: Pick<AskWindow, 'what'>): 'needWhat' | null => (window.what.trim() === '' ? 'needWhat' : null)

/** owr-s2-13: "Its name" — at most 120 (the design's field). */
export const ADD_NAME_MAX = 120
/** The name the chosen file gets: "Its name" trimmed (its extension kept when the typed name has none); empty: the file's own name. */
export function addNameOf(typed: string, file: { readonly name: string }): string {
  const name = typed.trim().slice(0, ADD_NAME_MAX)
  if (!name) return file.name
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(file.name)?.[0] ?? ''
  return ext && !/\.[A-Za-z0-9]{1,8}$/.test(name) ? `${name}${ext}` : name
}

/** s3-files: what the last act's outcome (`said`) is — one that failed, or a file that still waits, stays as a line until the next act; one that worked is a short message (a toast). */
export const saidStays = (said: string): boolean => /(failed|waits)$/i.test(said)

/** s3-files: what adding files came to — how many are on the order; by name: those not added, those the virus check still holds. */
export interface AddOutcome {
  readonly added: number
  readonly failed: readonly string[]
  readonly waits: readonly string[]
}

/** Each file in turn; one that fails never stops the others. On the order is only what the store says is AVAILABLE (else the virus check holds it). */
export async function addEach(files: readonly File[], add: (file: File) => Promise<{ readonly status: string }>): Promise<AddOutcome> {
  let added = 0
  const failed: string[] = []
  const waits: string[] = []
  for (const file of files) {
    try {
      if ((await add(file)).status === 'AVAILABLE') added += 1
      else waits.push(file.name)
    } catch {
      failed.push(file.name)
    }
  }
  return { added, failed, waits }
}

/** The outcome's key of `filesTab.*`: every file is on the order, or one failed, or one waits. */
export const addSaidKey = (outcome: AddOutcome): 'add.done' | 'add.failed' | 'add.waits' => (outcome.failed.length > 0 ? 'add.failed' : outcome.waits.length > 0 ? 'add.waits' : 'add.done')

/** The sentences (keys of `filesTab.*`): "1 file was not added: X.pdf." · "Y.pdf waits for the virus check." · "The others are on the order." */
export function addSaidOf(outcome: AddOutcome): readonly { readonly key: string; readonly params: Readonly<Record<string, string | number>> }[] {
  const { added, failed, waits } = outcome
  return [
    ...(failed.length > 0 ? [{ key: 'add.notAdded', params: { count: failed.length, names: failed.join(', ') } }] : []),
    ...(waits.length > 0 ? [{ key: 'add.waits', params: { count: waits.length, names: waits.join(', ') } }] : []),
    ...(added > 0 && failed.length + waits.length > 0 ? [{ key: 'add.others', params: { count: added } }] : []),
  ]
}

export interface FilesActsModel {
  readonly window: AddWindow | null
  /** This person may add files, and none can come from outside now: the tab says it in the place of the doors. */
  readonly closed?: boolean
  /** owr-s2-12 P10: the ask window, or null. */
  readonly askWindow?: AskWindow | null
  /** owr-s2-12 P10: the asks being cancelled now. */
  readonly withdrawing?: readonly string[]
  /** owr-s2-17: the "Ask again" window, or null; the asks being accepted now. */
  readonly againWindow?: AgainWindow | null
  readonly accepting?: readonly string[]
  readonly zipping: boolean
  /** s3-files (N31): files dropped, pasted or chosen are being added (at once, nothing to fill in). */
  readonly adding?: boolean
  /** The last act's outcome (a key of `filesTab.*`: add.done, zipFailed), or null. */
  readonly said: string | null
  /** s3-files: what adding files came to, when `said` is of an add (the files by name). */
  readonly addOutcome?: AddOutcome | null
  /** Why a door waits (a preview, offline: words), or null. */
  readonly held: string | null
  readonly may: { readonly add: boolean; readonly zip: boolean; /** owr-s2-12 P10: the read's `may.ask` (portal.upload). */ readonly ask?: boolean }
  /**
   * PR-20 (prototype files.js askRow: "Upload for this ask…" on an open ask to you): the factory's open asks whose file you may send here —
   * the frame's window (PR-16's) sends it on the order with one message, then the ask is done and leaves Waiting for files. Absent: none.
   */
  readonly uploadFor?: readonly string[]
}

export interface FilesActs {
  readonly onAddFile: () => void
  /** s3-files: the outcome was said as a toast — it is forgotten (the tab drawn again does not say it again). */
  readonly onFilesSaid?: () => void
  /** s3-files (N31; picture 15): files dropped, pasted or chosen — each goes at once on your order (nothing to fill in). */
  readonly onAddFiles?: (files: File[]) => void
  readonly onDownloadAll: () => void
  readonly onAddPick: (file: File | null) => void
  /** owr-s1-p3 (FINISH PORTAL H6): "Attach a mockup" on a line that waits — the add window, set to that line, the file its mockup. null: the line is chosen in the window. */
  readonly onAttachMockup?: (lineId: string | null) => void
  /** A design on this line from its own menu: the file goes at once, with nothing to fill in. */
  readonly onDesignNow?: (lineId: string, file: File) => Promise<DesignOutcome>
  /** A design for this line is on its way, or the order is not read again since: no second one now. */
  readonly designGoes?: (lineId: string) => boolean
  readonly onAddPlace: (place: { group: 'ORDER' | 'LINES'; lineId: string | null }) => void
  /** owr-s2-13: "Its name" typed. */
  readonly onAddName?: (name: string) => void
  readonly onWindowSend: () => void
  readonly onWindowClose: () => void
  /** owr-s2-12 P10: "Ask the factory for a file…" and its window; "Cancel this ask" on your own open ask. */
  readonly onAskFile?: () => void
  readonly onAskWhat?: (what: string) => void
  readonly onAskDue?: (day: string) => void
  readonly onAskSend?: () => void
  readonly onAskClose?: () => void
  readonly onWithdrawAsk?: (ask: PortalFileAsk) => void
  /** owr-s2-17 (owr-s2-9b): "Accept" and "Ask again…" on your own arrived ask; the window's why, send and close. */
  readonly onAcceptAsk?: (ask: PortalFileAsk) => void
  readonly onAskAgain?: (ask: PortalFileAsk) => void
  readonly onAgainWhy?: (why: string) => void
  readonly onAgainSend?: () => void
  readonly onAgainClose?: () => void
  /** PR-20: "Upload for this ask…" on the factory's open ask (`uploadFor`): the frame's window for it. */
  readonly onUploadForAsk?: (ask: PortalFileAsk) => void
}

/** Where a file goes: your order, or one of its lines. */
export interface AddPlace {
  readonly group: 'ORDER' | 'LINES'
  readonly lineId: string | null
  /** owr-s1-p4: the line's mockup. */
  readonly mockup?: boolean
}

/**
 * owr-portal-fb (PORTAL.md H8; P/files.js:23-45 on a Draft / Sent order): where the doors write when the record is not a confirmed order —
 * a Draft / Sent order's own routes (RequestOrderPage: its file asks, its draft files, its zip; `zip` null: no Download all). Absent: the
 * confirmed order's (as before).
 */
export interface FilesTabPort {
  readonly ask: (body: { what: string; dueOn?: string }, idempotencyKey: string) => Promise<unknown>
  /** s3-files: the answer's status (AVAILABLE: on the order; else the virus check holds it). */
  readonly add: (file: File, place: AddPlace, name: string) => Promise<{ readonly status: string; readonly id?: string; readonly held?: boolean | undefined }>
  readonly zip: (() => Promise<{ bytes: Uint8Array; fileName: string | null }>) | null
}

/** The window with another place for the file. A design stays one whatever product is chosen for it; a file for the whole order is none. */
export const placedIn = (window: AddWindow, place: { readonly group: 'ORDER' | 'LINES'; readonly lineId: string | null }): AddWindow => ({
  ...window,
  group: place.group,
  lineId: place.group === 'LINES' ? place.lineId : null,
  problem: null,
  mockup: window.mockup === true && place.group === 'LINES',
})

/**
 * The Files tab's doors for OrderPage (builder B wires it in lm3):
 *   const filesActs = useFilesTabActs({ api, orderId: id, side: orderFiles.model.portal ?? null, held: preview ? t('held.preview') : offline ? t('held.offline') : null, reload: orderFiles.reload })
 *   model: { …, filesActs: filesActs.model } · actions: { …, ...filesActs.actions }
 */
export function useFilesTabActs(input: {
  api: ApiClient
  orderId: string
  side: PortalFilesSide | null
  held: string | null
  /** The session's `filesOpen`: false = no file can come from outside now. */
  filesOpen?: boolean
  reload: () => void
  port?: FilesTabPort | null
  /** PR-20: the frame's task list — which of the factory's asks its window sends a file for (the ask's id is its request's). */
  asked?: Pick<PortalTasksValue, 'askAct' | 'onAsk'> | null
  /** A design is on its line: the page says so, with its Undo, and reads the order again (./line-design.ts useDesignSaid). */
  onDesign: (lineId: string, outcome: Extract<DesignOutcome, { readonly state: 'on' | 'held' }>) => unknown
  /** The design that is on this line now, read anew: asked when nobody knows whether one arrived. */
  designOn?: (lineId: string) => Promise<string | null>
}): { readonly model: FilesActsModel; readonly actions: FilesActs } {
  const { api, orderId, side, held, reload } = input
  const port = input.port ?? null
  const asked = input.asked ?? null
  const uploadFor = uploadForOf(side?.asks ?? [], (id) => asked?.askAct?.(id) ?? null)
  const [win, setWin] = useState<AddWindow | null>(null)
  const [zipping, setZipping] = useState(false)
  const [spoken, setSpoken] = useState<{ readonly said: string | null; readonly outcome: AddOutcome | null }>({ said: null, outcome: null })
  const setSaid = useCallback((said: string | null, outcome: AddOutcome | null = null) => setSpoken({ said, outcome }), [])
  const picked = useRef<File | null>(null)
  const closed = side?.may?.add === true && input.filesOpen === false
  const may = useMemo(() => ({ add: side?.may?.add === true && !closed, zip: side?.may?.zip === true, ask: side?.may?.ask === true }), [side, closed])
  const [askWin, setAskWin] = useState<AskWindow | null>(null)
  const [withdrawing, setWithdrawing] = useState<readonly string[]>([])
  const askKey = useRef<string | null>(null)
  const [againWin, setAgainWin] = useState<AgainWindow | null>(null)
  const [accepting, setAccepting] = useState<readonly string[]>([])
  const againKey = useRef<string | null>(null)

  // owr-s2-17 (owr-s2-9b): "Ask again" goes once (one key per window); the earlier file stays as a version, the next round is OPEN.
  const sendAgain = useCallback(async () => {
    if (!againWin || againWin.busy || againWin.ask.version === undefined) return
    const why = againWin.why.trim().slice(0, ASK_AGAIN_WHY_MAX)
    if (!why) return setAgainWin({ ...againWin, problem: 'needWhy' })
    setAgainWin({ ...againWin, busy: true, problem: null, failed: false })
    againKey.current ??= newIdempotencyKey()
    try {
      await askFileAgain(api, againWin.ask.id, { version: againWin.ask.version, why }, againKey.current)
      againKey.current = null
      setAgainWin(null)
      setSaid('ask.againDone')
      reload()
    } catch {
      setAgainWin((current) => (current ? { ...current, busy: false, failed: true } : current))
    }
  }, [api, againWin, reload])

  // owr-s2-12 P10: the ask goes once (one key per window), then the files read lists it in Waiting for files.
  const sendAsk = useCallback(async () => {
    if (!askWin || askWin.busy) return
    const problem = askProblemOf(askWin)
    if (problem) return setAskWin({ ...askWin, problem })
    setAskWin({ ...askWin, busy: true, problem: null, failed: false })
    askKey.current ??= newIdempotencyKey()
    try {
      const body = { what: askWin.what.trim().slice(0, ASK_WHAT_MAX), ...(askWin.dueOn ? { dueOn: askWin.dueOn } : {}) }
      await (port ? port.ask(body, askKey.current) : askFactoryForFile(api, orderId, body, askKey.current))
      askKey.current = null
      setAskWin(null)
      setSaid('ask.done')
      reload()
    } catch {
      setAskWin((current) => (current ? { ...current, busy: false, failed: true } : current))
    }
  }, [api, orderId, askWin, reload, port])

  // One file on the order (or a Draft / Sent order's own way: `port`): announced, its bytes PUT, completed — the answer says whether it is
  // there (AVAILABLE) or the virus check holds it.
  const addOne = useCallback(
    async (file: File, place: AddPlace, name: string): Promise<{ readonly status: string; readonly id?: string; readonly held?: boolean | undefined }> => {
      if (port) return port.add(file, place, name)
      const bytes = await file.arrayBuffer()
      const contentType = file.type || 'application/octet-stream'
      const { file: announced, upload } = await announcePortalOrderFile(api, orderId, { originalName: name, contentType, sizeBytes: file.size, sha256: await sha256Hex(bytes), group: place.group, ...(place.group === 'LINES' && place.lineId ? { lineId: place.lineId } : {}), ...(place.mockup ? { mockup: true } : {}) /* owr-s1-p3 */ })
      await putToStore(upload, new Blob([bytes], { type: contentType }))
      return askTwice((key) => completePortalOrderFile(api, orderId, announced.id, key), announced.id)
    },
    [api, orderId, port],
  )

  // s3-files (N31): files dropped, pasted or chosen — each on your order at once, under its own name; more that come while they go wait
  // their turn. Which were not added, and which wait for the virus check, is said by name.
  const [adding, setAdding] = useState(false)
  const [turns] = useState(() => uploadTurns<() => Promise<AddOutcome>>())
  const addNow = useCallback(
    async (files: readonly File[]) => {
      if (held || !may.add || files.length === 0) return
      const turn = () => addEach(files, (file) => addOne(file, { group: 'ORDER', lineId: null }, file.name))
      if (turns.join(turn)) return
      setAdding(true)
      setSaid(null)
      let outcome: AddOutcome = { added: 0, failed: [], waits: [] }
      await turns.run(turn, async (next) => {
        const part = await next()
        outcome = { added: outcome.added + part.added, failed: [...outcome.failed, ...part.failed], waits: [...outcome.waits, ...part.waits] }
      })
      setAdding(false)
      setSaid(addSaidKey(outcome), outcome)
      reload()
    },
    [held, may.add, turns, addOne, setSaid, reload],
  )

  // A design on one line: from the line's menu or from the window, sent the same way and said the same way.
  const { onDesign, designOn } = input
  const going = useRef(new Set<string>())
  const designNow = useCallback(
    async (lineId: string, file: File, name?: string): Promise<DesignOutcome> => {
      if (held || !may.add) return { state: 'no', why: held ? { words: held } : { key: 'no' } }
      if (going.current.has(lineId)) return { state: 'no', why: { key: 'going' } }
      going.current.add(lineId)
      try {
        const sent = await sendDesign(file, lineId, addOne, name)
        // Its answer was lost: the order itself says whether THIS design is there (a colleague may have put one on the line meanwhile).
        const outcome = 'lost' in sent ? foundOf(sent, designOn ? await designOn(lineId).then((fileId) => ({ fileId }), () => null) : null) : sent
        if (outcome.state !== 'no') await onDesign(lineId, outcome)
        return outcome
      } finally {
        going.current.delete(lineId)
      }
    },
    [held, may.add, addOne, onDesign, designOn],
  )

  const send = useCallback(async () => {
    if (!win || win.busy) return
    const file = picked.current
    const problem = addProblemOf(win)
    if (problem || !file) return setWin({ ...win, problem: problem ?? 'needFile' })
    setWin({ ...win, busy: true, problem: null, failed: false, refused: null })
    if (win.mockup && win.group === 'LINES' && win.lineId) {
      const outcome = await designNow(win.lineId, file, addNameOf(win.name, file))
      if (outcome.state !== 'no') {
        picked.current = null
        return setWin(null)
      }
      const { why } = outcome
      return setWin((current) =>
        current ? { ...current, busy: false, ...('words' in why ? { refused: why.words } : why.key === 'type' || why.key === 'password' ? { problem: why.key } : { failed: true, why: why.key }) } : current,
      )
    }
    try {
      const name = addNameOf(win.name, file) // owr-s2-13: "Its name"
      const done = await addOne(file, { group: win.group, lineId: win.group === 'LINES' ? win.lineId : null }, name)
      const outcome: AddOutcome = done.status === 'AVAILABLE' ? { added: 1, failed: [], waits: [] } : { added: 0, failed: [], waits: [name] }
      picked.current = null
      setWin(null)
      setSaid(addSaidKey(outcome), outcome)
      reload()
    } catch {
      setWin((current) => (current ? { ...current, busy: false, failed: true } : current))
    }
  }, [win, addOne, designNow, setSaid, reload])

  const actions: FilesActs = {
    onFilesSaid: () => setSaid(null),
    onAddFiles: (files) => void addNow(files),
    onAddFile: () => {
      if (held || !may.add) return
      picked.current = null
      setSaid(null)
      setWin({ fileName: null, name: '', group: 'ORDER', lineId: null, busy: false, problem: null, failed: false })
    },
    // owr-s1-p3 (FINISH PORTAL H6): the same window, set to the line; the file goes as its mockup (moving it to another place drops that).
    onAttachMockup: (lineId) => {
      if (held || !may.add) return
      picked.current = null
      setSaid(null)
      setWin({ fileName: null, name: '', group: 'LINES', lineId, busy: false, problem: null, failed: false, mockup: true })
    },
    onDesignNow: (lineId, file) => designNow(lineId, file),
    designGoes: (lineId) => going.current.has(lineId),
    onDownloadAll: () => {
      const zip = port ? port.zip : () => downloadOrderFilesZip(api, orderId)
      if (held || !may.zip || zipping || !zip) return
      setZipping(true)
      setSaid(null)
      zip()
        .then(({ bytes, fileName }) => saveBytes(fileName ?? 'files.zip', bytes, 'application/zip'))
        .catch(() => setSaid('zipFailed'))
        .finally(() => setZipping(false))
    },
    onAddPick: (file) => {
      picked.current = file
      setWin((current) => (current ? { ...current, fileName: file?.name ?? null, name: file?.name ?? '', problem: null } : current))
    },
    onAddName: (name) => setWin((current) => (current && !current.busy ? { ...current, name } : current)),
    onAddPlace: (place) => setWin((current) => (current ? placedIn(current, place) : current)),
    onWindowSend: () => void send(),
    onWindowClose: () => setWin((current) => (current?.busy ? current : null)),
    onAskFile: () => {
      if (held || !may.ask) return
      askKey.current = null
      setSaid(null)
      setAskWin({ what: '', dueOn: '', busy: false, problem: null, failed: false })
    },
    onAskWhat: (what) => setAskWin((current) => (current ? { ...current, what, problem: null } : current)),
    onAskDue: (dueOn) => setAskWin((current) => (current ? { ...current, dueOn } : current)),
    onAskSend: () => void sendAsk(),
    onAskClose: () => setAskWin((current) => (current?.busy ? current : null)),
    onWithdrawAsk: (ask) => {
      if (held || ask.version === undefined || withdrawing.includes(ask.id)) return
      setWithdrawing((ids) => [...ids, ask.id])
      setSaid(null)
      withdrawFileAsk(api, ask.id, { version: ask.version })
        .then(() => {
          setSaid('ask.cancelled')
          reload()
        })
        .catch(() => setSaid('ask.cancelFailed'))
        .finally(() => setWithdrawing((ids) => ids.filter((id) => id !== ask.id)))
    },
    onAcceptAsk: (ask) => {
      if (!mayAnswerAsk(ask, may, held) || accepting.includes(ask.id)) return
      setAccepting((ids) => [...ids, ask.id])
      setSaid(null)
      acceptFileAsk(api, ask.id, { version: ask.version! })
        .then(() => {
          setSaid('ask.accepted')
          reload()
        })
        .catch(() => setSaid('ask.acceptFailed'))
        .finally(() => setAccepting((ids) => ids.filter((id) => id !== ask.id)))
    },
    onAskAgain: (ask) => {
      if (!mayAnswerAsk(ask, may, held)) return
      againKey.current = null
      setSaid(null)
      setAgainWin({ ask, why: '', busy: false, problem: null, failed: false })
    },
    onAgainWhy: (why) => setAgainWin((current) => (current && !current.busy ? { ...current, why, problem: null } : current)),
    onAgainSend: () => void sendAgain(),
    onAgainClose: () => setAgainWin((current) => (current?.busy ? current : null)),
    // PR-20: the factory's open ask — its file through the frame's window (PR-16's), then the ask is done; the tab reads again after.
    onUploadForAsk: (ask) => {
      if (held || !uploadFor.includes(ask.id) || !asked?.onAsk) return
      setSaid(null)
      asked.onAsk(ask.id, reload)
    },
  }
  return { model: { window: win, askWindow: askWin, withdrawing, againWindow: againWin, accepting, zipping, adding, said: spoken.said, addOutcome: spoken.outcome, held, may, closed, uploadFor }, actions }
}
