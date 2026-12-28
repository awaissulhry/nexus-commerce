'use client'

/**
 * Outbound › FBA › Shipments — the 5-lane board (visual pass spec P2 §A2; boards O25FbaShipments, O25FbaShipmentsPhone).
 *
 *   StageBar "Where they are"   one part per lane (count + share); pressing a part shows that lane only (press again =
 *                               all). Phone: one lane at a time, Needs you first.
 *   search · Market · From      the FilterBar chips; the count line at the right
 *   lanes                       Needs you (accent) · Amazon working · On the way · Receiving · Done · 30 d
 *   card                        lead + flag pill · name (opens the plan) · From → To · size · the 7-step rail (compact
 *                               MilestoneTracker: your turn, time in the step, late) · the flag line · hold / received
 *                               meters (StageBar meter) · boxes tracked (CountMeter) · the one next action
 *
 * Keys (the one info icon in the footer): J / K card, H / L lane, Enter open, S the card's action, / search.
 * The words and every rule live in `fbaBoardModel.ts` (pure, tested).
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { AlertTriangle, ArrowRight, ChevronRight, Copy, ExternalLink, Info, RefreshCw, Search, Truck } from 'lucide-react'

import { CountMeter } from '@/design-system/charts/count-meter'
import { StageBar, type StageSegment } from '@/design-system/charts/stage-bar'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { ProgressBar } from '@/design-system/components'
import { GridKeyHint } from '@/design-system/grid'
import { FilterBar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Pill, Tag } from '@/design-system/primitives'
import { usePageKeys } from '@/lib/page-keys'

import {
  LANES, LANE_COPY, RECONCILE_HREF, allClear, boardCountLine, boardSummary, phoneLane, type Board, type BoardCard, type CardAction, type CardActionId, type Lane,
} from './fbaBoardModel'
import { BOARD_KEYS, HOME_COPY } from './fbaHome'
import { ReadError } from '../../_ui/ReadError'
import s from './fbaHome.module.css'

/** Amazon's Reconcile in Seller Central (external, read-only: Nexus files no case). */
/** Cards the Done column shows before "Show all N done". */
const DONE_PREVIEW = 4

export interface FbaBoardProps {
  board: Board | null
  status: 'loading' | 'ready' | 'failed'
  error: string | null
  onRetry: () => void
  lane: Lane | null
  onLane: (lane: Lane | null) => void
  q: string
  onSearch: (q: string) => void
  market: string[]
  onMarket: (next: string[]) => void
  from: string[]
  onFrom: (next: string[]) => void
  onAction: (card: BoardCard, action: CardActionId) => void
  /** The card whose action is running (its buttons say so). */
  busy: string | null
  heldReason: string | null
  phone: boolean
  /** Keys are on (no window open). */
  keysOn: boolean
}

