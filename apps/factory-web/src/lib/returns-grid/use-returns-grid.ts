'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../api/client'
import { isApiError } from '../api/errors'
import {
  amountRequest,
  NO_PICTURES,
  officeSheetOf,
  photoActRequest,
  photoIdsIn,
  photoOrderRequest,
  PICTURES_MAX,
  picturesLacking,
  picturesWanted,
  portalSheetOf,
  readHistory,
  readOfficeGrid,
  readPhoto,
  readPhotoList,
  readPhotoToSave,
  readPictures,
  readPortalGrid,
  readReasons,
  requestText,
  rowIn,
  rowRequest,
  sendAmount,
  sendPhotoAct,
  sendPhotoOrder,
  sendRow,
  uploadPhoto,
  versionIn,
  withMoney,
  withPhotoOrder,
  type AmountAct,
  type Grid,
  type GridRow,
  type GridTerms,
  type MoneyCell,
  type OfficeCan,
  type OfficeGrid,
  type Pictures,
  type PortalGrid,
  type RowAct,
  type Small,
  type WriteRequest,
} from './api'
import { lineKey, type ActAnswer, type Door, type PhotoAdded, type PhotosAt, type ReasonOption, type ReturnsActs, type RowAt, type RowChange, type SheetCase, type SheetLine, type SheetRead, type Tab } from './model'
import { photoTypeOf } from './new/model'
import { CHANGED_MEANWHILE, CHANGED_NOT_READ, isStaleVersion, needsReading, refusalWordsOf, type WriteKind } from './refusals'

/**
 * s4 (N28 · N30) — the returns sheet's ONE read and its ONE writer, both doors (after lib/prices-sheet/use-prices-read.ts).
 *
 * THE READ: at once on the first view, on a tab and on the door's own key (the page's filter bar); a search 300 ms after the last key; a
 * burst of live changes once, 400 ms after its last, and the rows it changed flash. A failed read ALWAYS says so (`state` 'failed': the
 * page's words with Try again); what was read for the same terms stays under them, a read of other terms is dropped. The rows first, then
 * their small pictures (they live 60 seconds: `renewPictures` asks for the ended ones again; a photo just sent has none for some seconds: it
 * is asked for again, PICTURE_AGAIN_MS).
 *
 * THE WRITER (`returnsActsOf`, no React): the writes of one case stand in line, never two at once, each with the version after the one
 * before; a write the case had moved away from is read again and tried ONCE more, only while the cell it changes still holds what the
 * person saw; everything else is refused in words (./refusals.ts). After a row write the case is read again before the answer, so the
 * cell never falls back to its old value for a moment; an amount write puts the answer's money in the row at once; a new order of the photos
 * stands on the screen before the answer and goes back when it is refused.
 */

// ---- the writer -----------------------------------------------------------------------------------------------------------------------

export interface WriterDeps {
  readonly door: () => Door
  readonly api: () => ApiClient
  /** What is on the screen now. */
  readonly grid: () => Grid | null
  /** Reads the sheet again and puts it on the screen; null: the read failed (the page says so). */
  readonly reread: () => Promise<Grid | null>
  readonly putMoney: (at: RowAt, money: MoneyCell | null) => void
  readonly putPhotos: (at: PhotosAt, ids: readonly string[]) => void
}

const OK: ActAnswer = Object.freeze({ ok: true, warnings: [] })

/** What a row write changes, as a read holds it: the same before and after means nobody else touched it. */
function cellOf(row: GridRow, act: RowAct): string {
  const reason = [row.reason.code, row.reasonNote]
  if (act.kind !== 'change') return JSON.stringify([row.removed === null, row.pieces, reason, row.item.description, row.wish.code])
  const { change } = act
  return JSON.stringify([change.pieces === undefined ? 0 : row.pieces, change.reason === undefined ? 0 : reason, change.words === undefined ? 0 : row.item.description, change.wish === undefined ? 0 : row.wish.code])
}
/** The row once this person's own change is in it (the write behind it starts from here). */
const withChange = (row: GridRow, { pieces, reason, words, wish }: RowChange): GridRow =>
  ({
    ...row,
    pieces: pieces ?? row.pieces,
    reason: reason === undefined ? row.reason : { ...row.reason, code: reason.code },
    reasonNote: reason === undefined ? row.reasonNote : reason.note?.trim() || null,
    item: words === undefined ? row.item : { ...row.item, description: words.trim() },
    wish: wish === undefined ? row.wish : { ...row.wish, code: wish },
  }) as GridRow
