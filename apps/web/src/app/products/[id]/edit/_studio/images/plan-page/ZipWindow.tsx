'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Download } from 'lucide-react'
import type { AmazonArchiveKind } from '@nexus/shared/media-plan-archive'

import { MediaRequestError } from '../ebay/transport'
import { Banner, Disclosure, Listbox, Modal, ProgressBar, useNarrow } from '@/design-system/components'
import { Button, Checkbox, SegmentedControl, Tag } from '@/design-system/primitives'
import { downloadArchive, prepareArchive, requestArchivePreview } from './archiveApi'
import { aboutBytes, filesByAsin, filesInWords, shrunk, zipBytes, type ArchivePreview, type ArchiveProfile, uploadSteps, unread } from './archiveModel'
import { photoOf } from './board'
import { sizeWords } from './libraryModel'
import type { MediaDestinationRow, MediaRead } from './model'
import { hasOwnMarket, slotIndex, slotName } from './places'
import { Photo } from './Press'
import w from './windows.module.css'
import touch from './finger.module.css'

export interface ZipAsk { d: MediaDestinationRow; market: string; /** "Only DE": the photos this market shows, not the ones of all markets. */ only: boolean }
type Kind = AmazonArchiveKind
interface Part { preview: ArchivePreview | null; error: string | null }
const EMPTY: Part = { preview: null, error: null }
/** Amazon takes a safety ZIP up to this size; the photos have the size Nexus makes at most (`limitBytes`). */
const SAFETY_MAX = 100_000_000

export interface ZipJob { name: string; received: number; total: number | null; made: boolean }

/**
 * The ZIP for Amazon (2026-12-24): what goes in, how big it is before anything is loaded, which photos go in as a smaller copy,
 * and what to do in Seller Central. The server makes the photos ready while the person reads; nothing is sent to Amazon.
 */
