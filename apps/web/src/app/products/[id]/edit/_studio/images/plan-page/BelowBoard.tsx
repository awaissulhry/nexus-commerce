'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import type { ChannelMediaLayout } from '@nexus/shared/media-plan-channels'

import { Tabs, tabPanelProps } from '@/design-system/components'
import { Button, ExpandToggle, Pill, SegmentedControl } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { capital, COLUMNS, photoLabel, photoOf, type Board } from './board'
import { buyerViews, photoInSlot } from './buyer'
import { checkCounts, type MediaRead } from './model'
import { Photo, Press } from './Press'
import { channelOf, readTime, saleRows, slotName, type PlaceLayout, type PlaceLine, type PlaceRead } from './places'
import { sentPlaces } from './sent'
import type { Publishing } from './usePublish'
import s from './mediaPage.module.css'
import touch from './finger.module.css'

export type BelowTab = 'live' | 'buyer' | 'checks' | 'sent' | 'shopify'
export interface BelowBoardProps {
  narrow?: boolean
  read: MediaRead; line: PlaceLine; board: Board; at: PlaceLayout | null; place: PlaceRead | null; failure: string | null
  tab: BelowTab; onTab(tab: BelowTab): void
  publishing: Publishing
  onOpen(assetId: string): void
  onReadAgain(): void
  onRetry(runId: string, lineIds: string[]): void
  /** The studio's own page for the Shopify fields. */
  onShopify(tab: 'shopify-metafields' | 'shopify-family'): void
  onSheet(): void
}
const TAB_BASE = 'images-below'

/** Under the board (2026-12-24): what is on sale beside my photos, what buyers see, what to repair, and every send. */
export function BelowBoard(props: BelowBoardProps) {
  const { read, line, at, place, tab, onTab } = props
  const checks = useMemo(() => checkLines(at?.layout), [at?.layout])
  const shown: BelowTab = tab === 'shopify' && line.channel !== 'SHOPIFY' ? 'live' : tab
  const dot = place && ['warn', 'blocked'].includes(place.dot.state) ? 1 : 0
  return <section className={s.below} aria-label="Under the photos">
    <div className={s.belowTabs}><Tabs size="sm" overflow="scroll" touch={props.narrow} active={shown} idBase={TAB_BASE} onChange={id => onTab(id as BelowTab)} ariaLabel="Under the photos" tabs={[
      { id: 'live', label: 'On sale now' }, { id: 'buyer', label: 'What buyers see' }, { id: 'checks', label: 'Checks', count: line.d ? checks.length + dot + read.family.unmapped.length || null : null }, { id: 'sent', label: 'Sent' },
      ...(line.channel === 'SHOPIFY' ? [{ id: 'shopify', label: 'Only for Shopify' }] : [])]} /></div>
    <div {...tabPanelProps(TAB_BASE, shown)}>
      {shown === 'live' && <OnSaleNow {...props} />}
      {shown === 'buyer' && <BuyerTab {...props} />}
      {shown === 'checks' && <Checks {...props} checks={checks} />}
      {shown === 'sent' && <Sent {...props} />}
      {shown === 'shopify' && <OnlyForShopify {...props} />}
    </div>
  </section>
}

