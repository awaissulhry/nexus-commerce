'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../api/client'
import { isApiError, issuePath } from '../../api/errors'
import { readReasons } from '../api'
import type { ReasonOption, Words } from '../model'
import { refusalWordsOf } from '../refusals'
import { createCase, readOfficeDelivered, readPortalDelivered, sendPhoto, sendRowAmount } from './api'
import { draftOwner, keepPhotos, openDrafts, type DraftKeeper } from './keeper'
import { BLANK_DRAFT, draftStands, filesOf, photoRefusal, refreshed, refusedRows, reopened, stepsAfter, unanswered, withFiles, withoutFile, type DeliveredItem, type DraftFile, type NewColumn, type Refusal, type ReturnDraft, type SentSoFar } from './model'
import { sendDraft, type FailedStep } from './send'
import type { NewReturnDoor } from './use-new-return-window'

/**
 * s4 (N29, Q1 = A) — the one draft of "New return or claim" on this screen: read from the browser when the window first opens, kept after
 * every change (the saves stand in line), its photos drawn from their own bytes. Send runs ./send.ts; a case that is made while a photo did
 * not arrive stays here as `draft.sent` with what is left, until it arrived or the person leaves it. While it is made, and while a Send has
 * no answer yet (model.ts `unanswered`), the draft does not change.
 */
export type DeliveredRead = { readonly state: 'reading' | 'failed' } | { readonly state: 'ready'; readonly items: readonly DeliveredItem[] }

export interface ReturnDraftDesk {
  readonly ready: boolean
  /** Where it is kept: on this device; only while this page is open; or the last change could not be kept. */
  readonly kept: 'device' | 'page' | 'failed'
  readonly draft: ReturnDraft
  readonly delivered: DeliveredRead
  readonly reasons: readonly ReasonOption[] | null
  readonly readAgain: () => void
  readonly edit: (change: (draft: ReturnDraft) => ReturnDraft) => void
  /** The photos that were refused, in words' keys; the others are on the row (null: on the whole case). */
  readonly addPhotos: (rowKey: string | null, files: readonly File[]) => Promise<readonly Refusal[]>
  readonly dropPhoto: (fileId: string) => void
  readonly preview: (fileId: string) => string | null
  readonly sending: { readonly done: number; readonly of: number } | null
  readonly failed: readonly FailedStep[]
  /** Why the case was not made. */
  readonly refusal: Words | null
  /** The rows the server refused, with the cell. */
  readonly marked: ReadonlyMap<string, NewColumn>
  /** Photos the draft named that this device does not hold any more: they are out of the draft, and the window names them once. */
  readonly lost: readonly Refusal[]
  /** The case, and how many amounts and photos did not arrive yet; null: no case (`refusal`, or no answer). */
  readonly send: () => Promise<{ readonly sent: SentSoFar; readonly left: number } | null>
  /** "Change the draft" after a Send without an answer: its key goes, so the next Send is a new one (the window warned that the first may have arrived). */
  readonly reopen: () => void
  /** Discard, or leave what did not arrive: the draft and its photos go from this device. */
  readonly discard: () => Promise<void>
}

const NONE: ReadonlyMap<string, NewColumn> = new Map()
const READING: DeliveredRead = { state: 'reading' }