export function ZipWindow({ read, ask, onAsk, onClose, job, onDownload }: {
  read: MediaRead; ask: ZipAsk | null; onAsk(next: ZipAsk): void; onClose(): void
  /** The file that is being saved now; it goes on when the window closes. */
  job: ZipJob | null
  onDownload(files: Array<{ query: Parameters<typeof downloadArchive>[1]; filename: string }>, stale: () => void): void
}) {
  const phone = useNarrow()
  const [profile, setProfile] = useState<ArchiveProfile>('SMALL')
  const [on, setOn] = useState<Record<'photos' | 'safety', boolean>>({ photos: true, safety: true })
  const [parts, setParts] = useState<Record<'photos' | 'safety', Part>>({ photos: EMPTY, safety: EMPTY })
  const [again, setAgain] = useState(0)
  const turn = useRef(0)
  const own = !!ask && hasOwnMarket(read, ask.d, ask.market), kind: Kind = ask?.only && own ? 'country' : 'slots', rootId = read.rootId

  const query = useCallback((k: Kind) => ({ accountId: ask!.d.accountId, market: ask!.market, kind: k, size: profile }), [ask, profile])
  // The list stands at once; then the photos are made ready, 20 seconds at a time, and the size becomes exact.
  useEffect(() => {
    if (!ask) return
    const mine = ++turn.current, abort = new AbortController(), alive = () => turn.current === mine && !abort.signal.aborted
    const run = async (name: 'photos' | 'safety', k: Kind) => {
      setParts(p => ({ ...p, [name]: { ...p[name], error: null } }))
      try {
        const preview = await requestArchivePreview(rootId, query(k), abort.signal)
        if (!alive()) return
        setParts(p => ({ ...p, [name]: { preview, error: null } }))
        let ready = preview.size?.ready ?? 0
        for (let tries = 0; alive() && preview.files.length && ready < (preview.size?.photos ?? 0) && tries < 3;) {
          const next = await prepareArchive(rootId, query(k))
          if (!alive()) return
          setParts(p => ({ ...p, [name]: { ...p[name], preview: { ...preview, ...next } } }))
          if (next.photos.every(x => x.state !== 'WAITING')) break
          tries = next.size.ready > ready ? 0 : tries + 1
          ready = next.size.ready
        }
      } catch (e) { if (alive()) setParts(p => ({ ...p, [name]: { preview: p[name].preview, error: (e as Error).message } })) }
    }
    void run('photos', kind).then(() => alive() ? run('safety', 'safety') : undefined)
    return () => abort.abort()
  }, [ask, kind, query, rootId, again, read])
  useEffect(() => { if (!ask) setParts({ photos: EMPTY, safety: EMPTY }) }, [ask])

  const photos = parts.photos.preview, safety = parts.safety.preview
  const variants = read.family.variants, valueOf = (sku: string) => { const v = variants.find(x => x.sku === sku), key = v && read.family.defaultAxis ? v.values[read.family.defaultAxis] : null; return key ? read.family.valueLabels[key] ?? null : null }
  const many = useMemo(() => [...(on.photos && photos?.files.length ? [photos] : []), ...(on.safety && safety?.files.length ? [safety] : [])], [on, photos, safety])
  if (!ask) return <Modal open={false} onClose={onClose} title="Photos ZIP for Amazon" />
  const files = many.reduce((n, p) => n + p.files.length, 0), different = new Set(many.flatMap(p => p.files.map(f => f.assetId))).size
  const sizes = many.flatMap(p => p.size ?? []), about = sizes.length === many.length && many.length ? aboutBytes(sizes) : null
  const ready = sizes.reduce((n, x) => n + x.ready, 0), wanted = sizes.reduce((n, x) => n + x.photos, 0), tooBig = many.some(p => p.size && p.size.bytes > (p.kind === 'safety' ? SAFETY_MAX : p.size.limitBytes))
  const issues = [...new Set(many.flatMap(p => p.issues))], warnings = [...new Set(many.flatMap(p => p.warnings))], skipped = [...new Set([...(photos?.skipped ?? []), ...(safety?.skipped ?? [])])], broken = many.flatMap(p => (p.photos ?? []).filter(x => x.state === 'FAILED')), big = on.photos && photos ? shrunk(photos) : []
  const asins = new Set((photos?.files ?? safety?.files ?? []).map(f => f.asin)).size, error = parts.photos.error ?? parts.safety.error
  const loading = !photos && !parts.photos.error
  const held = job ? 'The last ZIP is being saved.' : loading ? 'Nexus looks at the photos.' : !on.photos && !on.safety ? 'Tick what you want first.' : !files ? 'There are no photos for this ZIP.' : issues.length ? 'Repair the photos named above first.' : broken.length ? 'A photo could not be read. It is named above.' : tooBig ? 'This ZIP is too big. Choose “Good and small”.' : null
  const download = () => onDownload(many.map(p => ({ query: { ...query(p.kind), digest: p.digest }, filename: p.filename })), () => setAgain(n => n + 1))
  const row = (name: 'photos' | 'safety', label: string, p: ArchivePreview | null, words: string) => <div>
    <Checkbox checked={on[name] && !!p?.files.length} disabled={!!p && !p.files.length} onChange={e => setOn(x => ({ ...x, [name]: e.target.checked }))} label={label} />
    <span>{p ? words : parts[name].error ?? 'Looking…'}</span><b>{p?.size && p.files.length ? zipBytes(p.size.bytes) : ''}</b>{p?.size && p.files.length ? <Tag>{name === 'safety' ? `Amazon’s limit ${zipBytes(SAFETY_MAX)}` : `Limit ${zipBytes(p.size.limitBytes)}`}</Tag> : <span />}
  </div>
  const guide = uploadSteps(kind, ask.market, { photos: on.photos && !!photos?.files.length, safety: on.safety && !!safety?.files.length })

  const choices = <><Listbox size={phone ? 'md' : 'sm'} width="auto" ariaLabel="Market" value={ask.market} onChange={market => onAsk({ ...ask, market })} options={ask.d.markets.map(m => ({ value: m, label: `Amazon ${m}` }))} />
    {own && <SegmentedControl size="sm" touch={phone} ariaLabel="Which photos" value={ask.only ? 'only' : 'all'} onChange={v => onAsk({ ...ask, only: v === 'only' })} options={[{ value: 'all', label: 'All markets' }, { value: 'only', label: `Only ${ask.market}` }]} />}</>
  return <Modal open onClose={onClose} size={phone ? 'xxl' : 'xl'} title={`Photos ZIP for Amazon · ${kind === 'country' ? ask.market : `all markets, by ${ask.market}`}`} subtitle={`${read.name ?? read.sku} · ${variants.length || 1} SKU${variants.length === 1 || !variants.length ? '' : 's'} · ${loading ? 'counting the ASINs' : skipped.length ? `${skipped.length} without an ASIN` : 'all of them have an ASIN'}`}
    headerActions={phone ? undefined : choices}
    footer={<>
      <span className={w.footText}>{job ? 'You can close this window. Keep the page open until the file is saved.' : 'Nexus makes the ZIP on its server. Nothing is sent to Amazon.'}</span>
      <Button touch={phone} variant="secondary" onClick={onClose}>{job ? 'Close' : 'Cancel'}</Button>
      <Button touch={phone} variant="primary" heldReason={held} onClick={download}><Download size={15} aria-hidden />{job ? job.made ? `Saving · ${zipBytes(job.received)}${job.total ? ` of ${zipBytes(job.total)}` : ''}` : 'Making the ZIP …' : `Download${about ? ` · ${about}` : ''}`}</Button>
    </>}>
    <div className={w.body}>
      {phone && <div className={w.zipSize}>{choices}</div>}
      {error && <Banner tone="danger" title="The list could not be made" action={<Button className={touch.finger} size="sm" variant="secondary" onClick={() => setAgain(n => n + 1)}>Try again</Button>}>{error}</Banner>}
      {issues.length > 0 && <Banner tone="danger" title="Repair these photos first"><ul className={w.zipList}>{issues.map(x => <li key={x}>{x}</li>)}</ul></Banner>}
      {broken.length > 0 && <Banner tone="danger" title={`${broken.length} photo${broken.length === 1 ? '' : 's'} could not be read`} action={<Button className={touch.finger} size="sm" variant="secondary" onClick={() => setAgain(n => n + 1)}>Try again</Button>}><ul className={w.zipList}>{unread(broken.map(b => ({ name: photoOf(read, b.assetId)?.label ?? b.photo, why: b.error ?? 'It is not readable.' }))).map(x => <li key={x}>{x}</li>)}</ul></Banner>}
      <div className={w.zipFacts} role="status">
        <div><b>{loading ? '…' : files.toLocaleString('en-US')}</b><span>file{files === 1 ? '' : 's'}</span></div>
        <div><b>{loading ? '…' : different.toLocaleString('en-US')}</b><span>different photos</span></div>
        <div data-tone={tooBig ? 'bad' : about ? 'good' : undefined}><b>{about ? about.replace('about ', '') : '…'}</b><span>{tooBig ? 'too big' : about?.startsWith('about') ? 'all together, about' : 'all together'}</span></div>
      </div>
      {wanted > 0 && ready < wanted && !broken.length && <div><ProgressBar ariaLabel="Photos made ready" value={ready / wanted * 100} /><p className={w.small}>{ready} of {wanted} photos are ready. You can press Download now: Nexus makes the rest first.</p></div>}
      <div className={w.zipRows}>
        {row('photos', 'Photos', photos, photos?.files.length ? `${photos.files.length} files · ${filesInWords(photos.files, valueOf, n => n === 1 ? 'size' : 'sizes')}` : 'No photos')}
        {row('safety', 'Safety labels', safety, safety?.files.length ? `${safety.files.length} files · ${new Set(safety.files.map(f => f.slot)).size} labels × ${new Set(safety.files.map(f => f.asin)).size} ASINs` : 'No safety labels. Put them in the row Safety.')}
      </div>
      <div className={w.zipSize}>
        <span className={w.label}>Photo size</span>
        <SegmentedControl size="sm" touch={phone} wrap ariaLabel="Photo size" value={profile} onChange={v => setProfile(v as ArchiveProfile)} options={[{ value: 'SMALL', label: 'Good and small · 2,500 px' }, { value: 'MAX', label: 'As big as Amazon takes' }]} />
        <span className={w.small}>{profile === 'SMALL' ? 'Buyers can zoom from 1,000 px. A good photo goes in as it is.' : 'Up to 10 MB for each photo. The upload takes longer.'}</span>
      </div>
      {big.length > 0 && <section className={w.zipBig}>
        <h3 className={w.h}>{big.length} photo{big.length === 1 ? ' is' : 's are'} over 10 MB, so a smaller copy goes in <small>Your originals stay in the library.</small></h3>
        <ul>{big.map(p => <li key={p.assetId}>
          <span className={w.shot}><Photo photo={photoOf(read, p.assetId)} px={80} /></span><span><b title={p.photo}>{photoOf(read, p.assetId)?.label ?? p.photo}</b>{where(read, photos!, p.assetId, p.slots)}</span>
          <span>{sizeWords(p.source.bytes)}{p.source.width ? ` · ${Math.max(p.source.width, p.source.height ?? 0).toLocaleString('en-US')} px` : ''}</span><ArrowRight size={14} aria-label="becomes" />
          <b>{p.state === 'READY' && p.bytes ? `${sizeWords(p.bytes)}${p.width ? ` · ${Math.max(p.width, p.height ?? 0).toLocaleString('en-US')} px` : ''}` : 'being made'}</b><span>{p.files} file{p.files === 1 ? '' : 's, one for each size'}</span>
        </li>)}</ul>
      </section>}
      {warnings.length > 0 && <Banner tone="warning" title={`${warnings.length} thing${warnings.length === 1 ? '' : 's'} to look at. The ZIP works all the same.`}><ul className={w.zipList}>{warnings.map(x => <li key={x}>{x}</li>)}</ul></Banner>}
      {skipped.length > 0 && <Banner tone="warning" title={`${skipped.length} SKU${skipped.length === 1 ? ' is' : 's are'} left out`}><ul className={w.zipList}>{skipped.map(x => <li key={x}>{x}</li>)}</ul></Banner>}
      {files > 0 && <>
        <p className={w.small}>Amazon wants one file for each ASIN and slot, so the same photo can be in the ZIP up to {asins} time{asins === 1 ? '' : 's'}.</p>
        <Disclosure summary={`Every file, by ASIN · ${files}`}><ul className={w.zipList}>{many.flatMap(p => filesByAsin(p.files)).map((g, i) => <li key={`${g.asin}:${i}`}><b className={w.mono}>{g.asin}</b> {g.skus.join(', ')}: {g.files.map(f => `${f.slot} ${photoOf(read, f.assetId)?.label ?? f.photo}`).join(', ')}</li>)}</ul></Disclosure>
      </>}
      {kind === 'slots' && photos?.sameAsApi !== true && ask.only && !own && <Banner tone="neutral">Amazon {ask.market} has no photos of its own. It shows the photos of all markets, and Publish photos sends them.</Banner>}
      <ol className={w.zipSteps}>{guide.steps.map((step, i) => <li key={step}><b>{i + 1}</b><span>{step}</span></li>)}</ol>
      {guide.care && <p className={w.small}>{guide.care}</p>}
    </div>
  </Modal>
}

/** "Black · 3": where a photo stands in this ZIP. */
function where(read: MediaRead, preview: ArchivePreview, assetId: string, slots: readonly string[]): string {
  const skus = new Set(preview.files.filter(f => f.assetId === assetId).flatMap(f => f.skus)), values = [...new Set(read.family.variants.filter(v => skus.has(v.sku)).map(v => read.family.defaultAxis ? v.values[read.family.defaultAxis] : null))].map(v => v ? read.family.valueLabels[v] ?? '' : '').filter(Boolean)
  return [values.length > 2 ? `${values.length} colours` : values.join(', '), slots.map(x => { const at = slotIndex('AMAZON', x); return at === null ? x : slotName(at) }).join(', ')].filter(Boolean).join(' · ')
}
export const isStale = (e: unknown) => e instanceof MediaRequestError && e.status === 409
export const needsTime = (e: unknown) => e instanceof MediaRequestError && e.status === 503