/** The row as read, then as each of those changes leaves it. */
function stepsOf(row: GridRow | null, changes: readonly RowChange[]): GridRow[] {
  const steps = row === null ? [] : [row]
  for (const change of changes) if (steps.length > 0) steps.push(withChange(steps[steps.length - 1]!, change))
  return steps
}

export function returnsActsOf(deps: WriterDeps): ReturnsActs {
  /** The last write in line of each case. */
  const lines = new Map<string, Promise<unknown>>()
  /** The newest version of each case this writer knows: as read when a write was asked, then the one after each write. */
  const versions = new Map<string, number>()
  /** This person's own changes of a row still on their way: not somebody else's change. */
  const onTheWay = new Map<string, readonly RowChange[]>()
  /** One body, one Idempotency-Key, by what it writes: the same body sent again after a lost answer is the same write to the server. Another
   *  body for the same place makes the old key void: an answer kept for it would say "done" and write nothing. */
  const keys = new Map<string, { readonly text: string; readonly key: string }>()
  /** The newest order of photos still on its way, by place, and the order the server holds. */
  const orders = new Map<string, { readonly asked: readonly string[]; readonly saved: readonly string[] }>()
  /** The photos opened full size, while their address lives. */
  const opened = new Map<string, Promise<Small | null>>()
  let reasons: Promise<readonly ReasonOption[]> | null = null

  function inLine<T>(caseId: string, work: () => Promise<T>): Promise<T> {
    const turn = (lines.get(caseId) ?? Promise.resolve()).then(work, work)
    const settled = turn.then(
      () => undefined,
      () => undefined,
    )
    lines.set(caseId, settled)
    void settled.then(() => {
      if (lines.get(caseId) === settled) lines.delete(caseId)
    })
    return turn
  }

  async function sendOnce<T>(place: string, request: WriteRequest, send: (api: ApiClient, request: WriteRequest, key: string) => Promise<T>): Promise<T> {
    const text = requestText(request)
    const kept = keys.get(place)
    const key = kept?.text === text ? kept.key : newIdempotencyKey()
    keys.set(place, { text, key })
    try {
      const answer = await send(deps.api(), request, key)
      keys.delete(place)
      return answer
    } catch (error) {
      // Only an answer that never came may have been a write: then the same body keeps its key.
      if (!isApiError(error) || error.kind !== 'unavailable') keys.delete(place)
      throw error
    }
  }

  /** Versions only grow, so the highest known is the newest; 0 (no version has it) when the case was never read: the server says why not. */
  function versionOf(caseId: string): number {
    const version = Math.max(versionIn(deps.grid(), caseId) ?? 0, versions.get(caseId) ?? 0)
    versions.set(caseId, version)
    return version
  }
  const refused = (error: unknown, kind: WriteKind): ActAnswer => ({ ok: false, words: refusalWordsOf(error, deps.door(), kind) })
  const changedMeanwhile = (wasRead: boolean): ActAnswer => ({ ok: false, words: (wasRead ? CHANGED_MEANWHILE : CHANGED_NOT_READ)[deps.door()] })

  async function rowWrite(at: RowAt, act: RowAct): Promise<ActAnswer> {
    const place = `${at.caseId}/${at.lineId}`
    const waiting = onTheWay.get(place) ?? []
    // What the person saw: the row on the screen, then as each of their own changes before this one leaves it.
    const seen = stepsOf(rowIn(deps.grid(), at), waiting).map((row) => cellOf(row, act))
    versionOf(at.caseId)
    if (act.kind !== 'change') return rowTurn(at, act, seen)
    const { change } = act
    onTheWay.set(place, [...waiting, change])
    const answer = await rowTurn(at, act, seen)
    const left = (onTheWay.get(place) ?? []).filter((entry) => entry !== change)
    if (left.length > 0) onTheWay.set(place, left)
    else onTheWay.delete(place)
    return answer
  }

  async function rowTurn(at: RowAt, act: RowAct, seen: readonly string[]): Promise<ActAnswer> {
    /** Null: the row is not in this read (its case left the tab), so nobody can say. */
    const untouched = (grid: Grid | null): boolean | null => {
      const now = rowIn(grid, at)
      return now === null || seen.length === 0 ? null : seen.includes(cellOf(now, act))
    }
    const write = async (): Promise<void> => void versions.set(at.caseId, await sendOnce(`${at.caseId}/${at.lineId}/row`, rowRequest(deps.door(), at, act, versionOf(at.caseId)), sendRow))

    const outcome = await inLine(at.caseId, async (): Promise<{ answer: ActAnswer; reread: boolean }> => {
      try {
        // While it stood in line the cell may have changed on the screen: never write over a value the person did not see.
        if (untouched(deps.grid()) === false) return { answer: changedMeanwhile(true), reread: false }
        try {
          await write()
        } catch (error) {
          if (!isStaleVersion(error)) throw error
          const grid = await deps.reread()
          if (untouched(grid) !== true) return { answer: changedMeanwhile(grid !== null), reread: false }
          await write()
        }
        return { answer: OK, reread: true }
      } catch (error) {
        return { answer: refused(error, 'row'), reread: needsReading(error) }
      }
    })
    if (!outcome.reread) return outcome.answer
    const grid = await deps.reread()
    // "It was read again" is said only when it was.
    return grid === null && !outcome.answer.ok && outcome.answer.words === CHANGED_MEANWHILE[deps.door()] ? changedMeanwhile(false) : outcome.answer
  }

  async function amountWrite(at: RowAt, act: AmountAct): Promise<ActAnswer> {
    const { answer, reread } = await inLine(at.caseId, async (): Promise<{ answer: ActAnswer; reread: 'after' | 'first' | null }> => {
      try {
        const done = await sendOnce(`${at.caseId}/${at.lineId}/amount`, amountRequest(deps.door(), at, act), sendAmount)
        if (done.money !== undefined) deps.putMoney(at, done.money)
        return { answer: { ok: true, warnings: (done.warnings ?? []).map((warning) => warning.words) }, reread: 'after' }
      } catch (error) {
        return { answer: refused(error, 'amount'), reread: needsReading(error) ? 'first' : null }
      }
    })
    // The row holds the answer's money already: the counts and the case's state follow on their own. A refusal waits for the new read.
    if (reread === 'after') void deps.reread()
    if (reread === 'first') await deps.reread()
    return answer
  }

  async function orderWrite(at: PhotosAt, ids: readonly string[]): Promise<ActAnswer> {
    const place = `${at.caseId}/${at.lineId ?? ''}/photos`
    const asked = { asked: ids, saved: orders.get(place)?.saved ?? photoIdsIn(deps.grid(), at) }
    orders.set(place, asked)
    deps.putPhotos(at, ids)
    const { answer, reread } = await inLine(at.caseId, async (): Promise<{ answer: ActAnswer; reread: boolean }> => {
      try {
        await sendOnce(place, photoOrderRequest(deps.door(), at, ids), sendPhotoOrder)
        const now = orders.get(place)
        if (now !== undefined) orders.set(place, now === asked ? { asked: ids, saved: ids } : { ...now, saved: ids })
        return { answer: OK, reread: false }
      } catch (error) {
        return { answer: refused(error, 'photos'), reread: needsReading(error) }
      }
    })
    // A newer order of the same photos is on its way: its answer says how they stand.
    if (orders.get(place)?.asked !== ids) return answer
    const saved = orders.get(place)!.saved
    orders.delete(place)
    if (!answer.ok) deps.putPhotos(at, saved)
    // The case's own picture follows its first photo: the read says it. A refusal that says the photos changed waits for the new read.
    if (answer.ok) void deps.reread()
    else if (reread) await deps.reread()
    return answer
  }

  /** Beside the line of the case: a slow upload never holds a typed cell back. The server counts the photos. */
  async function addPhoto(at: PhotosAt, file: File): Promise<PhotoAdded> {
    try {
      const done = await uploadPhoto(deps.api(), deps.door(), at, { name: file.name, contentType: photoTypeOf(file) ?? file.type }, await file.arrayBuffer())
      void deps.reread()
      return { ok: true, id: done.id, waits: done.status !== 'AVAILABLE' }
    } catch (error) {
      return { ok: false, words: refusalWordsOf(error, deps.door(), 'photos') }
    }
  }

  async function photoWrite(at: PhotosAt, id: string, act: 'remove' | 'put-back'): Promise<ActAnswer> {
    const { answer, reread } = await inLine(at.caseId, async (): Promise<{ answer: ActAnswer; reread: boolean }> => {
      try {
        await sendOnce(`${id}/photo`, photoActRequest(deps.door(), id, act), sendPhotoAct)
        return { answer: OK, reread: true }
      } catch (error) {
        return { answer: refused(error, 'photos'), reread: needsReading(error) }
      }
    })
    if (reread) await deps.reread()
    return answer
  }

  async function openPhoto(id: string): Promise<string | null> {
    const known = await opened.get(id)
    if (known && known.until > Date.now()) return known.url
    const asked = readPhoto(deps.api(), deps.door(), id).catch(() => null)
    opened.set(id, asked)
    return (await asked)?.url ?? null
  }

  return {
    orderPhotos: orderWrite,
    openPhoto,
    photoList: (at) => readPhotoList(deps.api(), deps.door(), at).catch(() => null),
    addPhoto,
    changePhoto: photoWrite,
    savePhoto: (id) => readPhotoToSave(deps.api(), deps.door(), id).catch(() => null),
    changeRow: (at, change) => rowWrite(at, { kind: 'change', change }),
    takeOut: (at, reason) => rowWrite(at, { kind: 'takeOut', reason }),
    putBack: (at) => rowWrite(at, { kind: 'putBack' }),
    setAmount: (at, amount) => amountWrite(at, { kind: 'set', amount }),
    takeTheirs: (at, seen, why) => amountWrite(at, { kind: 'take', seen, why }),
    takeBack: (at, why) => amountWrite(at, { kind: 'takeBack', why }),
    // Null: it cannot be read (no right to it, or no answer); the window says so, never an empty history.
    history: (at) => readHistory(deps.api(), deps.door(), at).catch(() => null),
    reasons: () => {
      reasons ??= readReasons(deps.api(), deps.door()).catch((error: unknown) => {
        reasons = null
        throw error
      })
      return reasons
    },
  }
}

