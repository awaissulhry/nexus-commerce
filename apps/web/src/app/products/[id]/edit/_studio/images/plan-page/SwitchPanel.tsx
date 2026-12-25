'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChannelMediaLayout, MediaAsset, MediaCheck } from '@nexus/shared/media-plan-channels'

import { Banner, MediaStrip } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, Spinner } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'

import { apiGet, apiSend } from '../api'
import { CHANNEL_LABEL, checkCounts, layoutSummary, type MediaChannel } from './model'
import styles from './planPage.module.css'

interface PreviewDestination {
  key: string; channel: MediaChannel; marketplace: string; markets: string[]; accountLabel: string | null
  alias: { id: string; label: string } | null; source: string; layout: ChannelMediaLayout; checks: MediaCheck[]
}
/** One place that would not keep its photos of today: today → after the start, what would stop a publish, what cannot be read. */
export interface PlaceToDecide {
  key: string; stops: string[]; notes: string[]
  changes: Array<{ market: string | null; who: string | null; whole: boolean; kind: 'photos' | 'mark' | 'safety'; before: string[]; after: string[] }>
}
type SwitchPreview = { rootId: string; switched: true } | {
  rootId: string; switched: false; revision: string; sharedSource: string; imports: number; report: string[]; decide: PlaceToDecide[]; undone: boolean
  layers: Array<{ key: string; label: string; source: string }>; destinations: PreviewDestination[]; assets: Record<string, MediaAsset>
}

/** The photos a layout would send first, in order — for the preview's strip. */
function firstPhotos(layout: ChannelMediaLayout): string[] {
  if ('gallery' in layout) return [...layout.gallery, ...layout.sets.flatMap(s => s.items)]
  if ('items' in layout) return [...(layout.parent ? Object.values(layout.parent.slots) : []), ...layout.items.flatMap(i => Object.values(i.slots))].filter((id): id is string => !!id)
  if ('media' in layout) return layout.media
  return layout.images
}

type DecideRow = { id: string; place: string; before: string[]; after: string[]; text: string[] }
/** The rows a person reads before the start: one per difference, the place named once in each. */
export function decideRows(decide: readonly PlaceToDecide[], placeName: (key: string, market: string | null) => string, channelOf: (key: string) => MediaChannel): DecideRow[] {
  return decide.flatMap(place => {
    const channel = channelOf(place.key), text = [...place.stops.map(stop => `${CHANNEL_LABEL[channel]} would stop the next publish: ${stop}`), ...place.notes]
    const rows = place.changes.map((change, i) => {
      const what = change.kind === 'safety' ? 'safety photos' : change.kind === 'mark' ? (channel === 'AMAZON' ? 'colour swatch' : 'photo of the size') : change.whole && channel === 'AMAZON' ? 'main product' : change.whole ? 'photos of the listing' : ''
      return { id: `${place.key}|${i}`, place: [placeName(place.key, change.market), change.who, what].filter(Boolean).join(' · '), before: change.before, after: change.after, text: i ? [] : text }
    })
    return rows.length ? rows : [{ id: place.key, place: placeName(place.key, null), before: [], after: [], text }]
  })
}

/**
 * P3a/P3b — a family not on the photo plan yet: what each destination would get, next to where its photos come from
 * today, and ONE explicit switch (docs/images-studio-rebuild/P3-PLAN.md). The switch writes the plan only; nothing is
 * sent to any channel, and publishing stays its own step. Every place keeps its photos of today; one that cannot is
 * shown first, old → new, and then the product does not start by itself.
 */
