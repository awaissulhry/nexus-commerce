'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { MediaSetRef } from '@nexus/shared/media-plan'

import { Banner, FileDropzone, JobProgress, Modal, Thumbnail } from '@/design-system/components'
import { Button, Input, Radio, SegmentedControl, Select, Tag } from '@/design-system/primitives'

import { apiSend, routes } from '../api'
import { CHANNEL_LABEL, destinationCells, destinationLabel, setRows, swatchRows, type LayerView, type MediaChannel, type MediaRead } from './model'
import { fileNameContext, libraryUpdate, placedAsset, placementOps, rowFromFile, versionRows, type UploadRow } from './uploadModel'
import { uploadPhoto } from './uploadApi'
import { pool, sortFiles, UPLOADS_AT_ONCE } from './uploadFiles'
import type { MediaPlanState } from './useMediaPlan'
import styles from './planPage.module.css'

const LANGUAGES: Array<[string, string]> = [['zxx', 'No text'], ['mul', 'Several languages'], ['it', 'Italian'], ['de', 'German'], ['fr', 'French'],
  ['es', 'Spanish'], ['en', 'English'], ['nl', 'Dutch'], ['pl', 'Polish'], ['sv', 'Swedish']]
const languageLabel = (tag: string) => LANGUAGES.find(([t]) => t === tag)?.[1] ?? tag.toUpperCase()
const OPS_PER_EDIT = 50

type Where = 'SHARED' | 'CHANNEL' | 'LISTING'
type Phase = 'idle' | 'working' | 'placing' | 'done'
interface Done { placed: number; fresh: number; skipped: string[]; refs: MediaSetRef[]; steps: number; undone: boolean }

export interface UploadDialogProps {
  read: MediaRead
  plan: MediaPlanState
  open: boolean
  /** Files dropped on the page before the dialog opened. */
  files: File[]
  /** What the page shows: the photos go there unless another place is chosen (it always said Shared, 2026-12-24). */
  start?: LayerView
  onClose(): void
  onReview?(): void
}

/**
 * Images rebuild P4b — "Upload photos" (PLAN.md §4.6, §5.5; the PSIE dialog pattern): drop files, see what each file
 * name says (set, position, language) and what the library's duplicate check found, change any guess, then place them
 * all in one step. Nothing is sent to a channel. Cancel removes the photos this window added to the library.
 */