// ---- the rows a read changed -----------------------------------------------------------------------------------------------------------

/** What a row says, without its pictures' addresses (each read brings new ones). */
const lineSignature = (line: SheetLine): string => JSON.stringify([line.item, line.pieces, line.received, line.reason.code, line.reasonNote, line.wish.code, line.state, line.photos.map((photo) => photo.id), line.decision, line.money])

/** The rows (and their case) that say something else than before, of the cases both reads hold; a case whose own status moved, too. */
export function changedKeysOf(before: SheetRead | null, after: SheetRead): string[] {
  if (before === null) return []
  const old = new Map(before.cases.map((item) => [item.key, item]))
  const keys = new Set<string>()
  for (const item of after.cases) {
    const was = old.get(item.key)
    if (was === undefined) continue
    const said = new Map(was.lines.map((line) => [line.id, lineSignature(line)]))
    for (const line of item.lines) {
      if (said.get(line.id) === lineSignature(line)) continue
      keys.add(lineKey(item, line))
      keys.add(item.key)
    }
    if (was.status.code !== item.status.code || was.lines.length !== item.lines.length) keys.add(item.key)
  }
  return [...keys]
}

// ---- the live changes --------------------------------------------------------------------------------------------------------------------

export interface LiveHint {
  readonly type: string
  readonly fields?: Readonly<Record<string, unknown>> | undefined
}
const PHOTO_RECORDS: readonly unknown[] = ['ReturnAuthorisation', 'ReturnLine', 'Complaint']