export function useReturnDraft(door: NewReturnDoor, on: boolean): ReturnDraftDesk {
  const { api } = door
  const companyId = door.door === 'office' ? door.companyId : null
  const owner = draftOwner(door.door, door.person, companyId)

  const keeper = useRef<DraftKeeper | null>(null)
  const line = useRef<Promise<unknown>>(Promise.resolve())
  const now = useRef<ReturnDraft>(BLANK_DRAFT)
  const busy = useRef(false)
  const [draft, setDraft] = useState<ReturnDraft>(BLANK_DRAFT)
  const [readyFor, setReadyFor] = useState<string | null>(null)
  const [kept, setKept] = useState<ReturnDraftDesk['kept']>('device')
  const [previews, setPreviews] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [sending, setSending] = useState<ReturnDraftDesk['sending']>(null)
  const [failed, setFailed] = useState<readonly FailedStep[]>([])
  const [refusal, setRefusal] = useState<Words | null>(null)
  const [lost, setLost] = useState<readonly Refusal[]>([])
  const [marked, setMarked] = useState<ReadonlyMap<string, NewColumn>>(NONE)

  /** One write of the keeper after the other; a refused one says so and the next may work again. */
  const write = useCallback((work: (into: DraftKeeper) => Promise<void>): Promise<void> => {
    const turn = line.current.then(async () => {
      const into = keeper.current
      if (!into) return
      try {
        await work(into)
        setKept(into.lasting ? 'device' : 'page')
      } catch {
        setKept('failed')
      }
    })
    line.current = turn
    return turn
  }, [])

  const keep = useCallback(
    (next: ReturnDraft): Promise<void> => {
      now.current = next
      setDraft(next)
      return write((into) => into.save(owner, next))
    },
    [owner, write],
  )

  // ---- the draft from this device, when the window opens for this person ---------------------------------------------------------------
  useEffect(() => {
    if (!on || readyFor === owner) return
    let left = false
    const read = async () => {
      keeper.current ??= await openDrafts()
      const from = keeper.current
      const named = await from.load(owner).catch(() => BLANK_DRAFT)
      const held = await Promise.all(filesOf(named).map(async (file) => ({ file, bytes: await from.bytes(owner, file.id).catch(() => undefined) })))
      if (left) return
      // A browser may throw bytes away: such a photo leaves the draft and is named (one that could not be read now stays).
      const gone = held.flatMap(({ file, bytes }) => (bytes === null ? [file] : []))
      const found = gone.reduce((before, file) => withoutFile(before, file.id), named)
      now.current = found
      setDraft(found)
      setLost(gone.map((file) => ({ key: 'refused.photoNotKept', params: { name: file.name } })))
      setKept(from.lasting ? 'device' : 'page')
      setPreviews(new Map(held.flatMap(({ file, bytes }) => (bytes ? [[file.id, URL.createObjectURL(bytes)] as const] : []))))
      setFailed([])
      setRefusal(null)
      setMarked(NONE)
      setReadyFor(owner)
    }
    void read()
    return () => {
      left = true
    }
  }, [on, owner, readyFor])

  const shown = useRef(previews)
  useEffect(() => {
    shown.current = previews
  }, [previews])
  useEffect(() => () => shown.current.forEach((url) => URL.revokeObjectURL(url)), [])

  // ---- what may come back, and the reasons ------------------------------------------------------------------------------------------------
  const ready = readyFor === owner
  const customerId = door.door === 'office' ? (draft.customer?.id ?? null) : null
  const asks = on && ready && (door.door === 'portal' || customerId !== null)
  const [turn, setTurn] = useState(0)
  const [delivered, setDelivered] = useState<{ readonly of: string | null; readonly read: DeliveredRead }>({ of: null, read: READING })
  const [reasons, setReasons] = useState<readonly ReasonOption[] | null>(null)
  const deliveredOf = `${owner}|${customerId ?? ''}`
  const portal = door.door === 'portal'
  useEffect(() => {
    if (!asks) return
    const stop = new AbortController()
    const read = portal || companyId === null || customerId === null ? readPortalDelivered(api, stop.signal) : readOfficeDelivered(api, companyId, customerId, stop.signal)
    read.then(
      (found) => {
        if (stop.signal.aborted) return
        setDelivered({ of: deliveredOf, read: { state: 'ready', items: found.items } })
        if (found.reasons) setReasons(found.reasons)
        if (!draftStands(now.current) && now.current.rows.length > 0) void keep(refreshed(now.current, found.items))
      },
      () => !stop.signal.aborted && setDelivered({ of: deliveredOf, read: { state: 'failed' } }),
    )
    return () => stop.abort()
  }, [api, asks, companyId, customerId, deliveredOf, keep, portal, turn])
  useEffect(() => {
    if (!on || portal) return
    const stop = new AbortController()
    readReasons(api, 'office', stop.signal).then(
      (found) => !stop.signal.aborted && setReasons(found),
      () => undefined,
    )
    return () => stop.abort()
  }, [api, on, portal, turn])

  // ---- the changes ------------------------------------------------------------------------------------------------------------------------
  const edit = useCallback<ReturnDraftDesk['edit']>(
    (change) => {
      if (busy.current || draftStands(now.current)) return
      const before = now.current
      const after = change(before)
      if (after === before) return
      const stays = new Set(filesOf(after).map((file) => file.id))
      const gone = filesOf(before).flatMap((file) => (stays.has(file.id) ? [] : [file.id]))
      setRefusal(null)
      setMarked((marks) => (marks.size === 0 ? marks : NONE))
      void keep(after)
      if (gone.length === 0) return
      void write((into) => into.dropBytes(owner, gone))
      setPreviews((urls) => {
        gone.forEach((id) => URL.revokeObjectURL(urls.get(id) ?? ''))
        return new Map([...urls].filter(([id]) => stays.has(id)))
      })
    },
    [keep, owner, write],
  )

  const addPhotos = useCallback<ReturnDraftDesk['addPhotos']>(
    async (rowKey, files) => {
      if (busy.current || draftStands(now.current)) return []
      const refused: Refusal[] = []
      const taken: { file: DraftFile; bytes: File }[] = []
      const held = rowKey === null ? now.current.files.length : (now.current.rows.find((row) => row.key === rowKey)?.photos.length ?? 0)
      for (const file of files) {
        const why = photoRefusal(file, held + taken.length)
        if (why) refused.push(why)
        else taken.push({ file: { id: newIdempotencyKey(), name: file.name, type: file.type, size: file.size }, bytes: file })
      }
      if (taken.length === 0) return refused
      // The bytes first: a draft never names a photo this device does not hold.
      const turn = line.current.then(() => (keeper.current ? keepPhotos(keeper.current, owner, taken) : { kept: [], refused: [] }))
      line.current = turn
      const stored = await turn
      // Send went off meanwhile: these photos are not in what was sent, so they are named, never left out in silence.
      if (busy.current || draftStands(now.current)) {
        void write((into) =>
          into.dropBytes(
            owner,
            stored.kept.map(({ file }) => file.id),
          ),
        )
        return [...refused, ...stored.refused, ...stored.kept.map(({ file }): Refusal => ({ key: 'refused.photoNotKept', params: { name: file.name } }))]
      }
      if (stored.kept.length > 0) {
        setPreviews((urls) => new Map([...urls, ...stored.kept.map(({ file, bytes }) => [file.id, URL.createObjectURL(bytes)] as const)]))
        edit((before) =>
          withFiles(
            before,
            rowKey,
            stored.kept.map(({ file }) => file),
          ),
        )
      }
      return [...refused, ...stored.refused]
    },
    [edit, owner, write],
  )

  const reopen = useCallback(() => {
    if (busy.current || !unanswered(now.current)) return
    setRefusal(null)
    void keep(reopened(now.current))
  }, [keep])

  const discard = useCallback(async () => {
    if (busy.current) return
    now.current = BLANK_DRAFT
    setDraft(BLANK_DRAFT)
    setFailed([])
    setRefusal(null)
    setMarked(NONE)
    setLost([])
    setPreviews((urls) => {
      urls.forEach((url) => URL.revokeObjectURL(url))
      return new Map()
    })
    await write((into) => into.clear(owner))
  }, [owner, write])

  // ---- Send ---------------------------------------------------------------------------------------------------------------------------------
  const { seesPrices } = door
  const send = useCallback<ReturnDraftDesk['send']>(async () => {
    if (busy.current) return null
    busy.current = true
    setRefusal(null)
    setMarked(NONE)
    setFailed([])
    setLost([])
    const at = door.door
    // A person who lost the price right since: no amount leaves.
    const start = seesPrices ? now.current : { ...now.current, rows: now.current.rows.map((row) => (row.amount === null ? row : { ...row, amount: null })) }
    const all = filesOf(start).length + start.rows.filter((row) => row.amount !== null).length
    setSending({ done: 0, of: all })
    try {
      const result = await sendDraft(start, {
        door: at,
        companyId,
        create: (body, key) => createCase(api, at, body, key),
        amount: (caseId, lineId, amount) => sendRowAmount(api, at, caseId, lineId, amount),
        file: async (caseId, lineId, file) => {
          const bytes = await keeper.current?.bytes(owner, file.id)
          if (!bytes) throw new Error('the photo is not on this device any more')
          await sendPhoto(api, at, { caseId, lineId, companyId }, file, await bytes.arrayBuffer())
        },
        keep: async (next) => {
          await keep(next)
          if (next.sent) setSending({ done: all - stepsAfter(next).length, of: all })
        },
      })
      setFailed(result.failed)
      busy.current = false
      if (result.failed.length === 0) await discard()
      return { sent: result.sent, left: result.failed.length }
    } catch (error) {
      // Still no answer about the case: the draft says that itself (`unanswered`); a refusal of this try (a new sign-in, a right) is said too.
      if (!unanswered(now.current) || (isApiError(error) && error.status >= 400 && error.status < 500)) setRefusal(refusalWordsOf(error, at))
      if (isApiError(error)) setMarked(refusedRows(error.issues.map((issue) => ({ path: issuePath(issue).replace(/\./g, '/') })), start.rows))
      // Pieces that another return took meanwhile: what may come back is read again.
      if (isApiError(error) && error.kind === 'conflict') setTurn((count) => count + 1)
      return null
    } finally {
      busy.current = false
      setSending(null)
    }
  }, [api, companyId, discard, door.door, keep, owner, seesPrices])

  const deliveredRead = delivered.of === deliveredOf ? delivered.read : READING
  return useMemo<ReturnDraftDesk>(
    () => ({
      ready,
      kept,
      draft,
      delivered: deliveredRead,
      reasons,
      readAgain: () => setTurn((count) => count + 1),
      edit,
      addPhotos,
      dropPhoto: (fileId) => edit((before) => withoutFile(before, fileId)),
      preview: (fileId) => previews.get(fileId) ?? null,
      sending,
      failed,
      refusal,
      marked,
      lost,
      send,
      reopen,
      discard,
    }),
    [addPhotos, deliveredRead, discard, draft, edit, failed, kept, lost, marked, previews, ready, reasons, refusal, reopen, send, sending],
  )
}
