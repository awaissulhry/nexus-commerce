'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { FileArchive, RefreshCw, Send, X } from 'lucide-react'

import { Banner, Modal, ProgressBar, useNarrow } from '@/design-system/components'
import { AliasMark, Button, Checkbox, Pill, Skeleton } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { LineState } from './BelowBoard'
import { photoInSlot } from './buyer'
import { photoLabel, photoOf } from './board'
import type { PublishRun } from './imagesApi'
import type { MediaRead } from './model'
import { Photo } from './Press'
import { cardOrder, cardState, publishWords, type CardState } from './publishCards'
import { channelOf, readTime, saleRows, slotName, TONE, type PlaceLayout, type PlaceLine, type PlaceRead, type SaleRow } from './places'
import { isOpen, sentPlaces, type SentPlace } from './sent'
import type { PlaceStore } from './usePlaces'
import type { Publishing } from './usePublish'
import w from './windows.module.css'
import touch from './finger.module.css'

export interface PublishWindowProps {
  read: MediaRead; lines: readonly PlaceLine[]; layouts: ReadonlyMap<string, PlaceLayout>; places: PlaceStore; publishing: Publishing
  open: boolean; onClose(): void
  /** Why this person cannot publish, or null. */
  held: string | null
  onZip(line: PlaceLine): void
  onReadAgain(line: PlaceLine): void
  onError(message: string): void
}

/**
 * "Publish photos" (2026-12-24): for each place what buyers see now and what they will see, one press, then what became of every
 * send. The worker sends, so the window may close. Only photos: no price, no stock, no text.
 */
export function PublishWindow({ read, lines, layouts, places, publishing, open, onClose, held, onZip, onReadAgain, onError }: PublishWindowProps) {
  const phone = useNarrow()
  const [off, setOff] = useState<ReadonlySet<string>>(new Set()), [on, setOn] = useState<ReadonlySet<string>>(new Set())
  /** Places where the photos that the plan does not know go too. */
  const [takeOff, setTakeOff] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false), [refused, setRefused] = useState<NonNullable<PublishRun['refused']>>([])
  /** The send this window shows; null = the choice of the places. */
  const [shown, setShown] = useState<string | null>(null)
  const run = shown ? publishing.runs?.find(r => r.id === shown) ?? null : null, sending = isOpen(run)
  // A place Amazon keeps no photos of its own for is part of "all markets": it needs no card.
  const cards = useMemo(() => lines.filter(l => l.d?.targetable && (!l.at.market || l.summary?.ownPhotos)), [lines])
  useEffect(() => { if (open) { setShown(publishing.open?.id ?? null); setRefused([]); setOff(new Set()); setOn(new Set()); setTakeOff(new Set()) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open && publishing.open && !shown) setShown(publishing.open.id) }, [open, publishing.open, shown])
  useEffect(() => { if (open) for (const line of cards) places.load(line.at) }, [open, cards, places]) // eslint-disable-line react-hooks/exhaustive-deps

  const sent = run ? sentPlaces(run) : []
  const state = (line: PlaceLine): CardState => cardState(line, places.of(line.at), run ? sent.find(p => p.key === line.at.key && !line.at.market) ?? null : null, takeOff.has(line.id))
  const ticked = (line: PlaceLine, card: CardState) => card.can && (card.changed > 0 || takeOff.has(line.id) ? !off.has(line.id) : on.has(line.id))
  const chosen = run ? [] : cards.filter(line => ticked(line, state(line))), photos = chosen.reduce((n, l) => n + state(l).changed, 0)
  const words = publishWords(chosen.map(l => l.title), photos)

  const act = async (work: () => Promise<PublishRun>) => {
    setBusy(true)
    try { const next = await work(); setShown(next.id); setRefused(next.refused ?? []) } catch (e) { onError((e as Error).message) } finally { setBusy(false) }
  }
  const publish = () => act(() => publishing.start(crypto.randomUUID(), chosen.map(l => ({ key: l.at.key!, seen: places.of(l.at)?.live.digest ?? null, ...(takeOff.has(l.id) ? { takeOff: true } : {}) }))))
  const order = [...cards].sort((a, b) => cardOrder(state(a)) - cardOrder(state(b)))
  const done = run ? run.total - run.counts.WAITING - run.counts.SENDING : 0

  return <Modal open={open} onClose={onClose} size="xxl" title="Publish photos" subtitle={run ? `Started at ${readTime(run.startedAt)}` : words.subtitle} footer={<>
    <span className={w.footText}>Only photos. Prices, stock and texts do not change.</span>
    {run ? <>
      <Button touch={phone} variant="secondary" onClick={onClose}>Close</Button>
      {sending ? <Button touch={phone} variant="secondary" heldReason={busy ? 'One moment.' : held} onClick={() => void act(() => publishing.stop(run.id))}><X size={15} aria-hidden />Stop the rest</Button> : <Button touch={phone} variant="primary" onClick={() => { setShown(null); setRefused([]) }}>Publish more</Button>}
    </> : <>
      <Button touch={phone} variant="secondary" onClick={onClose}>Cancel</Button>
      <Button touch={phone} variant="primary" heldReason={held ?? (busy ? 'One moment.' : chosen.length ? null : 'Tick a place first.')} onClick={() => void publish()}><Send size={15} aria-hidden />{words.button}</Button>
    </>}
  </>}>
    <div className={w.body}>
      {held && !run && <Banner tone="neutral">{held}</Banner>}
      {run && sending && <Banner tone="info" title={`${done} of ${run.total} ${run.total === 1 ? 'is' : 'are'} sent. You can leave this page, it goes on by itself.`}>Nexus reads every place again after the send, and writes “Live” only when it saw the photos there.</Banner>}
      {run && !sending && <Banner tone={run.counts.FAILED + run.counts.UNKNOWN ? 'danger' : run.status === 'STOPPED' ? 'warning' : 'success'} title={run.counts.FAILED + run.counts.UNKNOWN ? `${run.counts.FAILED + run.counts.UNKNOWN} of ${run.total} did not go.` : run.status === 'STOPPED' ? 'You stopped the rest.' : 'All photos are sent.'}>{run.counts.FAILED + run.counts.UNKNOWN ? 'Only what failed is sent again. The rest stays as it is.' : 'Nexus looks again in a few minutes, and writes “Live” when buyers see them.'}</Banner>}
      {refused.map(r => <Banner key={r.key} tone="warning" title={`${r.place} was not sent`}>{r.reason}</Banner>)}
      <div className={w.cards}>{order.map(line => <PlaceCard key={line.id} read={read} line={line} at={layouts.get(line.id) ?? null} place={places.of(line.at)} state={state(line)} ticked={ticked(line, state(line))} chooses={!run && !held}
        onTick={() => { const card = state(line), [set, put] = card.changed > 0 || takeOff.has(line.id) ? [off, setOff] as const : [on, setOn] as const, next = new Set(set); if (next.has(line.id)) next.delete(line.id); else next.add(line.id); put(next) }}
        takeOff={takeOff.has(line.id)} onTakeOff={() => setTakeOff(old => { const next = new Set(old); if (!next.delete(line.id)) next.add(line.id); return next })}
        onZip={() => onZip(line)} onReadAgain={() => onReadAgain(line)} onRetry={held || busy ? null : (sentPlace: SentPlace) => void act(() => publishing.retry(run!.id, sentPlace.bad.map(l => l.id)))} />)}</div>
    </div>
  </Modal>
}