/**
 * The live changes after which the sheet reads again. The office hears the return itself; the customer hears what the factory tells it (a
 * notice, a task of its own), never the office's events. A photo: only one of a return or a claim.
 */
export function touchesReturns(door: Door, { type, fields }: LiveHint): boolean {
  if (type.startsWith('file.')) return PHOTO_RECORDS.includes(fields?.recordType)
  if (type.startsWith('return.')) return true
  return door === 'portal' && (type === 'partner_notification.created' || type.startsWith('partner_task.') || type.startsWith('complaint'))
}

// ---- the hook ------------------------------------------------------------------------------------------------------------------------------

/** What a door brings: its client, its address, the filter bar and, in the office, the rights and the people. */
export type ReturnsGridDoor =
  | {
      readonly door: 'portal'
      readonly api: ApiClient
      readonly prefix: string
      readonly preview?: boolean | undefined
      /** N33: what the page's filter bar keeps. */
      readonly f?: string | undefined
    }
  | {
      readonly door: 'office'
      readonly api: ApiClient
      readonly prefix: string
      readonly can: OfficeCan
      readonly people: ReadonlyMap<string, string>
      /** N33: what the page's filter bar keeps (its one customer too). */
      readonly f?: string | undefined
      /** Repairs, ready to draw, merged by date. */
      readonly more?: readonly SheetCase[] | undefined
    }