// ── On sale now ─────────────────────────────────────────────────────────────────────────────────────────────────
function OnSaleNow({ read, line, at, place, failure, onOpen, onReadAgain }: BelowBoardProps) {
  const rows = useMemo(() => place && at && place.live.readAt ? saleRows(read, place, at) : [], [read, place, at])
  if (!line.d) return <p className={s.belowText}>Shared photos are not on sale by themselves. Pick a place to see what its buyers see.</p>
  if (!line.d.targetable) return <p className={s.belowText}>{line.d.refusal}</p>
  if (!place) return <p className={s.belowText} role="status">{failure ?? 'Looking up what was read last…'}</p>
  const live = place.live, channel = channelOf(line), reading = live.state === 'READING'
  const again = <Button className={touch.finger} size="xs" variant="quiet" heldReason={reading ? `Nexus reads ${channel} now.` : null} onClick={onReadAgain}><RefreshCw size={12} aria-hidden /><SteadyWords now={reading ? 'Reading…' : live.readAt ? 'Read again' : 'Read now'} all={['Read again', 'Read now', 'Reading…']} /></Button>
  if (line.channel === 'ETSY') return <p className={s.belowText}>Nexus does not read the photos of Etsy yet. Look at them in the Etsy shop.</p>
  if (!live.readAt) return <div className={s.liveLine}><span role="status">{reading ? `Nexus reads ${channel} now. The photos come in a moment.` : live.state === 'FAILED' ? <><b>Not known.</b> {live.error}</> : line.state?.tone === 'draft' ? `Nothing is on ${channel} yet.` : <><b>Not known.</b> Nexus did not read {channel} yet, so it does not say what buyers see.</>}</span><span className={s.grow} />{line.state?.tone !== 'draft' && again}</div>
  const different = rows.reduce((n, r) => n + r.different, 0), unknown = rows.reduce((n, r) => n + r.unknown, 0)
  return <div>
    <div className={s.liveLine}>
      <span role="status">{different ? <><b>{different} slot{different === 1 ? ' is' : 's are'} not the same</b> as your photos above.</> : unknown ? <><b>{unknown} not known.</b> Nexus could not compare {unknown === 1 ? 'it' : 'them'}.</> : <><b>Same photos</b> as above, in the same order.</>}</span>
      <span className={s.grow} />
      <span className={s.muted} title={live.state === 'FAILED' ? live.error ?? undefined : undefined}>{live.state === 'FAILED' ? `Could not be read now. Last read ${readTime(live.readAt)}` : `Read from ${channel} at ${readTime(live.readAt)}`}</span>
      {again}
    </div>
    {rows.map(row => <div className={s.liveRow} key={row.id}>
      <span className={s.liveName}>{row.label}<small>{row.error ?? (row.different ? `${row.different} not the same` : row.unknown ? `${row.unknown} not known` : 'Same')}{row.detail && <> · {row.detail}</>}</small></span>
      <div className={s.cells}>{Array.from({ length: Math.max(COLUMNS, row.slots.length) }, (_, i) => {
        const slot = row.slots.find(x => x.index === i), state = slot?.state, mine = state?.match === 'SAME' && at ? photoInSlot(at, row, i) : null
        const words = state ? state.words : 'Empty', short = words.startsWith('Old photo') ? 'Old photo' : words
        return <Press key={i} heldReason={state?.url ? null : `${slotName(i)}: no photo is on sale here.`} aria-label={`${row.label}, slot ${slotName(i)}: ${words}`} title={words}
          onClick={() => { if (mine) onOpen(mine); else if (state?.url) window.open(state.url, '_blank', 'noopener') }}>
          <span className={s.liveShot} data-bad={state?.match === 'DIFFERENT' || undefined} data-unsure={state?.match === 'NOT_KNOWN' || undefined} data-empty={!state?.url || undefined}>
            <span>{state?.url && <Photo photo={{ url: state.url }} px={96} />}</span><span>{short}</span>
          </span>
        </Press>
      })}</div>
    </div>)}
  </div>
}

