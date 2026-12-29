'use client'

import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { isApiError, issuePath } from '../../../lib/api/errors'
import type { FileAudience } from '../../../record-panels/model'
import { downloadLink, setFilePriced } from '../../../record-panels/api'
import { storeUrl } from '../../../record-panels/store'
import { pricedRefusalKey, type ThreadFile } from '../../../lib/record-thread/files/model'
import { carriable, offeredTargets, openRefusal, queryReady, targetLabel, useOnRefusal } from '../../../lib/record-thread/files/use-on'
import type { UseOnModel } from '../../../lib/record-thread/files/view/UseOnDialog'
import { actHeld, type ActItem, type FileActWindow } from '../../../lib/record-thread/files-view/model'
import { detailWhyHeld, type DetailStep } from '../../../lib/record-thread/files-view/model' // owr-s2-13: Versions and details…
import { detailSeeTo, sameAudiences } from '../../../lib/record-thread/files-view/model' // owr-s2-37a step 6: the design's ONE choice (+ Floor)
import { floorSiteFor, visibilityTo, whoCanSeeChangesOf } from '../../../lib/record-thread/files-view/model' // owr-s2-38 step 5: the ONE floor-site rule of both Who can see paths (+ owr-s1-20: Share N)
import { officeOnly, readUseOnTargets, shareWithParty, useFileOn } from './api'
import { addVersion, deleteDocument, renameFile, setVisibility } from './file-acts-api'
import { refusalCode } from './state'

/**
 * F-OF-301 (order FILES tab W3; 13-backend §7 rows 2-3 — the extraction): the acts on a record's files, MOVED here from the docked thread
 * as they were — Mark as priced / take the mark off (`markPriced`), the bulk bar (`bulk`: download, share, office only), "Use on another
 * record…" (`openUseOn`, its window's search and copy) — so the Files window on every record and the order's Files tab act the same way
 * (one path per job). The dock calls it for its record; the order's files container calls it for the order's own files.
 *
 * F-OF-303: the new windows — Who can see… (one file or the chosen ones; it also takes a file back), Rename…, Delete… (the WHOLE document,
 * every version, with a reason: D4 — the window's bulk "Delete N" opens it too, on every record) — each at the file's version, a refusal
 * said in the window, one notice after, the files read again. owr-s2-13 (M-59; prototype files.js `fdoc`): "Versions and details…" — ONE
 * window per file whose acts go at once with the same commands (a new version with its file and the name typed, who can see it, the
 * price mark, the delete with its why); it follows the file to its new version and stays open, but after a delete.
 */

/** A file the acts write to: its version (every act's lock), who sees it, its name, how many versions its document keeps. */
export interface ActFile {
  readonly id: string
  readonly name: string
  readonly version: number
  readonly visibility: readonly FileAudience[]
  readonly versions: number
  readonly versionNo: number
}

/** A file as a download or a copy reads it (the dock: its thread files; the order: its own files). */
export type CarryFile = Pick<ThreadFile, 'id' | 'name' | 'status' | 'recordType'> & { readonly kind: string; readonly locked?: string | undefined }

export type ActNotice = { readonly ns: string; readonly key: string; readonly params?: Readonly<Record<string, string | number>>; readonly tone: 'success' | 'danger' | 'warning' }
export type BulkKind = 'download' | 'share' | 'officeOnly' | 'remove'

/**
 * A refusal of a window's act in words (keys of record-thread-files-view `acts.problem.*`): changed meanwhile (the version), no right,
 * gone; else the API's own sentence (a legal hold, a fiscal copy, a paper Nexus made, the same name, why too short — S3's words).
 */