export function FbaBoard(props: FbaBoardProps) {
  const { board, status, error, onRetry, lane, onLane, q, onSearch, market, onMarket, from, onFrom, onAction, busy, heldReason, phone, keysOn } = props
  const hostRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  // Phone: the search sits behind its icon (P2 §A2 "search/filters behind a filter icon"); open while it holds words.
  const [searchAsked, setSearchOpen] = useState(false)
  // The box keeps its own words and hands them to the address after a short pause: an address round trip per key
  // dropped letters typed fast (measured: "aireon" typed → "n").
  const [text, setText] = useState(q)
  const typed = useRef<number | undefined>(undefined)
  useEffect(() => { setText((t) => (t.trim() === q.trim() ? t : q)) }, [q])
  useEffect(() => () => window.clearTimeout(typed.current), [])
  const type = (value: string) => {
    setText(value)
    window.clearTimeout(typed.current)
    typed.current = window.setTimeout(() => onSearch(value), 200)
  }
  const searchOpen = searchAsked || text.trim() !== ''

  const counts = board?.counts ?? null
  const shownLane: Lane | null = phone ? phoneLane(lane, counts ?? { needs: 0, working: 0, way: 0, receiving: 0, done: 0 }) : lane
  const segments: StageSegment[] = LANES.map((l) => ({
    id: l, label: phone ? LANE_COPY[l].phone : LANE_COPY[l].chip, value: counts ? counts[l] : null, tone: LANE_COPY[l].tone,
    heldReason: `No plans in ${LANE_COPY[l].head}`,
  }))
  const summary = board ? boardSummary(board) : null

  const dimensions: FilterDimension[] = [
    { key: 'market', label: 'Market', kind: 'multiselect', value: market, onChange: onMarket, options: (board?.markets ?? []).map((m) => ({ value: m.value, label: `Amazon ${m.value}`, count: m.count })), heldReason: board && board.markets.length === 0 ? 'No plan has a market yet' : null },
    { key: 'from', label: 'From', kind: 'multiselect', value: from, onChange: onFrom, options: (board?.froms ?? []).map((m) => ({ value: m.value, label: m.value, count: m.count })), heldReason: board && board.froms.length === 0 ? 'No plan has a warehouse yet' : null },
  ]
  const active = (market.length ? 1 : 0) + (from.length ? 1 : 0)
  const filtered = active > 0 || q.trim() !== ''

  const lanesShown: readonly Lane[] = shownLane ? [shownLane] : LANES

  // ── keys: J / K card, H / L lane, Enter open, S action, / search ──
  const cards = useCallback(() => Array.from(hostRef.current?.querySelectorAll<HTMLElement>('[data-fba-card]') ?? []), [])
  useEffect(() => {
    if (!keysOn) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
      const t = e.target instanceof HTMLElement ? e.target : null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      if (t?.closest('[role="menu"],[role="listbox"],[role="combobox"]')) return
      const key = e.key.toLowerCase()
      if (e.key === '/') { e.preventDefault(); setSearchOpen(true); requestAnimationFrame(() => searchRef.current?.focus()); return }
      const all = cards()
      if (!all.length) return
      const at = all.findIndex((el) => el === document.activeElement || el.contains(document.activeElement))
      const focus = (el: HTMLElement | undefined) => { if (el) { el.focus(); el.scrollIntoView({ block: 'nearest' }) } }
      if (key === 'j' || key === 'k') {
        e.preventDefault()
        focus(all[at < 0 ? 0 : Math.max(0, Math.min(all.length - 1, at + (key === 'j' ? 1 : -1)))])
        return
      }
      if (key === 'h' || key === 'l') {
        e.preventDefault()
        const laneOf = (el: HTMLElement) => el.closest<HTMLElement>('[data-fba-lane]')?.dataset.fbaLane ?? ''
        const order = [...new Set(all.map(laneOf))]
        const cur = at < 0 ? -1 : order.indexOf(laneOf(all[at]))
        const next = order[Math.max(0, Math.min(order.length - 1, cur + (key === 'l' ? 1 : -1)))]
        focus(all.find((el) => laneOf(el) === next))
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [keysOn, cards])

  const hints = useMemo(() => BOARD_KEYS.map((h) => ({ keyLabel: h.keyLabel, label: h.label })), [])
  usePageKeys(phone ? null : hints)

  return (
    <div ref={hostRef} className={phone ? `${s.board} ${s.phone}` : s.board}>
      <StageBar
        label={HOME_COPY.boardLabel}
        title={HOME_COPY.boardLabel}
        noun="plans"
        // One error per failed read (R-V1): the strip shows no second "could not be read".
        summary={status === 'failed' ? undefined : summary ? <><b>{summary.total.split(' ')[0]}</b> {summary.total.split(' ').slice(1).join(' ')}{summary.needs && <> · <span className="is-late">{summary.needs}</span></>}</> : undefined}
        segments={segments}
        selected={phone ? shownLane : lane}
        onSelect={(id) => onLane(phone ? ((id ?? 'needs') as Lane) : (id as Lane | null))}
        status={status === 'ready' && board ? 'ready' : status === 'failed' ? 'failed' : 'loading'}
        phone={phone ? 'scroll' : undefined}
      />
      <div className={s.bar}>
        {!phone && (
          <span className={s.search}>
            <Input ref={searchRef} type="search" size="sm" aria-label={HOME_COPY.search} placeholder={HOME_COPY.search} value={text} onChange={(e) => type(e.target.value)} />
          </span>
        )}
        {phone && shownLane && <h2 className={s.laneHead}>{LANE_COPY[shownLane].head}<Tag tone={shownLane === 'needs' ? 'warning' : 'neutral'}>{counts ? counts[shownLane] : '…'}</Tag></h2>}
        {phone && <span className={s.grow} />}
        {phone && (
          <Button size="sm" variant="secondary" className={s.touchIcon} active={searchOpen} aria-expanded={searchOpen} aria-label={HOME_COPY.search} onClick={() => setSearchOpen((o) => !o)}>
            <Search size={15} aria-hidden />
          </Button>
        )}
        <FilterBar layout="chips" dimensions={dimensions} activeCount={active} onClear={() => { onMarket([]); onFrom([]) }} />
        {!phone && <span className={s.grow} />}
        {!phone && board && <span className={s.muted}>{boardCountLine(board, filtered)}</span>}
      </div>
      {phone && searchOpen && (
        <span className={s.search}>
          <Input ref={searchRef} type="search" size="sm" aria-label={HOME_COPY.search} placeholder={HOME_COPY.search} value={text} onChange={(e) => type(e.target.value)} />
        </span>
      )}

      {status === 'failed' && !board ? (
        // R-V1: nothing shown yet → one EmptyState "Could not read …" with the server's words and one Try again.
        <ReadError thing="the FBA plans" error={error || 'No answer from Nexus.'} shown={false} onRetry={onRetry} />
      ) : (
        <div className={s.lanes} data-one={shownLane ? '' : undefined}>
          {lanesShown.map((l) => (
            <LaneColumn
              key={l}
              lane={l}
              cards={board ? board.lanes[l] : null}
              count={counts ? counts[l] : null}
              allClearWords={counts ? allClear(counts) : null}
              one={!!shownLane}
              phone={phone}
              filtered={filtered}
              onShowAll={() => onLane('done')}
              onAction={onAction}
              busy={busy}
              heldReason={heldReason}
            />
          ))}
        </div>
      )}

      <p className={s.foot}>
        <Info size={13} aria-hidden />
        <span>{phone ? HOME_COPY.phoneFootnote : HOME_COPY.footnote}</span>
        {!phone && <GridKeyHint hints={hints} placement="pager" />}
      </p>
    </div>
  )
}

interface LaneProps {
  lane: Lane
  cards: BoardCard[] | null
  count: number | null
  allClearWords: string | null
  one: boolean
  phone: boolean
  filtered: boolean
  onShowAll: () => void
  onAction: (card: BoardCard, action: CardActionId) => void
  busy: string | null
  heldReason: string | null
}

function LaneColumn({ lane, cards, count, allClearWords, one, phone, filtered, onShowAll, onAction, busy, heldReason }: LaneProps) {
  const copy = LANE_COPY[lane]
  const capped = lane === 'done' && !one && (cards?.length ?? 0) > DONE_PREVIEW
  const shown = capped ? cards!.slice(0, DONE_PREVIEW) : cards
  return (
    <section className={s.lane} data-you={lane === 'needs' && !phone ? '' : undefined} data-fba-lane={lane} aria-label={`${copy.head}, ${count ?? '…'}`}>
      {!phone && (
        <h2 className={s.laneHead}>
          <span>{copy.head}</span>
          <Tag tone={lane === 'needs' ? 'warning' : 'neutral'}>{count ?? '…'}</Tag>
        </h2>
      )}
      <div className={s.laneCards}>
        {shown === null ? (
          <p className={s.laneEmpty} aria-busy="true">Reading…</p>
        ) : shown.length === 0 ? (
          <p className={s.laneEmpty}>{filtered ? 'No plan here matches the search or filters.' : lane === 'needs' && allClearWords ? allClearWords : copy.empty}</p>
        ) : (
          shown.map((card) => <PlanCard key={card.id} card={card} onAction={onAction} busy={busy === card.id} heldReason={heldReason} />)
        )}
      </div>
      {capped && (
        <Button className={s.showAll} size="sm" variant="link" onClick={onShowAll}>{HOME_COPY.showAllDone(cards!.length)}</Button>
      )}
    </section>
  )
}

const ACTION_ICON: Partial<Record<CardActionId, typeof ArrowRight>> = {
  pick: ChevronRight, pack: ChevronRight, open: ArrowRight, retry: RefreshCw, newOptions: RefreshCw, copy: Copy,
}
/** Writes that need the "Manage FBA inbound" permission (Open never does). */
const WRITES = new Set<CardActionId>(['delete', 'retry', 'pack', 'pick', 'newOptions', 'copy'])

const PlanCard = memo(function PlanCard({ card, onAction, busy, heldReason }: { card: BoardCard; onAction: (card: BoardCard, action: CardActionId) => void; busy: boolean; heldReason: string | null }) {
  const primary = card.actions.find((a) => a.primary)
  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Enter') { e.preventDefault(); onAction(card, 'open') }
    if ((e.key === 's' || e.key === 'S') && primary) { e.preventDefault(); onAction(card, primary.id) }
  }
  const pill = card.pill
  return (
    <article className={s.card} aria-label={card.name} data-fba-card={card.id} tabIndex={-1} onKeyDown={onKeyDown}>
      {(card.lead || pill) && (
        <div className={s.cardTop}>
          <span className={s.lead}>{card.lead}</span>
          {pill && (pill.kind === 'tag' ? <Tag tone="neutral">{pill.words}</Tag> : <Pill tone={pill.tone} dot>{pill.words}</Pill>)}
        </div>
      )}
      <div className={s.titleBlock}>
        <Button className={s.title} variant="quiet" inline wrap data-fba-open={card.id} onClick={() => onAction(card, 'open')}>{card.name}</Button>
        <p className={s.sub}>{card.closedLine ?? card.sub}</p>
      </div>
      <MilestoneTracker layout="compact" steps={card.rail} label="Where it is" />
      {card.flag && (
        <p className={s.flag} data-tone={card.flag.tone}><AlertTriangle size={14} aria-hidden /><span>{card.flag.text}</span></p>
      )}
      {card.working && <ProgressBar ariaLabel="Amazon is working on it" indeterminate height={4} />}
      {card.hold && (
        <StageBar
          variant="meter"
          size="sm"
          label={card.hold.label}
          max={card.hold.used + card.hold.rest}
          segments={[{ id: 'used', label: 'days used', value: card.hold.used, tone: card.hold.tone }]}
          words={<>{card.hold.words}{card.hold.bold && <b>{card.hold.bold}</b>}{card.hold.after}</>}
          wordsText={card.hold.label}
        />
      )}
      {card.received && (
        <StageBar
          variant="meter"
          size="sm"
          label={card.received.label}
          max={card.received.used + card.received.rest}
          segments={[{ id: 'received', label: 'received', value: card.received.used, tone: card.received.tone }]}
          words={<><b>{card.received.bold}</b>{card.received.after}</>}
          wordsText={card.received.label}
        />
      )}
      {card.lines.map((line, i) => (
        <p key={i} className={s.line} data-tone={line.tone}>
          {line.carrier && <Truck size={13} aria-hidden className={s.lineIcon} />}
          {line.strong && <span className={s.strong}>{line.strong}</span>}{line.text}
        </p>
      ))}
      {card.boxes && (
        <CountMeter label="Boxes tracked" value={card.boxes.tracked} max={card.boxes.total} size="sm" tone={card.boxes.tracked >= card.boxes.total ? 'good' : undefined}
          words={<><b>{card.boxes.tracked}</b> of {card.boxes.total} boxes tracked</>} wordsText={`${card.boxes.tracked} of ${card.boxes.total} boxes tracked`} />
      )}
      {card.outcome && (
        <p className={s.outcome}>
          <Pill tone={card.outcome.tone} dot>{card.outcome.pill}</Pill>
          <span>{card.outcome.strong && <span className={s.strong}>{card.outcome.strong}</span>}{card.outcome.words}</span>
        </p>
      )}
      {card.reconcile && (
        <span className={s.reconcile}>
          <Button size="sm" variant="link" asChild>
            <a href={RECONCILE_HREF} target="_blank" rel="noreferrer noopener">Amazon&apos;s Reconcile <ExternalLink size={13} aria-hidden /></a>
          </Button>
        </span>
      )}
      {card.alsoIn && <p className={s.line}>Also: {LANE_COPY[card.alsoIn].head}</p>}
      {card.actions.length > 0 && (
        <div className={s.actions}>
          {card.actions.map((a) => <CardButton key={a.id} card={card} action={a} onAction={onAction} busy={busy} heldReason={heldReason} />)}
        </div>
      )}
    </article>
  )
})

function CardButton({ card, action, onAction, busy, heldReason }: { card: BoardCard; action: CardAction; onAction: (card: BoardCard, action: CardActionId) => void; busy: boolean; heldReason: string | null }) {
  const Icon = ACTION_ICON[action.id]
  const held = action.held ?? (WRITES.has(action.id) ? heldReason ?? (busy ? 'Working…' : null) : null)
  return (
    <Button
      size="sm"
      variant={action.primary ? 'primary' : action.id === 'delete' ? 'quiet' : 'secondary'}
      heldReason={held}
      onClick={() => onAction(card, action.id)}
    >
      {Icon && <Icon size={13} aria-hidden />} {action.label}
    </Button>
  )
}
