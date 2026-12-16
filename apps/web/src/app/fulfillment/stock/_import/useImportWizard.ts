'use client'

/**
 * ISR v2 ST-16 — the import wizard's state and its server calls (Upload → Map → Resolve → Preview → Apply).
 *
 * Kept from the old wizard (ST-1 §1.2, §5): the server parses once; a confirmed mapping is remembered for the next file
 * with the same headers; the session survives a refresh (sessionStorage; a preview comes back at Resolve so its numbers
 * are read again, and a running apply comes back to its progress); a DRAFT job backs the preview and apply claims it
 * once; an edited Qty re-previews after a pause and Apply waits until it is done; apply answers at once and the progress
 * is read every second; Cancel stops between batches.
 *
 * Fixed (ST-1 §6.3): Follow, Buffer and Unit cost are sent; a cleared Qty is "Qty empty", never 0; Revert tells the
 * other pages; Retry uses the job's own settings. New (SK-3, G8): the on-hand each row saw goes with apply, so a sale in
 * between is refused "changed since the preview" instead of being overwritten.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'
import * as api from './importApi'
import {
  MAX_BYTES, TERMINAL, WIZARD_SESSION_KEY, aliasEntries, applyRows, autoMapHeaders, buildRowsFromParsed, jobSettings,
  loadSavedMapping, previewPayload, qtyFromText, retryRows, rowsForPreview, saveMapping,
  type ApplyProgress, type FileRow, type ImportJob, type ImportMode, type ImportTarget, type ParsedFileResult,
  type PreviewRow, type ResolvedRow, type WizardStep,
} from './importModel'

const store = () => (typeof window === 'undefined' ? null : window.localStorage)

export interface WizardNotice { tone: 'success' | 'danger' | 'warning'; words: string }

export interface ImportWizard {
  step: WizardStep
  setStep: (s: WizardStep) => void
  busy: boolean
  // upload
  parsedFile: ParsedFileResult | null
  uploadError: string | null
  takeFile: (file: File) => Promise<void>
  takeText: (text: string) => Promise<void>
  // map
  colMap: Record<string, string>
  setColMap: (m: Record<string, string>) => void
  mode: ImportMode
  setMode: (m: ImportMode) => void
  target: ImportTarget
  setTarget: (t: ImportTarget) => void
  pinOverride: boolean
  setPinOverride: (v: boolean) => void
  locationCode: string
  setLocationCode: (c: string) => void
  built: ReturnType<typeof buildRowsFromParsed>
  toResolve: () => Promise<void>
  // resolve
  resolved: ResolvedRow[]
  assign: (idx: number, p: { productId: string; sku: string; name: string }) => void
  skip: (idx: number, skipped: boolean) => void
  setSaveAlias: (idx: number, save: boolean) => void
  toPreview: () => Promise<void>
  // preview
  rows: PreviewRow[]
  recalculating: boolean
  editQty: (idx: number, text: string) => boolean
  skipErrors: boolean
  setSkipErrors: (v: boolean) => void
  conflict: string | null
  reloadPreview: () => Promise<void>
  applyNow: () => Promise<void>
  // apply
  progress: ApplyProgress | null
  job: ImportJob | null
  cancelling: boolean
  cancelJob: () => Promise<void>
  retry: (job: ImportJob, results?: ImportJob['results']) => Promise<void>
  reset: () => void
  notice: WizardNotice | null
  clearNotice: () => void
}

interface Snapshot {
  step: WizardStep
  parsedFile: ParsedFileResult
  colMap: Record<string, string>
  mode: ImportMode
  target: ImportTarget
  locationCode: string
  pinOverride: boolean
  resolvedRows: ResolvedRow[]
  applyJobId?: string | null
}

export function useImportWizard(defaultLocation: string | null): ImportWizard {
  const [step, setStep] = useState<WizardStep>('UPLOAD')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<WizardNotice | null>(null)
  const [parsedFile, setParsedFile] = useState<ParsedFileResult | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [colMap, setColMap] = useState<Record<string, string>>({})
  const [mode, setMode] = useState<ImportMode>('ADJUST')
  const [target, setTarget] = useState<ImportTarget>('WAREHOUSE')
  const [pinOverride, setPinOverride] = useState(false)
  const [locationCode, setLocationCodeState] = useState('')
  const [resolved, setResolved] = useState<ResolvedRow[]>([])
  const [rows, setRows] = useState<PreviewRow[]>([])
  const [draftJobId, setDraftJobId] = useState<string | null>(null)
  const [recalculating, setRecalculating] = useState(false)
  const [skipErrors, setSkipErrors] = useState(false)
  const [conflict, setConflict] = useState<string | null>(null)
  const [progress, setProgress] = useState<ApplyProgress | null>(null)
  const [job, setJob] = useState<ImportJob | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const pickedLocation = useRef(false)

  const setLocationCode = useCallback((c: string) => { pickedLocation.current = true; setLocationCodeState(c) }, [])
  // The business's default location until the person picks one (or a session brings one back).
  useEffect(() => { if (!pickedLocation.current && defaultLocation && !locationCode) setLocationCodeState(defaultLocation) }, [defaultLocation, locationCode])

  const built = useMemo(() => (parsedFile ? buildRowsFromParsed(parsedFile.rows ?? [], colMap) : { rows: [], dropped: [] }), [parsedFile, colMap])

  // ── The session survives a refresh ──
  const restored = useRef(false)
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    try {
      const raw = sessionStorage.getItem(WIZARD_SESSION_KEY)
      if (!raw) return
      const s = JSON.parse(raw) as Partial<Snapshot>
      if (s.applyJobId) {
        setProgress({ jobId: s.applyJobId, status: 'APPLYING', total: 0, processed: 0, succeeded: 0, failed: 0, skipped: 0, rowsPerSec: null, etaSeconds: null })
        setStep('APPLY')
      }
      if (!s.step || !s.parsedFile) return
      setParsedFile(s.parsedFile)
      setColMap(s.colMap ?? {})
      if (s.mode === 'ADJUST' || s.mode === 'SET') setMode(s.mode)
      if (s.target === 'WAREHOUSE' || s.target === 'CHANNEL' || s.target === 'BOTH') setTarget(s.target)
      if (s.locationCode) { pickedLocation.current = true; setLocationCodeState(s.locationCode) }
      setPinOverride(!!s.pinOverride)
      setResolved(s.resolvedRows ?? [])
      if (!s.applyJobId) setStep(s.step === 'RESOLVE' && (s.resolvedRows?.length ?? 0) > 0 ? 'RESOLVE' : 'MAP')
      setNotice({ tone: 'success', words: `Your import of ${s.parsedFile.filename} came back where you left it.` })
    } catch { /* a broken snapshot: start fresh */ }
  }, [])
  const applyJobId = step === 'APPLY' && progress && !TERMINAL.has(progress.status) ? progress.jobId : null
  useEffect(() => {
    if (applyJobId) {
      try { sessionStorage.setItem(WIZARD_SESSION_KEY, JSON.stringify({ applyJobId })) } catch { /* storage full */ }
      return
    }
    if (step === 'UPLOAD' || step === 'APPLY' || !parsedFile) return
    const t = setTimeout(() => {
      try {
        const snap: Snapshot = { step: step === 'PREVIEW' ? 'RESOLVE' : step, parsedFile, colMap, mode, target, locationCode, pinOverride, resolvedRows: resolved }
        const text = JSON.stringify(snap)
        if (text.length < 3_500_000) sessionStorage.setItem(WIZARD_SESSION_KEY, text)
      } catch { /* quota: skip */ }
    }, 800)
    return () => clearTimeout(t)
  }, [step, parsedFile, colMap, mode, target, locationCode, pinOverride, resolved, applyJobId])
  const forgetSession = () => { try { sessionStorage.removeItem(WIZARD_SESSION_KEY) } catch { /* unavailable */ } }

  // ── Upload ──
  const takeFile = useCallback(async (file: File) => {
    const lower = file.name.toLowerCase()
    if (file.size > MAX_BYTES) { setUploadError(`${file.name} is larger than 10 MB.`); return }
    if (lower.endsWith('.xls')) { setUploadError('Old .xls files are not read: open the file in Excel, save it as .xlsx (or export CSV), then try again.'); return }
    setUploadError(null)
    setBusy(true)
    const a = await api.parseFile(file)
    setBusy(false)
    if (!a.ok) { setUploadError(a.error); return }
    setParsedFile(a.value)
    const saved = loadSavedMapping(a.value.headers, store())
    setColMap(saved ?? autoMapHeaders(a.value.headers))
    if (saved) setNotice({ tone: 'success', words: 'The column mapping you used for these headers is back.' })
    setStep('MAP')
  }, [])
  const takeText = useCallback(async (text: string) => {
    if (!text.trim()) return
    // .txt so the server sniffs the delimiter: cells pasted from Excel are tab-separated.
    await takeFile(new File([text.trim()], 'pasted.txt', { type: 'text/plain' }))
  }, [takeFile])

  // ── Map → Resolve ──
  const toResolve = useCallback(async () => {
    if (!parsedFile || built.rows.length === 0) return
    saveMapping(parsedFile.headers, colMap, parsedFile.filename, store())
    setBusy(true)
    const a = await api.resolve(built.rows)
    setBusy(false)
    if (!a.ok) { setNotice({ tone: 'danger', words: a.error }); return }
    setResolved(a.value.map((r) => ({ ...r, _saveAlias: true })))
    setStep('RESOLVE')
  }, [parsedFile, built.rows, colMap])

  const assign = useCallback((idx: number, p: { productId: string; sku: string; name: string }) => {
    setResolved((rs) => rs.map((r, i) => (i === idx ? { ...r, _override: p, _skipped: false } : r)))
  }, [])
  const skip = useCallback((idx: number, skipped: boolean) => {
    setResolved((rs) => rs.map((r, i) => (i === idx ? { ...r, _skipped: skipped } : r)))
  }, [])
  const setSaveAlias = useCallback((idx: number, save: boolean) => {
    setResolved((rs) => rs.map((r, i) => (i === idx ? { ...r, _saveAlias: save } : r)))
  }, [])

  // ── Preview ──
  const previewWith = useCallback(async (payload: ResolvedRow[], jobId: string | null): Promise<boolean> => {
    const a = await api.preview({
      rows: payload, locationCode, mode, target,
      filename: parsedFile?.filename, fileKind: parsedFile?.kind, jobId: jobId ?? undefined,
    })
    if (!a.ok) { setNotice({ tone: 'danger', words: a.error }); return false }
    setRows(a.value.rows)
    setDraftJobId(a.value.jobId)
    return true
  }, [locationCode, mode, target, parsedFile])

  const toPreview = useCallback(async () => {
    setBusy(true)
    setConflict(null)
    // Aliases first, so the rows picked by hand resolve through them on the preview.
    const entries = aliasEntries(resolved)
    if (entries.length) await api.addAliases(entries)
    const ok = await previewWith(rowsForPreview(resolved), draftJobId)
    setBusy(false)
    if (ok) { setSkipErrors(false); setStep('PREVIEW') }
  }, [resolved, previewWith, draftJobId])

  // An edited Qty: shown at once, re-previewed after a pause; Apply waits (no stale apply).
  const editTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const draftRef = useRef(draftJobId)
  draftRef.current = draftJobId
  const editQty = useCallback((idx: number, text: string): boolean => {
    const v = qtyFromText(text)
    if (!v) return false
    setRows((rs) => rs.map((r) => (r._idx !== idx ? r : 'empty' in v ? { ...r, _qtyEmpty: true } : { ...r, quantity: v.qty, _qtyEmpty: false })))
    if ('empty' in v) return true
    setRecalculating(true)
    if (editTimer.current) clearTimeout(editTimer.current)
    editTimer.current = setTimeout(async () => {
      const current = rowsRef.current.map((r) => (r._idx === idx ? { ...r, quantity: v.qty, _qtyEmpty: false } : r))
      const empties = new Set(current.filter((r) => r._qtyEmpty).map((r) => r._idx))
      const ok = await previewWith(previewPayload(current), draftRef.current)
      // A row still waiting for its Qty keeps waiting after the re-preview.
      if (ok && empties.size) setRows((rs) => rs.map((r) => (empties.has(r._idx) ? { ...r, _qtyEmpty: true } : r)))
      setRecalculating(false)
    }, 600)
    return true
  }, [previewWith])
  useEffect(() => () => { if (editTimer.current) clearTimeout(editTimer.current) }, [])

  const reloadPreview = useCallback(async () => {
    setBusy(true)
    setConflict(null)
    // The old draft was used (or expired): a fresh preview makes a new one.
    await previewWith(previewPayload(rowsRef.current), null)
    setBusy(false)
  }, [previewWith])

  // ── Apply ──
  const applyNow = useCallback(async () => {
    if (busy || recalculating) return
    setBusy(true)
    setConflict(null)
    const a = await api.apply({
      rows: applyRows(rowsRef.current, skipErrors), locationCode, mode, target,
      pinOverride: target !== 'WAREHOUSE' ? pinOverride : false,
      filename: parsedFile?.filename, fileKind: parsedFile?.kind, jobId: draftJobId ?? undefined,
    })
    setBusy(false)
    if (!a.ok) {
      if (a.status === 409) setConflict(a.error)
      else setNotice({ tone: 'danger', words: a.error })
      return
    }
    setJob(null)
    setProgress({ jobId: a.value.jobId, status: 'APPLYING', total: a.value.total ?? rowsRef.current.length, processed: 0, succeeded: 0, failed: 0, skipped: 0, rowsPerSec: null, etaSeconds: null })
    setStep('APPLY')
  }, [busy, recalculating, skipErrors, locationCode, mode, target, pinOverride, parsedFile, draftJobId])

  // The progress, read every second until the job ends; then its rows for the done screen.
  const pollId = progress && !TERMINAL.has(progress.status) ? progress.jobId : null
  useEffect(() => {
    if (!pollId) return
    let alive = true
    const tick = async () => {
      const a = await api.progress(pollId)
      if (!alive || !a.ok) return
      setProgress((p) => (p && p.jobId === pollId ? a.value : p))
      if (TERMINAL.has(a.value.status)) {
        const d = await api.readJob(pollId)
        if (!alive) return
        if (d.ok) setJob(d.value)
        forgetSession()
        // A stock import moves the pool and may set Follow / Buffer: an open Stock or Sync control tab reads again now.
        emitInvalidation({ type: 'stock.adjusted', meta: { source: 'stock-import-apply', jobId: pollId } })
      }
    }
    void tick()
    const iv = setInterval(tick, 1000)
    return () => { alive = false; clearInterval(iv) }
  }, [pollId])

  const cancelJob = useCallback(async () => {
    if (!progress) return
    setCancelling(true)
    const a = await api.cancel(progress.jobId)
    setCancelling(false)
    setNotice(a.ok
      ? { tone: 'success', words: 'Cancel asked: the job stops after the batch it is writing. Rows already written stay.' }
      : { tone: 'danger', words: a.error })
  }, [progress])

  const reset = useCallback(() => {
    setStep('UPLOAD'); setParsedFile(null); setUploadError(null); setColMap({}); setMode('ADJUST'); setTarget('WAREHOUSE')
    setPinOverride(false); setResolved([]); setRows([]); setDraftJobId(null); setProgress(null); setJob(null)
    setCancelling(false); setSkipErrors(false); setConflict(null); setRecalculating(false)
    forgetSession()
  }, [])

  /** Retry a job's failed rows with the JOB's settings, back through Resolve (full checks again). */
  const retry = useCallback(async (j: ImportJob, results?: ImportJob['results']) => {
    const again: FileRow[] = retryRows(results ?? j.results ?? [], rowsRef.current)
    if (!again.length) return
    const settings = jobSettings(j)
    if (settings) {
      setMode(settings.mode); setTarget(settings.target)
      pickedLocation.current = true
      setLocationCodeState(settings.locationCode)
    }
    setBusy(true)
    const a = await api.resolve(again)
    setBusy(false)
    if (!a.ok) { setNotice({ tone: 'danger', words: a.error }); return }
    setResolved(a.value.map((r) => ({ ...r, _saveAlias: true })))
    setProgress(null); setJob(null); setDraftJobId(null); setRows([]); setConflict(null)
    setStep('RESOLVE')
  }, [])

  return {
    step, setStep, busy, parsedFile, uploadError, takeFile, takeText,
    colMap, setColMap, mode, setMode, target, setTarget, pinOverride, setPinOverride, locationCode, setLocationCode, built, toResolve,
    resolved, assign, skip, setSaveAlias, toPreview,
    rows, recalculating, editQty, skipErrors, setSkipErrors, conflict, reloadPreview, applyNow,
    progress, job, cancelling, cancelJob, retry, reset,
    notice, clearNotice: useCallback(() => setNotice(null), []),
  }
}