/** One place: its state, the photos now and new, and what is to do. */
function PlaceCard({ read, line, at, place, state, ticked, chooses, takeOff, onTakeOff, onTick, onZip, onReadAgain, onRetry }: { read: MediaRead; line: PlaceLine; at: PlaceLayout | null; place: PlaceRead | null; state: CardState; ticked: boolean; chooses: boolean; takeOff: boolean; onTakeOff(): void; onTick(): void; onZip(): void; onReadAgain(): void; onRetry: ((place: SentPlace) => void) | null }) {
  const rows = useMemo(() => place && at && place.live.readAt ? saleRows(read, place, at) : [], [read, place, at])
  const changed = rows.filter(r => r.different > 0), show = changed.length ? changed.slice(0, 3) : rows.slice(0, 2), sent = state.sent
  const head: ReactNode = sent ? <Pill tone={sent.tone} dot>{sent.words}</Pill>
    : chooses && state.can ? <Checkbox checked={ticked} onChange={onTick} label={state.changed ? `${state.changed} photo${state.changed === 1 ? ' changes' : 's change'}` : 'Send them'} /> : line.state ? <Pill tone={TONE[line.state.tone]} dot>{line.state.words}</Pill> : <Skeleton width={70} height={18} />
  return <section className={w.card} data-main={(sent?.open || (state.can && state.changed > 0 && ticked)) || undefined} aria-label={line.title}>
    <header><b>{line.mark !== null && <AliasMark position={line.mark} />}{line.title}</b>{head}</header>
    {sent?.open && <ProgressBar ariaLabel={`Sent to ${line.title}`} value={sent.done / sent.lines.length * 100} />}
    {!place && <Skeleton height={64} />}
    {show.map(row => changed.length ? <div key={row.id} className={w.pair}><b>{row.label}</b><Strip read={read} at={at} row={row} side="now" /><Strip read={read} at={at} row={row} side="new" /></div> : <Strip key={row.id} read={read} at={at} row={row} side="same" />)}
    {changed.length > show.length && <p className={w.small}>And {changed.length - show.length} more row{changed.length - show.length === 1 ? '' : 's'} with new photos.</p>}
    {place && !rows.length && at && <Strip read={read} at={at} row={null} side="same" />}
    {!sent && state.extras && <div className={w.cardRow}><p className={w.small}>{state.extras.words}</p>{chooses && <Checkbox checked={takeOff} onChange={onTakeOff} label={state.extras.tick} />}</div>}
    {sent?.bad.slice(0, 3).map((bad, i) => <div key={bad.id} className={w.failed}><div><b className={w.mono}>{bad.sku}</b><span>{bad.message ? `${channelOf(line)} says: “${bad.message}”` : 'No clear answer came.'}</span></div>
      {i === 0 && !sent.open && onRetry && <Button className={touch.finger} size="sm" variant="secondary" onClick={() => onRetry(sent)}><RefreshCw size={14} aria-hidden />Try again</Button>}</div>)}
    {!sent && place?.failed.slice(0, 2).map(bad => <div key={bad.sku} className={w.failed}><div><b className={w.mono}>{bad.sku}</b><span>{bad.message ? `${channelOf(line)} says: “${bad.message}”` : 'No clear answer came.'}</span></div></div>)}
    {sent && !sent.open && sent.lines.length > 1 && sent.bad.length === 0 && <p className={w.small}>{sent.lines.length} SKUs. <LineState status={sent.lines[0].status} /></p>}
    {state.act === 'zip' ? <div className={w.cardRow}><p className={w.small}>Amazon takes photos for one market only by hand.</p><Button className={touch.finger} size="sm" variant="secondary" onClick={onZip}><FileArchive size={14} aria-hidden />Get the ZIP</Button></div>
      : state.act === 'read' ? <div className={w.cardRow}><p className={w.small}>{state.words}</p><Button className={touch.finger} size="sm" variant="secondary" heldReason={place?.live.state === 'READING' ? 'Nexus reads it now.' : null} onClick={onReadAgain}><RefreshCw size={14} aria-hidden /><SteadyWords now={place?.live.state === 'READING' ? 'Reading…' : 'Read now'} all={['Read now', 'Reading…']} /></Button></div>
      : <p className={w.small}>{sent?.bad.length ? `Only what failed is sent again.${sent.lines.length > sent.bad.length ? ` The other ${sent.lines.length - sent.bad.length} went.` : ''}` : state.words}</p>}
  </section>
}

