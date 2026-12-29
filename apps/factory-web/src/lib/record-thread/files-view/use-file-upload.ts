'use client'

import { pageLanguage } from '../../api/shape-sentence'
import { useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../api/client'
import { isApiError } from '../../api/errors'
import { createTranslator, messagesFor } from '../../i18n/messages'
import { useLocale } from '../../i18n/provider'
import { completeUpload, requestUpload } from '../../../record-panels/api'
import { uploadProblem, type FileAudience, type FileKind } from '../../../record-panels/model'
import { KIND_RULES } from '../../../record-panels/model' // owr-s2-13: the kind follows the file
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { contentTypeOf } from '../attachments/model'
import { takesSheet } from '../attachments/model' // B-TH-283
import { START_AUDIENCE, type UploadAsk, type UploadPlace } from './model'
import { addNameOf } from './model' // owr-s2-13: "Its name"
import { uploadTurns } from './upload-turns' // s3-files
import { readsLists } from '../../i18n/program-lists'

/**
 * F-OF-103 (order FILES tab; 13-backend §7 row 1 — the extraction): the ONE upload of the Files window, MOVED here from the docked
 * thread (its state and `sendUploads`, unchanged) so the window on every record and the order's Files tab add files the same way. The
 * dock calls it for its record; the order's container (use-order-files) calls it with "Where it goes": the order or one of its lines.
 * Two fixes on the way: a file the virus scan holds is said, never lost (F5-B6: the confirm's status is read); a refusal says why in
 * words (F5-B7: the API's kind, and its words when it gives them). `onDone` reads again what the upload changed (the dock its record's
 * files; the order's container the ORDER's read: F5-B8). No view here: the window and the tab draw `ask` and `outcome`.
 */

const FILES_VIEW_NS = 'record-thread-files-view'
readsLists('records', FILES_VIEW_NS)

/** What the last upload left to say: the files refused (with why) and the files the virus scan holds (they open once it says clean). */
export interface UploadOutcome {
  readonly refused: readonly { readonly name: string; readonly reason: string }[]
  readonly held: readonly string[]
  /** s3-files: how many of the same upload are there now (a refusal says the others went). */
  readonly added?: number
}

const NO_OUTCOME: UploadOutcome = { refused: [], held: [] }

/** What an upload goes on, as it was when the files were dropped or confirmed. */
interface UploadTarget {
  readonly companyId: string | null
  readonly record: { readonly type: string; readonly id: string } | null
  readonly siteId?: string | null
  readonly partyId: string | null
}

/** s3-files: one turn of a run — its files, where they go, and whether the window sent them (it then closes). */
interface Turn {
  readonly ask: UploadAsk
  readonly files: readonly File[]
  readonly on: UploadTarget
  readonly fromWindow?: boolean
}

/** s3-files: what two batches of one run left to say (files that came while others went). */
export const bothOutcomes = (first: UploadOutcome, then: UploadOutcome): UploadOutcome => ({ refused: [...first.refused, ...then.refused], held: [...first.held, ...then.held], added: (first.added ?? 0) + (then.added ?? 0) })

/**
 * owr-s2-13 (M-59; prototype files.js `fadd`: the design asks no "What it is") — the kind a file goes as on the order: the first of the
 * record's kinds (a general attachment first, then a document, then a photo) whose rule holds the file's type and size; none: `fallback`
 * (the check before the announce then says why in words).
 */
export function kindForFile(kinds: readonly FileKind[], file: { readonly type: string; readonly size: number }, fallback: FileKind): FileKind {
  const type = file.type.split(';')[0]!.trim().toLowerCase()
  const fits = (['ATTACHMENT', 'DOCUMENT', 'PHOTO'] as const).find((kind) => kinds.includes(kind) && KIND_RULES[kind].contentTypes.includes(type) && file.size <= KIND_RULES[kind].maxBytes)
  return fits ?? fallback
}

/** F5-B7: why the API refused a file, as a key of `records` (`files.problem.*`) or of the Files view (`upload.refused.*`, with its words). */
export function uploadRefusalOf(error: unknown): { readonly ns: 'records' | 'view'; readonly key: string; readonly params?: Readonly<Record<string, string>> } {
  if (!isApiError(error)) return { ns: 'records', key: 'files.problem.failed' }
  if (error.kind === 'forbidden') return { ns: 'view', key: 'upload.refused.forbidden' }
  if (error.kind === 'not_found') return { ns: 'view', key: 'upload.refused.notFound' }
  const said = error.issues.find((issue) => issue.message)
  const detail = said?.words?.[pageLanguage()] ?? said?.message ?? error.message
  if ((error.kind === 'invalid' || error.kind === 'conflict') && detail) return { ns: 'view', key: 'upload.refused.invalid', params: { detail } }
  return { ns: 'records', key: 'files.problem.failed' }
}

export function useFileUpload(
  api: ApiClient,
  input: {
    readonly companyId: string | null
    /** The record the files go on when no place is offered (the dock's record). */
    readonly record: { readonly type: string; readonly id: string } | null
    readonly siteId?: string | null
    readonly partyId: string | null
    readonly choices: { readonly kinds: readonly FileKind[]; readonly audiences: readonly FileAudience[] }
    /** "Where it goes" (the order and its lines); absent: the record above. */
    readonly places?: readonly UploadPlace[]
    /** F-OF-203: what was added (the files' ids, held ones too) and the upload that was asked (an ask's upload answers the ask). */
    readonly onDone?: (result: { readonly fileIds: readonly string[]; readonly ask: UploadAsk }) => void
  },
) {
  const locale = useLocale()
  const words = useMemo(() => {
    const messages = messagesFor(locale, ['records', FILES_VIEW_NS])
    return { records: createTranslator(locale, messages.records ?? {}), view: createTranslator(locale, messages[FILES_VIEW_NS] ?? {}) }
  }, [locale])
  const tr = words.records
  const tv = words.view
  const [upload, setUpload] = useState<UploadAsk | null>(null)
  const [uploadFiles, setUploadFiles] = useState<File[]>([])
  const [outcome, setOutcome] = useState<UploadOutcome>(NO_OUTCOME)
  const [busy, setBusy] = useState(false)
  const [turns] = useState(() => uploadTurns<Turn>()) // s3-files: files that come while others go wait their turn
  const latest = useRef(input)
  latest.current = input

  /** Files dropped or browsed (none: "Add files…" opens the window to drop them there); more dropped while it is open join them. */
  const open = (dropped: readonly File[], placeKey?: string) => {
    const { choices, places } = latest.current
    setUploadFiles((known) => [...known, ...dropped])
    setUpload((now) => {
      const named = dropped.map((file) => ({ name: file.name, sizeBytes: file.size }))
      if (now) {
        const files = [...now.files, ...named]
        // owr-s2-13: "Its name" is the ONE file's (filled with its own name); more files keep each its own name.
        return { ...now, files, ...(now.byFile ? { name: files.length === 1 ? (now.name || files[0]!.name) : '' } : {}) }
      }
      const place = places?.find((one) => one.key === placeKey) ?? places?.[0]
      return {
        files: named,
        kind: (choices.kinds.includes('ATTACHMENT') ? 'ATTACHMENT' : choices.kinds[0]) as FileKind,
        audience: START_AUDIENCE as UploadAsk['audience'],
        kinds: choices.kinds,
        audiences: place?.audiences ?? choices.audiences,
        // owr-s2-13 (M-59): on the order the window is the design's "Add a file": Its name, the kind by the file.
        ...(places && place ? { places, place: place.key, byFile: true, name: named.length === 1 ? named[0]!.name : '' } : {}),
      }
    })
  }

  /**
   * owr-s2-13 (M-59 / M-62; prototype files.js `fpick`): the window's own "The file" — the chosen file REPLACES the one before (one file,
   * as the design), and its name fills "Its name".
   */
  const pick = (chosen: readonly File[]) => {
    const file = chosen[0]
    if (!file) return
    setUploadFiles([file])
    setUpload((now) => (now ? { ...now, files: [{ name: file.name, sizeBytes: file.size }], name: file.name } : now))
  }

  /**
   * F-OF-203: "Upload for this ask" — the same window, prefilled from the ask (where it lands, what it is, a measurement sheet, priced) with
   * the asker's words on top; once the files are in, `onDone` answers the ask with them. The place is the ask's own (one only).
   */
  const openForAsk = (input: { readonly place: UploadPlace; readonly kind: FileKind; readonly sheet: boolean; readonly priced: boolean; readonly forAsk: NonNullable<UploadAsk['forAsk']> }) => {
    const { choices } = latest.current
    setUploadFiles([])
    setUpload({
      files: [],
      kind: choices.kinds.includes(input.kind) ? input.kind : ((choices.kinds.includes('ATTACHMENT') ? 'ATTACHMENT' : choices.kinds[0]) as FileKind),
      audience: START_AUDIENCE as UploadAsk['audience'],
      kinds: choices.kinds,
      audiences: input.place.audiences,
      places: [input.place],
      place: input.place.key,
      ...(input.sheet ? { sheet: true } : {}),
      ...(input.priced ? { priced: true } : {}),
      forAsk: input.forAsk,
    })
  }

  /** The window's choices; another place offers its own audiences (a line's sharing waits for the read's `may`, B-OF-014). */
  const change = (next: Partial<Pick<UploadAsk, 'kind' | 'audience' | 'sheet' | 'priced' | 'place' | /* owr-s2-13 */ 'name'>>) =>
    setUpload((now) => {
      if (!now) return now
      const merged: UploadAsk = { ...now, ...next }
      if (next.place === undefined || !now.places) return merged
      const audiences = now.places.find((one) => one.key === next.place)?.audiences ?? now.audiences
      return { ...merged, audiences, audience: audiences.includes(merged.audience) ? merged.audience : (START_AUDIENCE as UploadAsk['audience']) }
    })

  const cancel = () => {
    setUpload(null)
    setUploadFiles([])
  }

  // ---- moved from DockedOfficeThread (sendUploads), unchanged but for F5-B6 / F5-B7 and the place ----
  const sendUploads = async (ask: UploadAsk, dropped: readonly File[], on: UploadTarget): Promise<UploadOutcome | null> => {
    const { companyId: recordCompanyId, record, siteId, partyId } = on
    const chosen = ask.places?.find((one) => one.key === ask.place)
    const target = chosen?.record ?? record
    // owr-s2-16 (owr-s2-9c `places`): an inspection's or a shipment's file is announced in that place's own company.
    const companyId = chosen?.companyId ?? recordCompanyId
    if (!target) return null
    const failed: { name: string; reason: string }[] = []
    const held: string[] = []
    const added: string[] = [] // F-OF-203: the ids an ask's upload answers it with
    for (const file of dropped) {
      const contentType = contentTypeOf(file)
      // owr-s2-13 (M-59): on the order the kind follows the file (the window asks none); an ask keeps the kind it asked.
      const kind = ask.byFile && !ask.forAsk ? kindForFile(ask.kinds, { type: contentType, size: file.size }, ask.kind) : ask.kind
      const problem = uploadProblem({ name: file.name, type: contentType, size: file.size }, kind)
      if (problem) {
        failed.push({ name: file.name, reason: tr(problem.key, problem.params) })
        continue
      }
      // B-TH-283 (B-TH-083): a measurement sheet is a PDF or a photo of one.
      if (ask.sheet && !takesSheet(contentType)) {
        failed.push({ name: file.name, reason: tv('upload.sheetType') })
        continue
      }
      try {
        const bytes = await file.arrayBuffer()
        const announced = await requestUpload(api, {
          companyId,
          record: target,
          kind,
          name: addNameOf(ask, file), // owr-s2-13: "Its name" (the file's own when empty, or more than one file)
          contentType,
          sizeBytes: file.size,
          sha256: await sha256Hex(bytes),
          visibility: ask.audience === 'OFFICE' ? ['OFFICE'] : ['OFFICE', ask.audience],
          floorSiteId: ask.audience === 'FLOOR' ? (siteId ?? null) : null,
          partyId: ask.audience === 'PARTNER' ? partyId : null,
          ...(ask.sheet ? { measurementSheet: true } : {}), // B-TH-283
          ...(ask.priced ? { priced: true } : {}), // F-CP-144: "This file shows prices"
        })
        await putToStore(announced.upload, new Blob([bytes], { type: contentType }))
        const done = await completeUpload(api, announced.file.id)
        // F-OF-103 (F5-B6): a file the store holds (the virus scan) is said, never silently gone.
        if (done.file.status !== 'AVAILABLE') held.push(file.name)
        added.push(done.file.id)
      } catch (error) {
        // F-OF-103 (F5-B7): why, in words — never only "did not finish".
        const refusal = uploadRefusalOf(error)
        failed.push({ name: file.name, reason: refusal.ns === 'records' ? tr(refusal.key, refusal.params) : tv(refusal.key, refusal.params) })
      }
    }
    latest.current.onDone?.({ fileIds: added, ask })
    return { refused: failed, held, added: added.length - held.length }
  }
  // ---- end moved

  // ---- s3-files (N31): one run at a time; what comes while it goes is sent right after it, and the run says ONE outcome ----
  /** The files that need nothing filled in: the first place (the order), each its own kind and name, the office only. */
  const nowAskOf = (dropped: readonly File[]): UploadAsk => {
    const { choices, places } = latest.current
    const place = places?.[0]
    return {
      files: dropped.map((file) => ({ name: file.name, sizeBytes: file.size })),
      kind: (choices.kinds.includes('ATTACHMENT') ? 'ATTACHMENT' : choices.kinds[0]) as FileKind,
      audience: START_AUDIENCE as UploadAsk['audience'],
      kinds: choices.kinds,
      audiences: place?.audiences ?? choices.audiences,
      byFile: true,
      ...(places && place ? { places, place: place.key } : {}),
    }
  }
  const run = async (first: Turn) => {
    let said = NO_OUTCOME
    setBusy(true)
    try {
      await turns.run(first, async (turn) => {
        const part = await sendUploads(turn.ask, turn.files, turn.on)
        if (!part) return
        said = bothOutcomes(said, part)
        setOutcome(said)
        if (turn.fromWindow) cancel() // the window closes when its own files are through
      })
    } finally {
      setBusy(false)
    }
  }
  // ---- end s3-files

  return {
    /** The upload being asked (the window draws it), or null. */
    ask: upload,
    outcome,
    busy,
    open,
    pick, // owr-s2-13: the window's own "The file"
    openForAsk, // F-OF-203
    change,
    confirm: () => {
      if (upload && !busy) void run({ ask: upload, files: uploadFiles, on: latest.current, fromWindow: true })
    },
    /**
     * s3-files (N31 "nothing to fill in"): files dropped, pasted or chosen go at once — on the first place (the order), each as its own
     * kind and name, seen by the office only (sharing is "Send to the customer"; the server marks a price paper by its name). While other
     * files go up they wait their turn.
     */
    sendNow: (dropped: readonly File[]) => {
      if (dropped.length === 0) return
      const turn: Turn = { ask: nowAskOf(dropped), files: dropped, on: latest.current }
      if (!turns.join(turn)) void run(turn)
    },
    cancel,
    dismiss: () => setOutcome(NO_OUTCOME),
  }
}