// ── What buyers see ─────────────────────────────────────────────────────────────────────────────────────────────
function BuyerTab({ read, line, at, board, onOpen }: BelowBoardProps) {
  const views = useMemo(() => at ? buyerViews(read, at) : [], [read, at])
  const [chosen, setChosen] = useState<string | null>(null)
  if (!at || !line.d) return <p className={s.belowText}>Pick a place to see its photos as a buyer sees them.</p>
  const view = views.find(v => v.id === chosen) ?? views[0]
  if (!view) return <p className={s.belowText}>This place has no photos yet.</p>
  return <div className={s.buyer}>
    {views.length > 1 && <SegmentedControl size="sm" wrap ariaLabel={capital(board.axis?.word ?? 'Photos')} value={view.id} onChange={setChosen} options={views.map(v => ({ value: v.id, label: v.label }))} />}
    {view.note && <span className={s.muted}>{view.note}</span>}
    <ol className={s.buyerShots} aria-label={`${view.label}: what buyers see`}>{view.photos.map((id, i) => <li key={`${id}:${i}`}><Press aria-label={`${slotName(i)}: ${photoLabel(read, id)}`} onClick={() => onOpen(id)}><span className={s.buyerShot}><Photo photo={photoOf(read, id)} px={i ? 140 : 260} /></span></Press></li>)}</ol>
  </div>
}

// ── Checks ──────────────────────────────────────────────────────────────────────────────────────────────────────
interface CheckLine { id: string; severity: 'error' | 'warning'; message: string; assetId?: string; code: string }
const WORD: Record<string, string> = { 'no-zoom': 'Small photo', 'too-small': 'Too small', 'too-large': 'Too big', 'size-unknown': 'Size not known', 'language-fallback': 'Other language', 'other-language': 'Not for this place', 'file-kind': 'Kind of file', 'file-weight': 'Too big', 'does-not-fit': 'No slot left', 'over-limit': 'Too many', 'missing-photo': 'Deleted photo', 'no-main': 'No MAIN photo', 'no-common': 'No photo', 'value-without-photos': 'No photo', 'value-name-missing': 'No name', 'value-unmapped': 'Unknown option', 'axis-unmapped': 'No theme', 'not-https': 'No public address', 'duplicate-listing-photos': 'Same as another listing', 'sku-photos-unused': 'Not used here' }
function checkLines(layout: ChannelMediaLayout | undefined): CheckLine[] {
  if (!layout) return []
  const { errors, warnings } = checkCounts(layout.checks)
  return [...errors, ...warnings].map(c => ({ id: `${c.code}|${c.message}`, severity: c.severity, message: c.message, assetId: c.assetId, code: c.code }))
}
function Checks({ read, line, place, checks, onOpen, onSheet }: BelowBoardProps & { checks: CheckLine[] }) {
  if (!line.d) return <p className={s.belowText}>Pick a place: each channel has its own rules for photos.</p>
  const dot = place?.dot, listing = dot && ['warn', 'blocked'].includes(dot.state)
  // Nexus does not measure the ground of a photo here, so it is said once and never as a fault.
  const white = line.channel === 'AMAZON' && <p className={s.belowText}>Amazon wants the MAIN photo on a white ground, without words or frames. Nexus does not check this: look at it yourself.</p>
  if (!checks.length && !listing && !read.family.unmapped.length) return <><p className={s.belowText}>Nothing to repair. The photos of {line.title} are good to go.</p>{white}</>
  return <>{white}<ul className={s.checks}>
    {listing && <li><Pill tone={dot.state === 'blocked' ? 'danger' : 'warning'} dot>The listing</Pill><span data-text><b>{dot.headline}</b> {dot.items.slice(0, 3).map(i => `${i.sku ? `${i.sku}: ` : ''}${i.text}`).join(' ')}{dot.items.length > 3 || dot.more ? ' And more.' : ''}</span><Button className={touch.finger} size="xs" variant="secondary" onClick={onSheet}>Open the information</Button></li>}
    {read.family.unmapped.length > 0 && <li><Pill tone="warning" dot>Unknown option</Pill><span data-text>{read.family.unmapped.map(k => read.family.valueLabels[k] ?? k).join(', ')}: Nexus does not know {read.family.unmapped.length === 1 ? 'this option' : 'these options'}, so the photos cannot reach eBay. Map {read.family.unmapped.length === 1 ? 'it' : 'them'} in Variants.</span></li>}
    {checks.map(c => <li key={c.id}>
      {c.assetId && <span className={s.checkShot}><Photo photo={photoOf(read, c.assetId)} px={60} /></span>}
      <Pill tone={c.severity === 'error' ? 'danger' : 'warning'} dot>{WORD[c.code] ?? (c.severity === 'error' ? 'To repair' : 'Look')}</Pill>
      <span data-text>{c.message}</span>
      {c.assetId && photoOf(read, c.assetId) && <Button className={touch.finger} size="xs" variant="secondary" onClick={() => onOpen(c.assetId!)}>Open the photo</Button>}
    </li>)}
  </ul></>
}