/** Nine small pictures: what is on sale, what will be, or one line when both are the same. */
function Strip({ read, at, row, side }: { read: MediaRead; at: PlaceLayout | null; row: SaleRow | null; side: 'now' | 'new' | 'same' }) {
  const label = side === 'now' ? 'Now' : side === 'new' ? 'New' : row?.label ?? 'Photos'
  // A place that nobody read yet: its first gallery. An eBay listing without Common photos starts with those of its first colour.
  const layout = at?.layout, first = !layout ? null : 'items' in layout ? { id: 'first', members: layout.items[0] ? [`sku:${layout.items[0].productId}`] : [] }
    : { id: !('gallery' in layout) ? 'gallery' : layout.gallery.length || !layout.sets.length ? 'common' : `value:${layout.sets[0].valueKey}`, members: [] }
  const mine = (i: number) => at && first ? photoInSlot(at, row ?? first, i) : null
  return <div className={w.strip}><span title={label}>{label}</span><div>{Array.from({ length: 9 }, (_, i) => {
    const state = row?.slots.find(x => x.index === i)?.state, id = mine(i), changed = state?.match === 'DIFFERENT'
    const picture = side === 'now' ? state?.url ? { url: state.url } : null : id ? photoOf(read, id) : null
    return <span key={i} className={w.mini} data-empty={!picture || undefined} data-change={changed && picture ? side === 'now' ? 'old' : 'new' : undefined} title={picture ? `${slotName(i)}: ${side === 'now' ? state?.words : photoLabel(read, id!)}` : undefined}>{picture && <Photo photo={picture} px={80} alt={`${label}, slot ${slotName(i)}`} />}</span>
  })}</div></div>
}