export function SwitchPanel({ productId, onSwitched }: { productId: string; onSwitched(): void }) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; preview: SwitchPreview }>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setState({ status: 'loading' })
    const res = await apiGet<SwitchPreview>(`/api/products/${encodeURIComponent(productId)}/media/switch-preview`)
    setState(res.ok ? { status: 'ready', preview: res.data } : { status: 'error', message: res.message })
  }, [productId])
  useEffect(() => { void load() }, [load])
  // Someone else switched it meanwhile: show the page.
  useEffect(() => { if (state.status === 'ready' && state.preview.switched) onSwitched() }, [state, onSwitched])

  const start = useCallback(async (revision: string) => {
    setBusy(true); setError(null)
    const res = await apiSend<{ layers: number; imported: number; report: string[] }>(`/api/products/${encodeURIComponent(productId)}/media/switch`, 'POST', { revision })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      // The preview went stale (someone changed the photos): show the new one.
      if (res.status === 409) void load()
      return
    }
    onSwitched()
  }, [load, onSwitched, productId])
  // Nothing to read and nothing to decide: the product starts by itself. It writes the photo plan only; no channel hears of
  // it, and each place goes on getting its photos of today. A product that a person put back waits for a person.
  const canEdit = usePermission('products.images.edit'), started = useRef(false)
  const calm = state.status === 'ready' && !state.preview.switched && !state.preview.report.length && !state.preview.decide.length && !state.preview.undone ? state.preview.revision : null
  useEffect(() => { if (calm && canEdit && !started.current) { started.current = true; void start(calm) } }, [calm, canEdit, start])

  if (state.status === 'loading' || (calm && busy)) return <section className={styles.switch} aria-busy="true"><span className={styles.muted}><Spinner size={14} /> Getting the photos of this product ready…</span></section>
  if (state.status === 'error') return <Banner tone="danger" title="The photo plan preview could not be built" action={<Button size="sm" variant="secondary" onClick={() => void load()}>Try again</Button>}>{state.message}</Banner>
  const preview = state.preview
  if (preview.switched) return null

  const url = (id: string) => preview.assets[id]?.url ?? null
  const nameOf = (d: PreviewDestination, market: string | null = null) => `${CHANNEL_LABEL[d.channel]}${market ? ` ${market}` : d.marketplace === 'GLOBAL' ? d.channel === 'AMAZON' ? ` (${d.markets.join(' ')})` : '' : ` ${d.marketplace}`} · ${d.accountLabel ?? 'Unknown account'}${d.alias ? ` · ${d.alias.label}` : ''}`
  const strip = (label: string, ids: string[]) => ids.length ? <MediaStrip label={label} limit={8} items={ids.map(id => ({ id, type: preview.assets[id]?.mediaType ?? 'IMAGE', preview: url(id), alt: preview.assets[id]?.label }))} /> : <span className={styles.muted}>No photos</span>
  const placeOf = (key: string) => preview.destinations.find(d => d.key === key)
  const toDecide = decideRows(preview.decide, (key, market) => { const d = placeOf(key); return d ? nameOf(d, market) : key }, key => placeOf(key)?.channel ?? 'EBAY')
  const decideColumns: Array<Column<DecideRow>> = [
    { key: 'place', label: 'Place', render: row => <span className={styles.destination}><span>{row.place}</span>{row.text.map(line => <span key={line} className={styles.muted}>{line}</span>)}</span> },
    { key: 'before', label: 'Today', render: row => strip(`Photos of today, ${row.place}`, row.before) },
    { key: 'after', label: 'After the start', render: row => strip(`Photos after the start, ${row.place}`, row.after) },
  ]
  const columns: Array<Column<PreviewDestination>> = [
    { key: 'destination', label: 'Place', render: d => nameOf(d) },
    { key: 'source', label: 'Photos come from', render: d => d.source },
    { key: 'sends', label: 'Gets', render: d => <span className={styles.destination}>
      <span>{layoutSummary(d.channel, d.layout)}</span>
      <MediaStrip label={`First photos for ${CHANNEL_LABEL[d.channel]}`} limit={8} items={[...new Set(firstPhotos(d.layout))].map(id => ({ id, type: preview.assets[id]?.mediaType ?? 'IMAGE', preview: url(id), alt: preview.assets[id]?.label }))} />
    </span> },
    { key: 'checks', label: 'Checks', render: d => {
      const { errors, warnings } = checkCounts(d.checks)
      return errors.length || warnings.length ? <ul className={styles.checkList}>{[...errors, ...warnings].slice(0, 4).map(c => <li key={c.message}>{c.severity === 'error' ? 'To fix: ' : ''}{c.message}</li>)}{errors.length + warnings.length > 4 && <li>+{errors.length + warnings.length - 4} more</li>}</ul> : 'Ready'
    } },
  ]

  return <section className={styles.switch} aria-label="Start using the photo plan">
    <Banner tone="info" title="This product moves to the new photo page">
      You place each photo once and every place can follow it. Nothing is sent to any channel now.{toDecide.length ? '' : ' Every place keeps the photos it has today.'}
    </Banner>
    {preview.undone && <Banner tone="info" title="A person put this product back">It keeps its older photo lists until you press Start.</Banner>}
    {toDecide.length > 0 && <>
      <Banner tone="warning" title={preview.decide.length === 1 ? '1 place would not keep its photos of today' : `${preview.decide.length} places would not keep their photos of today`}>
        Look at them here. Press Start when the new photos are right. If not, leave this page: every place then goes on as today.
      </Banner>
      <DataGrid ariaLabel="Places that would get other photos" columns={decideColumns} rows={toDecide} rowKey={row => row.id} />
    </>}
    <p>The Shared photos come from: <strong>{preview.sharedSource}</strong>.
      {preview.imports > 0 && ` ${preview.imports} photo${preview.imports > 1 ? 's' : ''} from older listings will be added to the library (the same file is reused, never copied twice).`}</p>
    {preview.report.length > 0 && <Banner tone="warning" title="Read before you start"><ul className={styles.checkList}>{preview.report.map(line => <li key={line}>{line}</li>)}</ul></Banner>}
    <DataGrid ariaLabel="What each place gets after the start" columns={columns} rows={preview.destinations} rowKey={d => d.key}
      emptyState={<span className={styles.muted}>This product has no listings yet. The plan starts from the library order.</span>} />
    {error && <Banner tone="danger" title="Not started">{error}</Banner>}
    <div className={styles.switchActions}>
      <Button variant="primary" disabled={busy} onClick={() => void start(preview.revision)}>{busy ? 'Starting…' : 'Start'}</Button>
      <Button variant="ghost" onClick={() => void load()} disabled={busy}>Refresh the preview</Button>
    </div>
  </section>
}