export interface ReturnsGridState {
  readonly read: SheetRead | null
  readonly state: 'loading' | 'failed' | 'ready'
  readonly reloading: boolean
  /** The rows (`lineKey`) and cases (`key`) a live change just changed. */
  readonly flashKeys: readonly string[]
  /** The small pictures come after the rows; 'failed': the rows stand, without some pictures. */
  readonly pictures: 'loading' | 'failed' | 'ready'
  readonly acts: ReturnsActs
  /** Reads again now; `flash` marks the rows that changed. */
  readonly load: (flash?: boolean) => void
  /** Reads again for a case just made here (its id): it flashes as soon as a read holds it. */
  readonly loadNew: (caseId: string) => void
  readonly retry: () => void
  /** Asks again for the pictures whose address ended (a picture that did not open). */
  readonly renewPictures: () => void
  readonly onLive: (change: LiveHint) => void
  readonly onReconnect: () => void
}

const SEARCH_MS = 300
const LIVE_MS = 400
/** A photo with no small picture yet is asked for again after these waits, then no more (a HEIC never gets one). */
const PICTURE_AGAIN_MS = [2_000, 6_000, 15_000] as const
/** How long a changed row flashes (as the Prices sheet's). */
const FLASH_MS = 1600

const readGrid = (door: ReturnsGridDoor, terms: GridTerms, signal: AbortSignal): Promise<Grid> => (door.door === 'portal' ? readPortalGrid(door.api, { ...terms, f: door.f ?? '' }, signal) : readOfficeGrid(door.api, { ...terms, f: door.f ?? '' }, signal))
const sheetOf = (door: ReturnsGridDoor, grid: Grid, pictures: Pictures): SheetRead =>
  door.door === 'portal' ? portalSheetOf(grid as PortalGrid, pictures, { prefix: door.prefix, preview: door.preview }) : officeSheetOf(grid as OfficeGrid, pictures, { prefix: door.prefix, can: door.can, people: door.people, more: door.more })