// ── Sent ────────────────────────────────────────────────────────────────────────────────────────────────────────
function Sent({ publishing, onRetry }: BelowBoardProps) {
  const [open, setOpen] = useState<string | null>(null)
  if (!publishing.runs) return <p className={s.belowText} role="status">{publishing.error ?? 'Loading the sends…'}</p>
  const rows = publishing.runs.flatMap(run => sentPlaces(run).map(place => ({ run, place, id: `${run.id}|${place.key}` })))
  if (!rows.length) return <p className={s.belowText}>No photos of this product were sent yet.</p>
  return <ul className={s.checks}>{rows.map(({ run, place, id }) => <li key={id} data-open={open === id || undefined}>
    <span className={s.when}>{readTime(run.startedAt)}</span><b>{place.place}</b><Pill tone={place.tone} dot>{place.words}</Pill><span className={s.grow} />
    {place.bad.length > 0 && !place.open && <Button className={touch.finger} size="xs" variant="secondary" onClick={() => onRetry(run.id, place.bad.map(l => l.id))}><RefreshCw size={12} aria-hidden />Try again</Button>}
    <ExpandToggle expanded={open === id} onClick={() => setOpen(open === id ? null : id)} label={`Every line of ${place.place}, ${readTime(run.startedAt)}`} />
    {open === id && <ul className={s.sentLines}>{place.lines.map(l => <li key={l.id}><span className={s.sku}>{l.sku}</span><LineState status={l.status} />{l.message && <span>{l.message}</span>}</li>)}</ul>}
  </li>)}</ul>
}
const LINE: Record<string, [Parameters<typeof Pill>[0]['tone'], string]> = { WAITING: ['neutral', 'Waits'], SENDING: ['info', 'Sending'], SENT: ['info', 'Sent'], LIVE: ['success', 'Live'], SAME: ['neutral', 'Nothing to change'], FAILED: ['danger', 'Failed'], UNKNOWN: ['danger', 'No clear answer'], STOPPED: ['warning', 'Stopped'] }
export function LineState({ status }: { status: string }): ReactNode { const [tone, words] = LINE[status] ?? ['neutral', status]; return <Pill tone={tone} dot>{words}</Pill> }

// ── Only for Shopify ────────────────────────────────────────────────────────────────────────────────────────────
const SHOPIFY: Array<[string, string, 'shopify-metafields' | 'shopify-family']> = [
  ['Order in the collection', 'Which product stands first on the collection page.', 'shopify-metafields'],
  ['Photo groups', 'Photos that belong to one colour in your theme.', 'shopify-metafields'],
  ['Metafields with photos', 'Extra photo fields of your theme.', 'shopify-metafields'],
  ['Content for many products', 'A size chart or a care card as one shared block.', 'shopify-metafields'],
  ['Colours as products', 'Each colour as a product of its own, linked together.', 'shopify-family'],
]
function OnlyForShopify({ onShopify }: BelowBoardProps) {
  return <ul className={s.checks}>{SHOPIFY.map(([name, words, tab]) => <li key={name}><b>{name}</b><span data-text>{words}</span><Button className={touch.finger} size="xs" variant="secondary" onClick={() => onShopify(tab)}>Open</Button></li>)}</ul>
}