export function UploadDialog({ read, plan, open, files, start, onClose, onReview }: UploadDialogProps) {
  const [rows, setRows_] = useState<UploadRow[]>([])
  const [where, setWhere] = useState<Where>('SHARED')
  const channels = useMemo(() => [...new Set(read.destinations.filter(d => d.targetable).map(d => d.channel))], [read.destinations])
  const [channel, setChannel] = useState<MediaChannel>(channels[0] ?? 'EBAY')
  const listings = read.destinations.filter(d => d.targetable)
  const [destination, setDestination] = useState<string>(listings[0]?.key ?? '')
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [started, setStarted] = useState<number | null>(null)
  const fileOf = useRef(new Map<string, File>())
  const previews = useRef(new Set<string>())
  // Four at a time: the server holds a lock for the same file, so two uploads of the same photo are one photo.
  const uploads = useRef(pool(UPLOADS_AT_ONCE))
  const running = useRef(new Set<Promise<unknown>>())
  const [left, setLeft] = useState<string[]>([])
  const context = useMemo(() => fileNameContext(read), [read])
  const rowsRef = useRef(rows)
  rowsRef.current = rows

  const view: LayerView = where === 'SHARED' ? { layer: 'SHARED' } : where === 'CHANNEL' ? { layer: 'CHANNEL', channel } : { layer: 'LISTING', destination, ...(start?.layer === 'LISTING' && start.market && start.destination === destination ? { market: start.market } : {}) }
  const patch = useCallback((key: string, change: Partial<UploadRow>) => setRows_(list => list.map(r => r.key === key ? { ...r, ...change } : r)), [])

  /** One file to the library: its duplicate check and the same file's lock are on the server. Also "Try again". */
  const send = useCallback((key: string, force = false) => {
    const file = fileOf.current.get(key)
    if (!file) return
    patch(key, { status: { kind: 'uploading' } })
    const job = uploads.current.add(async () => {
      let status = await uploadPhoto(read.rootId, file, force)
      // Language versions look alike (a size chart in IT and DE): a file in another language than the photo it looks
      // like is a version of it, not a duplicate — it is uploaded, and the version group joins them.
      if (status.kind === 'similar') {
        const candidate = status.candidate.id
        const mine = rowsRef.current.find(r => r.key === key)?.language ?? 'zxx'
        const theirs = rowsRef.current.find(r => placedAsset(r) === candidate)?.language ?? read.library.find(a => a.id === candidate)?.languageTag ?? 'zxx'
        if (mine !== 'zxx' && theirs !== 'zxx' && mine !== theirs) { patch(key, { choice: 'upload' }); status = await uploadPhoto(read.rootId, file, true) }
      }
      patch(key, { status })
    })
    running.current.add(job)
    void job.catch(() => undefined).finally(() => running.current.delete(job))
  }, [patch, read.library, read.rootId])

  const add = useCallback((list: File[]) => {
    const { take: images, left: out } = sortFiles(list)
    setLeft(out)
    if (!images.length) return
    setError(null); setDone(null); setPhase('working'); setStarted(s => s ?? Date.now())
    const made = images.map(file => {
      const key = crypto.randomUUID()
      fileOf.current.set(key, file)
      const preview = URL.createObjectURL(file)
      previews.current.add(preview)
      return rowFromFile(key, file.name, preview, context)
    })
    setRows_(current => [...current, ...made])
    for (const row of made) send(row.key)
  }, [context, send])

  // A new opening starts from the files dropped on the page; closing frees the previews.
  useEffect(() => {
    if (!open) return
    setRows_([]); setDone(null); setError(null); setPhase('idle'); setStarted(null); setLeft([]); fileOf.current.clear()
    if (start?.layer === 'LISTING' && listings.some(d => d.key === start.destination)) { setWhere('LISTING'); setDestination(start.destination) }
    else if (start?.layer === 'CHANNEL') { setWhere('CHANNEL'); setChannel(start.channel) } else setWhere('SHARED')
    if (files.length) add(files)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { for (const url of previews.current) URL.revokeObjectURL(url); previews.current.clear() }, [open])

  const uploading = rows.some(r => r.status.kind === 'waiting' || r.status.kind === 'uploading')
  useEffect(() => { if (phase === 'working' && !uploading) setPhase('idle') }, [phase, uploading])

  const counts = {
    files: rows.length,
    fresh: rows.filter(r => r.status.kind === 'new').length,
    exact: rows.filter(r => r.status.kind === 'exact').length,
    similar: rows.filter(r => r.status.kind === 'similar').length,
    failed: rows.filter(r => r.status.kind === 'failed').length,
  }
  const placement = useMemo(() => placementOps(read, view, rows), [read, rows, where, channel, destination]) // eslint-disable-line react-hooks/exhaustive-deps
  // What Place will really do: photos going into sets (versions and photos already there are not counted) and swatches.
  const placing = placement.sets.reduce((n, s) => n + s.count, 0) + placement.ops.filter(op => op.op === 'swatch').length

  // Language versions a market lacks show that market the nearest version (D6) — said before placing, not after.
  const versionNotes = useMemo(() => {
    const markets = [...new Set(read.destinations.flatMap(d => d.languages).filter(l => l !== 'mul' && l !== 'zxx'))]
    return versionRows(rows.filter(r => placedAsset(r))).flatMap(keys => {
      const group = rows.filter(r => keys.includes(r.key))
      const have = new Set(group.map(r => r.language))
      const missing = markets.filter(l => !have.has(l))
      const shown = group.find(r => r.language === read.mainLanguage) ?? group[0]
      return missing.length ? [`${group[0].base.replace(/-/g, ' ')}: no ${missing.map(l => l.toUpperCase()).join(', ')} version yet — ${missing.length === 1 ? 'that market shows' : 'those markets show'} the ${languageLabel(shown.language)} one until you add ${missing.length === 1 ? 'it' : 'them'}.`] : []
    })
  }, [read.destinations, read.mainLanguage, rows])

  const setOptions = [...setRows(read, view, { skus: true }).filter(r => r.kind !== 'sku' || rows.some(x => x.set === r.ref)).map(r => ({ value: r.ref as string, label: r.label })),
    ...swatchRows(read, view).map(s => ({ value: `swatch:${s.value}`, label: `${s.label} swatch` }))]

  const place = async () => {
    setPhase('placing'); setError(null)
    const update = libraryUpdate(rows)
    if (update.languages.some(l => l.languageTag !== 'zxx') || update.groups.length) {
      const res = await apiSend<unknown>(`/api/products/${encodeURIComponent(read.rootId)}/media/library`, 'PATCH', update)
      if (!res.ok) { setError(res.message); setPhase('idle'); return }
    }
    const fresh = (await plan.reload(true)) ?? read
    const planned = placementOps(fresh, view, rows)
    const parts: typeof planned.ops[] = []
    for (let i = 0; i < planned.ops.length; i += OPS_PER_EDIT) parts.push(planned.ops.slice(i, i + OPS_PER_EDIT))
    for (const [i, ops] of parts.entries()) {
      const outcome = await plan.edit(view, ops, parts.length > 1 ? `Place photos (${i + 1} of ${parts.length})` : `Place ${placing} photo${placing === 1 ? '' : 's'}`)
      if (!outcome.ok) { setError(outcome.message); setPhase('idle'); return }
    }
    const placedNow = planned.sets.reduce((n, set) => n + set.count, 0) + planned.ops.filter(op => op.op === 'swatch').length
      + versionRows(rows.filter(r => placedAsset(r))).reduce((n, keys) => n + keys.length - 1, 0)
    setDone({ placed: placedNow, fresh: counts.fresh, skipped: planned.skipped, refs: planned.sets.map(s => s.ref), steps: parts.length, undone: false })
    setPhase('done')
  }

  /** The photos this window added leave the library again (a photo that was already there stays). */
  const removeAdded = async () => {
    await Promise.allSettled([...running.current])
    const added = rowsRef.current.flatMap(r => r.status.kind === 'new' ? [r.status.assetId] : [])
    for (const id of added) await apiSend<unknown>(routes.masterImage(read.rootId, id), 'DELETE')
    if (added.length) await plan.reload(true)
  }

  // Leaving the page keeps what arrived (2026-12-24): the photos stay in the library, not placed. They were deleted before, and
  // a photo another person had placed meanwhile could go with them. Only Cancel removes the photos this window added.
  /** Cancel before placing removes what this window added. */
  const cancel = async () => {
    if (phase !== 'done' && rows.some(r => r.status.kind === 'new' || r.status.kind === 'uploading')) { setPhase('placing'); await removeAdded() }
    onClose()
  }

  const followers = done ? read.destinations.filter(d => d.targetable && destinationCells(read, d).some(c => done.refs.includes(c.ref)
    && (view.layer === 'SHARED' ? c.source === 'shared' : view.layer === 'CHANNEL' ? c.source === 'channel' && d.channel === view.channel : d.key === view.destination))).length : 0

  // A list, not a grid: every choice is a native Tab stop, in order, and the lines stack on a phone.
  const columns: Array<{ key: string; label: string; render(row: UploadRow): ReactNode }> = [
    { key: 'photo', label: 'Photo', render: r => <Thumbnail src={r.preview} alt={r.fileName} hoverPreview={false} /> },
    { key: 'file', label: 'File', render: r => <span className={styles.uploadFile}><span>{r.fileName}</span><span className={styles.muted}>{r.reason}</span></span> },
    { key: 'set', label: 'Set', render: r => <Select size="xs" aria-label={`Set for ${r.fileName}`} value={r.swatch ? `swatch:${r.set.slice('value:'.length)}` : r.set} disabled={phase === 'placing' || phase === 'done'}
      onChange={e => { const v = e.target.value; patch(r.key, v.startsWith('swatch:') ? { set: `value:${v.slice('swatch:'.length)}` as MediaSetRef, swatch: true } : { set: v as MediaSetRef, swatch: false }) }}>
      {setOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select> },
    { key: 'position', label: 'Position', render: r => r.swatch ? '—' : <Input size="xs" type="number" min={1} max={24} inputMode="numeric" aria-label={`Position of ${r.fileName}`} placeholder="End"
      value={r.position ?? ''} disabled={phase === 'placing' || phase === 'done'}
      onChange={e => { const n = Number(e.target.value); patch(r.key, { position: e.target.value === '' || !Number.isInteger(n) || n < 1 ? null : n }) }} /> },
    { key: 'language', label: 'Language', render: r => <Select size="xs" aria-label={`Language of ${r.fileName}`} value={r.language} disabled={phase === 'placing' || phase === 'done' || r.status.kind === 'exact' || r.status.kind === 'similar'}
      onChange={e => patch(r.key, { language: e.target.value })}>
      {LANGUAGES.map(([tag, label]) => <option key={tag} value={tag}>{label}</option>)}
    </Select> },
    { key: 'status', label: 'Status', render: r => {
      const s = r.status
      if (s.kind === 'waiting') return <span className={styles.muted}>Waiting</span>
      if (s.kind === 'uploading') return <span className={styles.muted}>Uploading…</span>
      if (s.kind === 'new') return <Tag tone="success">New</Tag>
      if (s.kind === 'exact') return <span className={styles.uploadStatus}><Tag tone="neutral">Already in the library</Tag><span className={styles.muted}>That photo is used.</span></span>
      if (s.kind === 'failed') return <span className={styles.uploadStatus}><Tag tone="danger">Not uploaded</Tag><span className={styles.refusal}>{s.message}</span>
        <span className={styles.cell}><Button size="xs" variant="secondary" onClick={() => { setPhase('working'); send(r.key) }}>Try again</Button>
          <Button size="xs" variant="ghost" onClick={() => { fileOf.current.delete(r.key); setRows_(list => list.filter(x => x.key !== r.key)) }}>Leave it out</Button></span></span>
      return <span className={styles.uploadStatus}>
        <span className={styles.cell}><Thumbnail src={s.candidate.url} alt={s.candidate.label} /> Looks like {s.candidate.label}</span>
        <span className={styles.muted}>Another language of that photo? Choose Upload anyway.</span>
        <SegmentedControl size="sm" ariaLabel={`What to do with ${r.fileName}`} value={r.choice} disabled={phase === 'placing' || phase === 'done'}
          onChange={v => { if (v === 'upload') { patch(r.key, { choice: 'upload' }); send(r.key, true) } else patch(r.key, { choice: 'use' }) }}
          options={[{ value: 'use', label: 'Use that photo' }, { value: 'upload', label: 'Upload anyway' }]} />
      </span>
    } },
  ]

  // Every file the window will use, then where they go: language versions of one photo are placed once, as versions.
  const versionExtras = versionRows(rows.filter(r => placedAsset(r))).reduce((n, keys) => n + keys.length - 1, 0)
  const swatches = placement.ops.filter(op => op.op === 'swatch').length
  const usedFiles = placing + versionExtras
  const placeLabel = usedFiles ? `Place ${usedFiles} file${usedFiles === 1 ? '' : 's'}` : 'Nothing to place'
  /** Where they go, beside the button (it wraps on a phone; the button stays short). */
  const placeDetail = [...placement.sets.map(s => `${s.label} ${s.count}`), ...(versionExtras ? [`${versionExtras} language version${versionExtras === 1 ? '' : 's'}`] : []),
    ...(swatches ? [`${swatches} swatch${swatches === 1 ? '' : 'es'}`] : [])].join(' · ')
  const footer = phase === 'done' && done ? <>
    {done.steps === 1 && !done.undone && <Button size="sm" variant="secondary" onClick={() => { plan.undo(); setDone({ ...done, undone: true }) }}>Undo</Button>}
    {done.undone && done.fresh > 0 && <Button size="sm" variant="secondary" onClick={() => void removeAdded().then(onClose)}>Remove the {done.fresh} new photo{done.fresh === 1 ? '' : 's'} from the library</Button>}
    {onReview && !done.undone && <Button size="sm" variant="secondary" onClick={() => { onClose(); onReview() }}>Review &amp; publish</Button>}
    <span className={styles.spacer} />
    <Button size="sm" variant="primary" onClick={onClose}>Done</Button>
  </> : <>
    <span className={styles.uploadFooterNote}>
      {placeDetail && <span>{placeDetail}</span>}
      {counts.fresh > 0 && <span className={styles.muted}>Cancel removes the {counts.fresh} photo{counts.fresh === 1 ? '' : 's'} this window added.</span>}
    </span>
    <Button size="sm" variant="secondary" disabled={phase === 'placing'} onClick={() => void cancel()}>Cancel</Button>
    <Button size="sm" variant="primary" disabled={!placing || uploading || phase === 'placing'} onClick={() => void place()}>{phase === 'placing' ? 'Placing…' : placeLabel}</Button>
  </>

  return <Modal open={open} onClose={() => { if (phase !== 'placing') void cancel() }} size="xxl" title={phase === 'done' ? 'Photos placed' : rows.length ? `Add ${rows.length} file${rows.length === 1 ? '' : 's'}` : 'Upload photos'}
    subtitle={rows.length ? undefined : 'Name files like "gale-nero-01.jpg" or "size-chart-de.jpg": the set, the position and the language are read from the name.'} footer={footer}>
    <div className={styles.compareBody}>
      {error && <Banner tone="danger" title="This did not work" onDismiss={() => setError(null)}>{error}</Banner>}
      {left.length > 0 && <Banner tone="warning" title={`${left.length} file${left.length === 1 ? ' was' : 's were'} left out`} onDismiss={() => setLeft([])}>{left.join(' ')}</Banner>}
      {phase === 'done' && done ? <Banner tone="success" title={done.undone ? 'Placement undone' : `${done.placed} file${done.placed === 1 ? '' : 's'} placed${done.fresh ? ` (${done.fresh} new in the library)` : ''}`}>
        {done.undone ? 'The sets are as they were. The new photos stay in the library, unused.'
          : `${followers} destination${followers === 1 ? '' : 's'} follow${followers === 1 ? 's' : ''} them. Nothing was sent to a channel.${done.skipped.length ? ` Already in their set, so skipped: ${done.skipped.join(', ')}.` : ''}`}
      </Banner> : <>
        {/* No `accept`: the drop area refuses ALL files when one of them is a video. Each file is sorted, and named, in `add`. */}
        <FileDropzone multiple disabled={phase === 'placing'} onFiles={add}
          hint={rows.length ? 'Drop more files here.' : 'Or drop files anywhere on the Media page. Unknown names go to Common, where one click moves them.'} />
        {rows.length > 0 && <>
          <p className={styles.muted} role="status">{[
            `${counts.files} file${counts.files === 1 ? '' : 's'}`, `${counts.fresh} new`,
            ...(counts.exact ? [`${counts.exact} already in the library`] : []),
            ...(counts.similar ? [`${counts.similar} look${counts.similar === 1 ? 's' : ''} like a photo you have`] : []),
            ...(counts.failed ? [`${counts.failed} not uploaded`] : []),
          ].join(' · ')}</p>
          {uploading && started && <JobProgress label="Uploading to the library" value={rows.filter(r => !['waiting', 'uploading'].includes(r.status.kind)).length} max={rows.length}
            detail={`${rows.filter(r => !['waiting', 'uploading'].includes(r.status.kind)).length} of ${rows.length} files`} startedAt={started} />}
          <fieldset className={styles.uploadWhere} disabled={phase === 'placing'}>
            <legend className={styles.control}>Put them in</legend>
            <Radio name="upload-where" label="Shared — every channel" checked={where === 'SHARED'} onChange={() => setWhere('SHARED')} />
            <span className={styles.cell}>
              <Radio name="upload-where" label="One channel" checked={where === 'CHANNEL'} onChange={() => setWhere('CHANNEL')} />
              {where === 'CHANNEL' && <Select size="sm" aria-label="Channel" value={channel} onChange={e => setChannel(e.target.value as MediaChannel)}>
                {channels.map(c => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}
              </Select>}
            </span>
            <span className={styles.cell}>
              <Radio name="upload-where" label="One listing" checked={where === 'LISTING'} onChange={() => setWhere('LISTING')} />
              {where === 'LISTING' && <Select size="sm" aria-label="Listing" value={destination} onChange={e => setDestination(e.target.value)}>
                {listings.map(d => <option key={d.key} value={d.key}>{destinationLabel(d)}</option>)}
              </Select>}
            </span>
          </fieldset>
          {versionNotes.map(note => <Banner key={note} tone="warning">{note}</Banner>)}
          <div className={styles.uploadTable}>
            <div className={styles.uploadHead} aria-hidden>{columns.map(c => <span key={c.key}>{c.label}</span>)}</div>
            <ul className={styles.uploadLines} aria-label="Files to place">
              {rows.map(r => <li key={r.key} className={styles.uploadLine}>{columns.map(c => <div key={c.key} className={styles.uploadCell} data-col={c.key}>
                {['set', 'position', 'language'].includes(c.key) && <span className={styles.uploadLabel} aria-hidden>{c.label}</span>}{c.render(r)}
              </div>)}</li>)}
            </ul>
          </div>
        </>}
      </>}
    </div>
  </Modal>
}