const doorKeyOf = (door: ReturnsGridDoor): string => `${door.door}:${door.f ?? ''}`

export function useReturnsGrid(door: ReturnsGridDoor, tab: Tab, q: string): ReturnsGridState {
  const [grid, setGrid] = useState<Grid | null>(null)
  const [state, setState] = useState<ReturnsGridState['state']>('loading')
  const [reloading, setReloading] = useState(false)
  const [flashKeys, setFlashKeys] = useState<readonly string[]>([])
  const [pictures, setPictures] = useState<Pictures>(NO_PICTURES)
  const [pictureState, setPictureState] = useState<ReturnsGridState['pictures']>('loading')

  const doorRef = useRef(door)
  doorRef.current = door
  const terms = useRef<GridTerms>({ tab, q })
  terms.current = { tab, q }
  const gridRef = useRef<Grid | null>(null)
  const picturesRef = useRef<Pictures>(NO_PICTURES)
  /** The terms of the read on screen. */
  const shownRef = useRef<string | null>(null)
  const control = useRef<AbortController | null>(null)
  /** The newest read: one it overtook answers with this one's answer. */
  const newest = useRef<Promise<Grid | null> | null>(null)
  const turns = useRef(0)
  const gone = useRef(false)
  /** The case just made here, until a read holds it. */
  const made = useRef<string | null>(null)
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The photos with no small picture yet, with how often they were asked for again (picturesLacking's keys). */
  const pictureTries = useRef(new Map<string, number>())
  const pictureTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const loadPictures = useCallback(async (value: Grid, signal: AbortSignal, again?: readonly string[]): Promise<void> => {
    const { door: side, api } = doorRef.current
    if (pictureTimer.current) clearTimeout(pictureTimer.current)
    const wanted = again ?? picturesWanted(value, picturesRef.current, Date.now())
    // Asked for again: the rows stand as they are, nothing says "loading".
    if (wanted.length > 0 && !again) setPictureState('loading')
    try {
      for (let from = 0; from < wanted.length; from += PICTURES_MAX) {
        const have = await readPictures(api, side, value, wanted.slice(from, from + PICTURES_MAX), picturesRef.current, signal)
        if (signal.aborted) return
        picturesRef.current = have
        setPictures(have)
      }
      setPictureState('ready')
      const tries = (key: string): number => pictureTries.current.get(key) ?? 0
      const lacking = picturesLacking(value, picturesRef.current).filter(({ key }) => tries(key) < PICTURE_AGAIN_MS.length)
      if (lacking.length === 0) return
      pictureTimer.current = setTimeout(
        () => {
          if (signal.aborted) return
          for (const { key } of lacking) pictureTries.current.set(key, tries(key) + 1)
          void loadPictures(value, signal, lacking.map(({ id }) => id))
        },
        PICTURE_AGAIN_MS[Math.min(...lacking.map(({ key }) => tries(key)))],
      )
    } catch {
      if (!signal.aborted) setPictureState('failed')
    }
  }, [])

  const readNow = useCallback(
    (flash: boolean): Promise<Grid | null> => {
      if (gone.current) return Promise.resolve(null)
      control.current?.abort()
      const abort = new AbortController()
      control.current = abort
      const turn = (turns.current += 1)
      setReloading(true)
      const asked = JSON.stringify([terms.current.tab, terms.current.q.trim(), doorKeyOf(doorRef.current)])
      const run = async (): Promise<Grid | null> => {
        try {
          const value = await readGrid(doorRef.current, terms.current, abort.signal)
          if (turn !== turns.current) return newest.current
          if (abort.signal.aborted) return null
          const after = sheetOf(doorRef.current, value, picturesRef.current)
          const keys = flash && shownRef.current === asked && gridRef.current !== null ? changedKeysOf(sheetOf(doorRef.current, gridRef.current, picturesRef.current), after) : []
          const fresh = after.cases.find((item) => item.kind === 'RETURN' && item.id === made.current)
          if (fresh) {
            made.current = null
            keys.push(fresh.key, ...fresh.lines.map((line) => lineKey(fresh, line)))
          }
          gridRef.current = value
          shownRef.current = asked
          setGrid(value)
          setState('ready')
          setReloading(false)
          if (keys.length > 0) {
            if (flashTimer.current) clearTimeout(flashTimer.current)
            setFlashKeys(keys)
            flashTimer.current = setTimeout(() => setFlashKeys([]), FLASH_MS)
          }
          void loadPictures(value, abort.signal)
          return value
        } catch {
          if (turn !== turns.current) return newest.current
          if (abort.signal.aborted) return null
          // The words always; the read on screen only while it answers the same terms.
          if (shownRef.current !== asked) {
            gridRef.current = null
            shownRef.current = null
            setGrid(null)
          }
          setState('failed')
          setReloading(false)
          return null
        }
      }
      const reading = run()
      newest.current = reading
      return reading
    },
    [loadPictures],
  )

  const load = useCallback((flash = false): void => void readNow(flash), [readNow])
  const loadNew = useCallback(
    (caseId: string): void => {
      made.current = caseId
      load(true)
    },
    [load],
  )

  // First of all effects: a page shown again (React's double mount in development) reads again.
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      control.current?.abort()
      if (liveTimer.current) clearTimeout(liveTimer.current)
      if (flashTimer.current) clearTimeout(flashTimer.current)
      if (pictureTimer.current) clearTimeout(pictureTimer.current)
    }
  }, [])

  // The first read, a tab, the door's own key (the page's filter bar): at once.
  const doorKey = doorKeyOf(door)
  useEffect(() => {
    load(false)
  }, [load, tab, doorKey])
  // A search: once the person stops typing (the first render is the read above).
  const searched = useRef(false)
  useEffect(() => {
    if (!searched.current) {
      searched.current = true
      return
    }
    const timer = setTimeout(() => load(false), SEARCH_MS)
    return () => clearTimeout(timer)
  }, [load, q])

  const onLive = useCallback(
    (change: LiveHint) => {
      if (!touchesReturns(doorRef.current.door, change)) return
      if (liveTimer.current) clearTimeout(liveTimer.current)
      liveTimer.current = setTimeout(() => load(true), LIVE_MS)
    },
    [load],
  )
  const onReconnect = useCallback(() => load(true), [load])
  const retry = useCallback(() => {
    setState('loading')
    load(false)
  }, [load])
  const renewPictures = useCallback(() => {
    if (gridRef.current !== null && control.current !== null && !control.current.signal.aborted) void loadPictures(gridRef.current, control.current.signal)
  }, [loadPictures])

  const acts = useMemo(
    () =>
      returnsActsOf({
        door: () => doorRef.current.door,
        api: () => doorRef.current.api,
        grid: () => gridRef.current,
        reread: () => readNow(false),
        putMoney: (at, money) => {
          if (gridRef.current === null) return
          gridRef.current = withMoney(gridRef.current, at, money)
          setGrid(gridRef.current)
        },
        putPhotos: (at, ids) => {
          if (gridRef.current === null) return
          gridRef.current = withPhotoOrder(gridRef.current, at, ids)
          setGrid(gridRef.current)
        },
      }),
    [readNow],
  )

  // Made again when the read, a picture, the people, the rights or the repairs change: never a new read for a name. `door` may be a new
  // object on every render, so its parts are the keys.
  const { prefix } = door
  const preview = door.door === 'portal' ? door.preview : undefined
  const can = door.door === 'office' ? door.can : undefined
  const people = door.door === 'office' ? door.people : undefined
  const more = door.door === 'office' ? door.more : undefined
  const read = useMemo(() => (grid === null ? null : sheetOf(doorRef.current, grid, pictures)), [grid, pictures, prefix, preview, can, people, more])

  return { read, state, reloading, flashKeys, pictures: pictureState, acts, load, loadNew, retry, renewPictures, onLive, onReconnect }
}