export function actProblemOf(error: unknown): { readonly key: string; readonly params?: Readonly<Record<string, string>> } {
  if (!isApiError(error)) return { key: 'acts.problem.failed' }
  if (error.issues.some((issue) => issuePath(issue) === 'version')) return { key: 'acts.problem.stale' }
  if (error.kind === 'forbidden') return { key: 'acts.problem.forbidden' }
  if (error.kind === 'not_found') return { key: 'acts.problem.notFound' }
  if (error.kind === 'conflict' || error.kind === 'invalid') {
    const detail = error.message || error.issues.find((issue) => issue.message)?.message || null
    return detail ? { key: 'acts.problem.words', params: { detail } } : { key: 'acts.problem.stale' }
  }
  return { key: 'acts.problem.failed' }
}

export function useFileActs(
  api: ApiClient,
  input: {
    readonly record: { readonly type: string; readonly id: string }
    /** The files acted on, at their versions (the dock: the record's own; the order: its own files and its lines'). */
    readonly files: readonly ActFile[]
    /** The thread's view of the same files (downloads, what a copy may carry: available, not a sheet locked for this reader). */
    readonly threadFiles: readonly CarryFile[]
    readonly partyId: string | null
    readonly party: { readonly name: string } | null
    readonly canShare: boolean
    /** owr-s2-37a step 6: the floor a file goes to from "Versions and details…" (the site of the order's live work orders, when ONE). */
    readonly floorSiteId?: string | null
    readonly notify: (notice: ActNotice) => void
    /** Read the files again after an act. */
    readonly reload: () => void
    /** The choice cleared after a bulk act. */
    readonly onCleared?: () => void
  },
) {
  const { record: key, partyId, party, canShare } = input
  const [busy, setBusy] = useState(false)
  const latest = useRef(input)
  latest.current = input

  // ---- F-CP-144 (B-CP-014): Mark as priced / take the mark off, at the file's version; the list is read again (a reader without prices
  // who marks it sees it locked from now on); a refusal in words (only a price holder takes it off; changed meanwhile). Moved from the dock.
  const markPriced = async (fileId: string, priced: boolean) => {
    const file = latest.current.files.find((one) => one.id === fileId)
    if (!file) return
    setBusy(true)
    try {
      await setFilePriced(api, fileId, { priced, version: file.version })
      latest.current.notify({ ns: 'record-files', key: priced ? 'priced.marked' : 'priced.unmarked', tone: 'success' })
    } catch (error) {
      latest.current.notify({ ns: 'record-files', key: pricedRefusalKey(isApiError(error) ? error.kind : null, refusalCode(error)), tone: 'danger' })
    } finally {
      setBusy(false)
      latest.current.reload()
    }
  }
  // ---- end F-CP-144

  // ---- the bulk bar (moved from the dock): Download N, Share N, Make office only; F-OF-303 (D4): Delete N opens the Delete window ----
  const bulk = async (action: BulkKind, ids: readonly string[]) => {
    const { threadFiles, files, notify } = latest.current
    const chosen = threadFiles.filter((file) => ids.includes(file.id))
    const raw = files.filter((file) => ids.includes(file.id))
    if (action === 'download') {
      for (const file of chosen) {
        try {
          const { download } = await downloadLink(api, file.id)
          const anchor = document.createElement('a')
          anchor.href = storeUrl(download.url)
          anchor.rel = 'noopener'
          anchor.download = file.name
          document.body.appendChild(anchor)
          anchor.click()
          anchor.remove()
        } catch (error) {
          notify({ ns: 'record-thread', key: openRefusal(error), tone: 'danger' })
        }
      }
      return
    }
    if (action === 'remove') return openAct('delete', ids)
    // owr-s1-20 (S2's find): Share N names the order's floor site for a file that keeps FLOOR, by the ONE rule; a chosen file on the
    // floor while the order has no ONE site → nothing is sent and the bar says why (never half the files shared, never a refused act).
    const site = latest.current.floorSiteId ?? null
    if (action === 'share' && raw.some((file) => !floorSiteFor(visibilityTo(file.visibility, 'CUSTOMER'), site))) {
      notify({ ns: 'record-thread-files-view', key: 'acts.problem.floorSite', tone: 'warning' })
      return
    }
    setBusy(true)
    try {
      for (const file of raw) {
        if (action === 'share' && partyId) await shareWithParty(api, file, partyId, site)
        else if (action === 'officeOnly') await officeOnly(api, file)
      }
      latest.current.onCleared?.()
    } catch {
      notify({ ns: 'record-thread', key: 'notice.failed', tone: 'danger' })
    } finally {
      setBusy(false)
      latest.current.reload()
    }
  }

  // ── B-TH-231: "Use on another record…" (a message's files, a Files view row, the chosen files) — moved from the dock ─────────────
  const emptyUseOn = (files: readonly CarryFile[]): UseOnModel => ({ files: files.map((file) => ({ id: file.id, name: file.name })), party: party ? { name: party.name } : null, query: '', targets: null, searching: false, chosen: null, share: false, canShare, busy: false, problem: null, failed: [], copied: 0 })
  const [useOn, setUseOn] = useState<UseOnModel | null>(null)
  const useOnKeys = useRef(new Map<string, string>())
  const useOnSeq = useRef(0)
  const openUseOn = (ids: readonly string[]) => {
    const files = carriable(latest.current.threadFiles.filter((file) => ids.includes(file.id)))
    if (files.length === 0) return
    useOnKeys.current = new Map()
    setUseOn(emptyUseOn(files))
  }
  const useOnQuery = useOn?.query ?? ''
  const useOnFirst = useOn?.files[0]?.id ?? null
  useEffect(() => {
    if (!useOnFirst) return
    const mine = ++useOnSeq.current
    if (!queryReady(useOnQuery)) {
      setUseOn((now) => (now ? { ...now, targets: null, searching: false } : now))
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setUseOn((now) => (now ? { ...now, searching: true } : now))
      readUseOnTargets(api, useOnFirst, useOnQuery, controller.signal)
        .then((answer) => {
          if (mine !== useOnSeq.current) return
          const targets = answer.tooShort ? null : offeredTargets(answer.targets, { recordType: key.type, recordId: key.id, partyId })
          setUseOn((now) => (now ? { ...now, targets, searching: false, chosen: targets?.some((target) => target.key === now.chosen) ? now.chosen : null } : now))
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || mine !== useOnSeq.current) return
          setUseOn((now) => (now ? { ...now, searching: false, targets: [], problem: useOnRefusal(error) } : now))
        })
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [api, key.type, key.id, partyId, useOnFirst, useOnQuery])
  const confirmUseOn = async () => {
    const asked = useOn
    const target = asked?.targets?.find((one) => one.key === asked.chosen)
    if (!asked || !target || asked.busy) return
    setUseOn({ ...asked, busy: true, problem: null })
    const failed: { name: string; reason: string }[] = []
    const left: { id: string; name: string }[] = []
    let copied = asked.copied
    for (const file of asked.files) {
      // One key per file and target: "Copy" again after a lost answer never copies twice.
      const keyOf = `${file.id}:${target.key}:${asked.share ? 'shared' : 'office'}`
      const idempotencyKey = useOnKeys.current.get(keyOf) ?? globalThis.crypto.randomUUID()
      useOnKeys.current.set(keyOf, idempotencyKey)
      try {
        await useFileOn(api, file.id, { recordType: target.recordType, recordId: target.recordId, share: asked.share && target.partyId !== null }, idempotencyKey)
        copied += 1
      } catch (error) {
        failed.push({ name: file.name, reason: useOnRefusal(error) })
        left.push(file)
      }
    }
    if (failed.length === 0) {
      setUseOn(null)
      latest.current.notify({ ns: 'record-thread', key: 'notice.copied', params: { target: targetLabel(target) }, tone: 'success' })
      return
    }
    setUseOn((now) => (now ? { ...now, busy: false, files: left, failed, copied, problem: failed.length === asked.files.length && failed.every((one) => one.reason === failed[0]!.reason) ? failed[0]!.reason : null } : now))
  }
  // ── end B-TH-231

  // ---- F-OF-303: the windows of one file or of the chosen files ----
  const [window, setWindow] = useState<FileActWindow | null>(null)
  const [problem, setProblem] = useState<{ readonly key: string; readonly params?: Readonly<Record<string, string>> } | null>(null)

  const itemsOf = (ids: readonly string[]): ActItem[] => latest.current.files.filter((file) => ids.includes(file.id)).map((file) => ({ id: file.id, name: file.name, version: file.version, visibility: file.visibility, versions: Math.max(1, file.versions), versionNo: file.versionNo }))

  /** Opens a window on these files (a file the read does not hold at a version is left out: no act without its fact). */
  function openAct(kind: FileActWindow['kind'], ids: readonly string[]): void {
    const items = itemsOf(ids)
    const first = items[0]
    if (!first) return
    setProblem(null)
    // owr-s2-13: Versions and details… on ONE file (the window reads the file from the order's read by its id).
    if (kind === 'details') return setWindow({ kind, fileId: first.id, name: '', reason: '' })
    // Who can see: starts on the change the choice makes (all shared: take back; else share) — sharing only with a customer named here.
    if (kind === 'whoCanSee') return setWindow({ kind, items, to: items.every((item) => item.visibility.includes('PARTNER')) || !latest.current.party || !latest.current.partyId ? 'OFFICE' : 'CUSTOMER' })
    if (kind === 'delete') return setWindow({ kind, items, reason: '' })
    if (kind === 'rename') return setWindow({ kind, items: [first], name: first.name })
  }

  const submitAct = async () => {
    const asked = window
    if (!asked || asked.kind === 'details' || busy || actHeld(asked)) return
    const { notify, partyId: customerId } = latest.current
    setBusy(true)
    setProblem(null)
    try {
      if (asked.kind === 'whoCanSee') {
        // owr-s2-38 step 5: each change names its floor site by the ONE rule (floorSiteFor) — a file that keeps FLOOR sends the order's
        // floor site, as "Versions and details…" does; with FLOOR kept and no ONE site, nothing is sent and the window says why.
        const changes = whoCanSeeChangesOf(asked.items, asked.to, latest.current.floorSiteId)
        if (changes === 'floorSite') {
          setProblem({ key: 'acts.problem.floorSite' })
          return
        }
        for (const change of changes) await setVisibility(api, change.item, change.next, customerId, change.site)
        notify({ ns: 'record-thread-files-view', key: 'acts.done.saved', tone: 'success' })
        latest.current.onCleared?.()
      } else if (asked.kind === 'rename') {
        await renameFile(api, asked.items[0].id, { version: asked.items[0].version, name: asked.name.trim() })
        notify({ ns: 'record-thread-files-view', key: 'acts.done.renamed', tone: 'success' })
      } else if (asked.kind === 'delete') {
        for (const item of asked.items) await deleteDocument(api, item.id, { version: item.version, reason: asked.reason.trim() })
        notify({ ns: 'record-thread-files-view', key: 'acts.done.deleted', params: { count: asked.items.length }, tone: 'success' })
        latest.current.onCleared?.()
      } else {
        return // owr-s2-13: Versions and details… acts at once (detailAct), never through this foot
      }
      setWindow(null)
    } catch (error) {
      setProblem(actProblemOf(error))
    } finally {
      setBusy(false)
      latest.current.reload()
    }
  }

  /**
   * owr-s2-13 (M-59; prototype files.js `fileVersion` · `fileSeeSet` · `filePriced` · `fileDelete`): an act of "Versions and details…", at once,
   * at the file's version as the read holds it now: Add the version (the file chosen, the name typed — empty: the name it has), Office only
   * / the customer (who can see it; a floor or a link it has stays), This file has prices (on or off), Delete the file (with its why: the
   * whole document). A refusal is said in the window; after a new version the window follows the file to it; after a delete it closes.
   */
  const detailAct = async (step: DetailStep, picked?: File) => {
    const asked = window
    if (!asked || asked.kind !== 'details' || busy) return
    const item = itemsOf([asked.fileId])[0]
    if (!item) return
    if (step === 'version' && !picked) return
    if (step === 'delete' && detailWhyHeld(asked.reason)) return
    // owr-s2-37a step 6 (M-59; prototype files.js:67): Office only · the customer · Floor — ONE choice; pressing what is pressed sends nothing.
    const see = step === 'share' ? detailSeeTo(item.visibility, 'CUSTOMER') : step === 'floor' ? detailSeeTo(item.visibility, 'FLOOR') : step === 'office' ? detailSeeTo(item.visibility, 'OFFICE') : null
    if (see && sameAudiences(see, item.visibility)) return
    // owr-s2-38 step 5: the ONE floor-site rule (floorSiteFor) — FLOOR in the choice names the order's floor site; none: held.
    const floor = see ? floorSiteFor(see, latest.current.floorSiteId) : null
    if (see && !floor) return // the window holds Floor in words without the site; never a refused send
    const { notify, partyId: customerId } = latest.current
    setBusy(true)
    setProblem(null)
    try {
      if (step === 'version' && picked) {
        const made = await addVersion(api, item.id, picked, asked.name.trim().slice(0, 120) || item.name)
        notify(made.status === 'AVAILABLE' ? { ns: 'record-thread-files-view', key: 'acts.done.version', tone: 'success' } : { ns: 'record-thread-files-view', key: 'upload.heldTitle', params: { count: 1 }, tone: 'warning' })
        setWindow((now) => (now?.kind === 'details' && now.fileId === item.id ? { ...now, fileId: made.id, name: '' } : now))
      } else if (see) {
        await setVisibility(api, item, see, customerId, floor?.site ?? null)
        notify({ ns: 'record-thread-files-view', key: 'acts.done.saved', tone: 'success' })
      } else if (step === 'priced' || step === 'unpriced') {
        await setFilePriced(api, item.id, { priced: step === 'priced', version: item.version })
        notify({ ns: 'record-files', key: step === 'priced' ? 'priced.marked' : 'priced.unmarked', tone: 'success' })
      } else if (step === 'delete') {
        await deleteDocument(api, item.id, { version: item.version, reason: asked.reason.trim() })
        notify({ ns: 'record-thread-files-view', key: 'acts.done.deleted', params: { count: 1 }, tone: 'success' })
        setWindow(null)
      }
    } catch (error) {
      setProblem(actProblemOf(error))
    } finally {
      setBusy(false)
      latest.current.reload()
    }
  }

  return {
    busy,
    markPriced,
    bulk,
    openUseOn,
    useOn: {
      model: useOn,
      actions: {
        onQuery: (query: string) => setUseOn((now) => (now ? { ...now, query, problem: null } : now)),
        onChoose: (choice: string | null) => setUseOn((now) => (now ? { ...now, chosen: choice, problem: null } : now)),
        onShare: (share: boolean) => setUseOn((now) => (now ? { ...now, share } : now)),
        onConfirm: () => void confirmUseOn(),
        onClose: () => setUseOn(null),
      },
    },
    /** F-OF-303: the window open, whether it is sending, its refusal. */
    acts: { window, busy, problem },
    openAct,
    actActions: {
      onActChange: (next: FileActWindow) => {
        setProblem(null)
        setWindow(next)
      },
      onActSubmit: () => void submitAct(),
      /** owr-s2-13: an act of Versions and details… (at once). */
      onActDetail: (step: DetailStep, picked?: File) => void detailAct(step, picked),
      onActClose: () => {
        setProblem(null)
        setWindow(null)
      },
    },
  }
}
