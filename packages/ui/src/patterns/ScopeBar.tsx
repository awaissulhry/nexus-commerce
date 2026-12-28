'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Plus } from 'lucide-react'
import { InfoTip } from '../primitives/InfoTip'
import { Button } from '../primitives/Button'
import { ListboxPanel, type ListboxPanelOption } from '../components/ListboxPanel'
import { useClickAway } from '../components/useClickAway'
import { usePopoverPosition } from '../components/usePopoverPosition'
import { useHorizontalOverflow } from '../components/useHorizontalOverflow'

/*
 * The scope vocabulary and its tone/label table are PES.2's, and there is exactly one of each
 * (`design-system/grid/renderers/readiness.ts`). This bar does not re-declare the states and does
 * not decide that `blocked` is red — it asks. A local `state === 'blocked' ? 'danger' : …` is the
 * invented rule that makes two surfaces disagree about the same family.
 *
 * Imported by its deep path on purpose: the module is pure (it imports nothing), so this costs no
 * bundle, whereas the `design-system/grid` barrel would pull the whole AG engine into a chip row.
 */
import { readinessMeta, SCOPE_READINESS_STATES, type ScopeReadinessState } from '../grid/renderers/readiness'

export type { ScopeReadinessState }

/**
 * How complete a scope is, as far as the SERVER has said.
 *
 * The DS owns the render contract only — a state from the shared vocabulary and a percentage that
 * is allowed to be unknown. What the percentage counts, and which validator produced it, is the
 * caller's business.
 */
export interface ScopeBarReadiness {
  /**
   * 🔴 `null` is NOT zero and is never drawn as `0%`.
   *
   * In a completeness vocabulary `0%` states that everything required is missing, which is a
   * strong and usually false claim about a scope nobody has scored yet. Unknown renders `—`, and
   * `note` is what turns that dash into an answer.
   */
  pct: number | null
  state: ScopeReadinessState
  /** The source's own sentence. Shown on hover; never reworded by the bar. */
  note?: string
  /**
   * A SENTENCE shown instead of the state word and the percentage (Step 4.3 #2, R-53) — for a scope
   * whose own number would mislead, e.g. the Shared product: "See each channel". The dot keeps the
   * `state`'s tone. Omit and the chip renders exactly as before.
   */
  summary?: string
  /**
   * WHY the dot has its colour, as a card with one action (`variant="menu"` only; 2026-12-24). The card opens under the
   * trigger on hover and on keyboard focus, and stands beside the open list for the scope under the pointer or the cursor
   * (below the list on a phone). With it the trigger and the list are as wide as the words need, the scope's name is never
   * cut, and there is no native tooltip. Omit it and the bar renders exactly as before.
   */
  detail?: ScopeBarDetail
}

/** What the card of a scope says. The words are the caller's; the bar draws them and rewords nothing. */
export interface ScopeBarDetail {
  /** One bold sentence: "1 of 21 products cannot go out." */
  headline: string
  /** The first few things it is about, each with its own reason. */
  items?: Array<{ id: string; title: string; text: string; imageUrl?: string | null }>
  /** One sentence per line, under the items: "The other 20 have no blocking problem." */
  notes?: string[]
  /** The one thing to do about it. */
  action?: { label: string; icon?: ReactNode; onSelect: () => void }
}

/** The card's words in one string, for a screen reader on the trigger. */
export const scopeDetailText = (d: ScopeBarDetail): string =>
  [d.headline, ...(d.items ?? []).map((i) => `${i.title}: ${i.text}`), ...(d.notes ?? [])].join(' ')

/**
 * The worst of several scope states — the first of `SCOPE_READINESS_STATES` (declared in severity
 * order, most attention first) that is present. `absent` ("nothing set up") is not a verdict and is
 * ignored; `null` when no state carries one. One rule, read from the shared table, never restated.
 */
export function worstScopeState(states: readonly ScopeReadinessState[]): ScopeReadinessState | null {
  const present = new Set<ScopeReadinessState>(states.filter((s) => s !== 'absent'))
  return SCOPE_READINESS_STATES.find((s) => present.has(s)) ?? null
}

export interface ScopeBarItem {
  id: string
  label: string
  /** Omit entirely when this scope carries no readiness; `'loading'` while it is being fetched. */
  readiness?: ScopeBarReadiness | 'loading'
  disabled?: boolean
  /**
   * Why it is disabled. Required in practice, not by the type: a disabled control that cannot
   * explain itself is a dead end (reference_disabled_control_cannot_explain). It becomes the
   * chip's tooltip and its `aria-description`.
   */
  disabledReason?: string
}

export interface ScopeBarProps {
  /**
   * Show the readiness PERCENTAGE beside the state word. Default `true`.
   *
   * 🔴 The asymmetry is the point (spec §14.4). When a chip cannot fit both, the STATE survives and
   * the number is dropped — never the reverse. `Amazon · Blocked` still tells an operator which tab
   * to open next; `Amazon 71%` does not, because 71% is one numeral standing for two different
   * verdicts: "warnings, publishable" and "blocked". A bar that drops the word to keep the number
   * has kept the decoration and thrown away the answer.
   */
  showPercent?: boolean
  /**
   * A visible eyebrow before the chips ("SCOPE").
   *
   * When given it is ALSO the group's accessible name, via `aria-labelledby` — so the label a
   * sighted operator reads and the one a screen reader announces are the same string, and cannot
   * drift apart the way a visible label plus a separate `aria-label` eventually does.
   */
  label?: string
  /** Accessible name when there is no visible `label`. A radiogroup with no name is unlabelled. */
  ariaLabel?: string
  items: ScopeBarItem[]
  active: string
  onChange: (id: string) => void
  /** The `[+]` affordance at the end of the chips (adding a listing alias, connecting a channel). */
  onAdd?: () => void
  addLabel?: string
  /**
   * The right-hand controls — market, locale.
   *
   * They are a SLOT, not props, on purpose: the bar must never grow a second control for a fact a
   * chip already states. The chips name the channel; whatever goes here names the coordinate they
   * are read at. Two controls for one fact is what sank the reverted ads scope bar.
   */
  right?: ReactNode
  className?: string
  /**
   * `'chips'` (default) — the radiogroup of chips, unchanged. `'menu'` (Step 4.3 #2, R-51) — ONE 28px
   * trigger showing the active scope exactly as its chip would, and a listbox of every scope that
   * still carries each one's dot, state word and percentage (and a held scope's reason). The states
   * move behind a click; they are never dropped.
   */
  variant?: 'chips' | 'menu'
}

function pctLabel(r: ScopeBarReadiness): string {
  return r.pct == null ? '—' : `${Math.round(r.pct)}%`
}

function chipTitle(item: ScopeBarItem): string | undefined {
  if (item.disabled && item.disabledReason) return item.disabledReason
  const r = item.readiness
  if (!r) return undefined
  if (r === 'loading') return `${item.label} — checking readiness…`
  // The card says it all, and a native tooltip would lie over it.
  if (r.detail) return undefined
  const meta = readinessMeta(r.state, 'scope')
  // The state word and the percentage are both ON the chip now (§14.4), so the tooltip no longer
  // repeats them — it carries the part that does not fit: the sentence explaining the verdict. The
  // percentage stays in the title regardless of `showPercent`, so a chip that dropped the number
  // for width still has it on hover rather than losing it outright.
  const head = r.summary != null ? `${item.label} — ${r.summary}` : r.pct == null ? `${item.label} — ${meta.label}` : `${item.label} — ${meta.label} · ${pctLabel(r)}`
  // The caller's `note` is the server's own sentence and outranks the generic hint; neither is
  // reworded here.
  return `${head}. ${r.note ?? meta.hint}`
}

/**
 * ScopeBar — choose which LAYER of a record you are editing.
 *
 * A row of chips (a master/base scope plus one per channel), each carrying how complete that scope
 * is, and a slot for the coordinate controls those chips are read at. Built for the Product Edit
 * Studio (PES.1), where the same sheet is re-projected per scope.
 *
 * ⚠ It is not a filter bar. It does not narrow a result set; it changes which stored layer the
 * surface below is showing and writing. The ads console's `*ScopeBar` files answer the other
 * question (market × portfolio × campaign reach) and were merged into `AdsFilterBar` — nothing
 * here is a fork of them, and nothing there should become a fork of this. That page-local bar was
 * re-forked at least three times precisely because it never became one DS component
 * (reference_ra_scope_bar_forked_three_times).
 *
 * Semantics: a `radiogroup`, because this is one choice out of N — not a tablist, which would put a
 * second set of tab semantics beside the surface's real tab strip. Arrow keys move the selection;
 * a roving tabindex keeps the group a single tab stop.
 */
export function ScopeBar({
  label,
  ariaLabel = 'Scope',
  items,
  active,
  onChange,
  onAdd,
  addLabel = 'Add',
  right,
  className,
  showPercent = true,
  variant = 'chips',
}: ScopeBarProps) {
  const listRef = useRef<HTMLDivElement>(null)
  const labelId = useId()

  // Reveal the editing destination after navigation, readiness updates and resize.
  // Move only this track; changing scope must never scroll the surrounding page.
  useLayoutEffect(() => {
    const list = listRef.current
    const selected = list?.querySelector<HTMLButtonElement>(`[data-scope-id="${CSS.escape(active)}"]`)
    if (!list || !selected) return
    const reveal = () => {
      const track = list.getBoundingClientRect(), chip = selected.getBoundingClientRect()
      if (chip.left < track.left + 3 || chip.width > track.width) list.scrollLeft += chip.left - track.left - 3
      else if (chip.right > track.right - 3) list.scrollLeft += chip.right - track.right + 3
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    observer.observe(selected)
    return () => observer.disconnect()
  }, [active, items])
  // The chips track scrolls sideways: while it does, the bar keeps its scrollbar in a band under the chips
  // (patterns.css), never over a chip or its focus ring.
  useHorizontalOverflow(listRef, { enabled: variant !== 'menu' })

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return
      // Held scopes remain reachable so their refusal can be read.
      const usable = items
      if (usable.length < 2) return
      e.preventDefault()
      const focused = (e.target as HTMLElement).closest<HTMLElement>('[data-scope-id]')?.dataset.scopeId ?? active
      const at = usable.findIndex((i) => i.id === focused)
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? usable.length - 1
            : e.key === 'ArrowRight'
              ? (at + 1 + usable.length) % usable.length
              : (at - 1 + usable.length) % usable.length
      const target = usable[next]
      if (!target) return
      if (!target.disabled) onChange(target.id)
      // A held target receives focus without changing the selected scope.
      listRef.current
        ?.querySelector<HTMLButtonElement>(`[data-scope-id="${CSS.escape(target.id)}"]`)
        ?.focus()
    },
    [items, active, onChange],
  )

  if (variant === 'menu') {
    return (
      <div className={['nds-scopebar', 'is-menu', className ?? ''].filter(Boolean).join(' ')}>
        {label && <span className="nds-scopebar-label" id={labelId}>{label}</span>}
        <ScopeMenu items={items} active={active} onChange={onChange} showPercent={showPercent} labelId={label ? labelId : undefined} ariaLabel={ariaLabel} />
        {right != null && <div className="nds-scopebar-right">{right}</div>}
      </div>
    )
  }

  return (
    <div className={['nds-scopebar', className ?? ''].filter(Boolean).join(' ')}>
      {label && (
        <span className="nds-scopebar-label" id={labelId}>
          {label}
        </span>
      )}
      <div
        className="nds-scopebar-chips"
        role="radiogroup"
        aria-labelledby={label ? labelId : undefined}
        aria-label={label ? undefined : ariaLabel}
        ref={listRef}
        onKeyDown={onKeyDown}
      >
        {items.map((item) => {
          const on = item.id === active
          const r = item.readiness
          const loading = r === 'loading'
          const ready = r && r !== 'loading' ? r : null
          const tone = ready ? readinessMeta(ready.state, 'scope').tone : null
          const button = (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={on}
              // One Tab stop; arrows also reach held scopes without selecting them.
              tabIndex={on ? 0 : -1}
              data-scope-id={item.id}
              className={['nds-scope', on ? 'on' : ''].filter(Boolean).join(' ')}
              aria-disabled={item.disabled || undefined}
              title={chipTitle(item)}
              aria-description={item.disabled ? item.disabledReason : undefined}
              onClick={() => { if (!item.disabled) onChange(item.id) }}
            >
              {tone && <span className={`nds-scope-dot ${tone}`} aria-hidden />}
              <span className="nds-scope-label">{item.label}</span>
              {/* §14.4 — the STATE word, and it comes before the number. `Master 71%` and
                  `Amazon 71%` showed one numeral for "warnings, publishable" and "blocked"; the
                  word is the half that tells an operator which tab to open next, so it is the half
                  that survives when the chip runs out of room. Not `aria-hidden`: it is the chip's
                  answer, not decoration. */}
              {ready && (
                <>
                  <span className="nds-scope-sep" aria-hidden>·</span>
                  <span className="nds-scope-state">{ready.summary ?? readinessMeta(ready.state, 'scope').label}</span>
                </>
              )}
              {/* Measuring is a SKELETON, never a dash: `—` already means "not scored / not listed",
                  so reusing it would say the answer is nothing when the answer is not in yet
                  (UX.1 §3.6(3)). `aria-busy` is what tells a screen reader the same thing the
                  shimmer tells the eye. */}
              {loading && (
                <span
                  className="nds-scope-pct loading"
                  role="status"
                  aria-busy="true"
                  aria-label={`${item.label} — checking readiness`}
                />
              )}
              {/* Dropped, not shrunk, when width forces the choice — and only ever the number.
                  It stays in `chipTitle` on hover either way, so it is de-prioritised rather than
                  lost.

                  🔴 `absent` renders NO dash (hub #549). For the other three states `—` means
                  "this scope has a verdict but no score", which is a real second fact. For
                  `absent` the state word already IS "nothing has been set up here", so the dash
                  repeats it — `eBay · Not set up —` says the same thing twice, and the second time
                  in a glyph that elsewhere means something else. Reviewed on market DE, where
                  every scope is absent. */}
              {ready && showPercent && ready.summary == null && !((ready.state === 'absent' || ready.state === 'notComputed') && ready.pct == null) && (
                <span className={`nds-scope-pct${ready.pct == null ? ' unknown' : ''}`}>
                  {pctLabel(ready)}
                </span>
              )}
            </button>
          )
          return item.disabled && item.disabledReason
            ? <InfoTip key={item.id} tip={item.disabledReason}>{button}</InfoTip>
            : button
        })}
        {onAdd && (
          <button type="button" className="nds-scope add" onClick={onAdd} title={addLabel} aria-label={addLabel}>
            <Plus size={13} aria-hidden />
          </button>
        )}
      </div>
      {right != null && <div className="nds-scopebar-right">{right}</div>}
    </div>
  )
}

/** Whether a scope shows its percentage — the chip's rule, one definition for chip, trigger and option. */
function showsPct(r: ScopeBarReadiness, showPercent: boolean): boolean {
  return showPercent && r.summary == null && !((r.state === 'absent' || r.state === 'notComputed') && r.pct == null)
}

/** The state text an option trails with: the summary, or the state word and (when shown) the percentage. */
function stateText(r: ScopeBarReadiness, showPercent: boolean): string {
  if (r.summary != null) return r.summary
  const word = readinessMeta(r.state, 'scope').label
  return showsPct(r, showPercent) ? `${word} · ${pctLabel(r)}` : word
}

/**
 * The menu's rows, from the same items the chips render — one per scope, in order. PURE apart from
 * the dot node. A held scope keeps its reason (`heldReason`: reachable, announced, never selected);
 * a loading scope says so rather than showing a dash.
 */
export function scopeMenuOptions(items: readonly ScopeBarItem[], showPercent = true): ListboxPanelOption[] {
  return items.map((item) => {
    const r = item.readiness
    const ready = r && r !== 'loading' ? r : null
    const tone = ready ? readinessMeta(ready.state, 'scope').tone : null
    return {
      value: item.id,
      label: item.label,
      leading: tone ? <span className={`nds-scope-dot ${tone}`} aria-hidden /> : undefined,
      trailing: item.disabled ? 'Unavailable' : r === 'loading' ? 'Checking…' : ready ? stateText(ready, showPercent) : undefined,
      title: chipTitle(item),
      heldReason: item.disabled ? item.disabledReason ?? 'Unavailable' : undefined,
    }
  })
}

/**
 * Where a key goes between the open list and its card. PURE. The list keeps every key it has; from it, → and Tab step into
 * the card's action. In the card, ← and Shift+Tab go back to the row; Tab leaves (the menu closes onto its trigger and the
 * browser's Tab goes on); Esc closes.
 */
export function scopeCardKey(key: string, shift: boolean, at: 'list' | 'card', hasAction: boolean): 'action' | 'row' | 'leave' | 'close' | null {
  if (at === 'list') return hasAction && !shift && (key === 'ArrowRight' || key === 'Tab') ? 'action' : null
  if (key === 'Escape') return 'close'
  if (key === 'ArrowLeft' || (key === 'Tab' && shift)) return 'row'
  return key === 'Tab' ? 'leave' : null
}

/** ms a pointer rests on the trigger before its card opens, and on another row before the card changes to it. */
const CARD_DELAY = 350
const ROW_DELAY = 120
/** ms the card waits for a pointer that is on its way from the trigger. */
const CARD_BRIDGE = 180

/** The card itself: the scope, the sentence, the first few reasons, and the one action. */
function ScopeCard({ item, onAction }: { item: ScopeBarItem; onAction: (run: () => void) => void }) {
  const r = item.readiness
  if (!r || r === 'loading' || !r.detail) return null
  const { headline, items = [], notes = [], action } = r.detail
  return (
    <div className="nds-scope-card" role="group" aria-label={`${item.label}: ${headline}`} data-scope-card={item.id}>
      <span className="nds-scope-card-hd"><span className={`nds-scope-dot ${readinessMeta(r.state, 'scope').tone}`} aria-hidden />{item.label}</span>
      <p className="nds-scope-card-line">{headline}</p>
      {items.length > 0 && (
        <ul className="nds-scope-card-items">
          {items.map((i) => (
            <li key={i.id}>
              {i.imageUrl ? <img src={i.imageUrl} alt="" loading="lazy" /> : <span className="nds-scope-card-noimg" aria-hidden />}
              <span className="nds-scope-card-what"><span className="nds-scope-card-title">{i.title}</span><span className="nds-scope-card-text">{i.text}</span></span>
            </li>
          ))}
        </ul>
      )}
      {notes.map((note) => <p className="nds-scope-card-note" key={note}>{note}</p>)}
      {action && <Button size="sm" variant="primary" className="nds-scope-card-action" onClick={() => onAction(action.onSelect)}>{action.icon}{action.label}</Button>}
    </div>
  )
}

function ScopeMenu({ items, active, onChange, showPercent, labelId, ariaLabel }: {
  items: ScopeBarItem[]; active: string; onChange: (id: string) => void; showPercent: boolean; labelId?: string; ariaLabel: string
}) {
  const [open, setOpen] = useState(false)
  // The card under the closed trigger, and the row whose card stands beside the open list.
  const [peek, setPeek] = useState(false)
  const [shown, setShown] = useState(active)
  const ref = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const faceId = useId()
  const cardId = useId()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Closing the menu gives the focus back to the trigger; that focus must not open the card over what was just chosen.
  const quiet = useRef(false)
  const order = useRef<string[]>([])
  // Two panels, two placements: the card alone and the list with its card have other sizes.
  const menu = usePopoverPosition(open, ref, { width: 'anchor' })
  const card = usePopoverPosition(peek && !open, ref, { width: 'auto' })
  const { popRef, style } = open ? menu : card
  const later = (ms: number, run: () => void) => { clearTimeout(timer.current); timer.current = setTimeout(run, ms) }
  useEffect(() => () => clearTimeout(timer.current), [])
  const close = () => { clearTimeout(timer.current); setOpen(false); setPeek(false); quiet.current = true; triggerRef.current?.focus() }
  useClickAway([ref, menu.popRef, card.popRef], () => { setOpen(false); setPeek(false) }, open || peek)
  const item = items.find((i) => i.id === active)
  const r = item?.readiness
  const ready = r && r !== 'loading' ? r : null
  const tone = ready ? readinessMeta(ready.state, 'scope').tone : null
  const held = item?.disabled === true
  const detailOf = (i: ScopeBarItem | undefined) => i?.readiness && i.readiness !== 'loading' ? i.readiness.detail : undefined
  // Opt-in: a bar whose items carry no `detail` keeps its markup, its widths and its keys.
  const rich = items.some((i) => detailOf(i))
  const detail = detailOf(item)
  const beside = items.find((i) => i.id === shown) ?? item
  const act = (run: () => void) => { clearTimeout(timer.current); setOpen(false); setPeek(false); run() }
  const focusAction = () => popRef.current?.querySelector<HTMLElement>('.nds-scope-card-action')?.focus()
  const peekIn = () => { if (detail && !open) later(CARD_DELAY, () => setPeek(true)) }
  const peekOut = () => { if (!open) later(CARD_BRIDGE, () => setPeek(false)) }

  const onPanelKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const inCard = !!(e.target as HTMLElement).closest?.('.nds-scope-card')
    const move = scopeCardKey(e.key, e.shiftKey, inCard ? 'card' : 'list', !!detailOf(open ? beside : item)?.action)
    if (!move) return
    // Leaving forward: the focus goes to the trigger, and the browser's own Tab carries on from there.
    if (move === 'leave') { close(); return }
    e.preventDefault()
    e.stopPropagation()
    if (move === 'action') focusAction()
    else if (move === 'close' || !open) close()
    else popRef.current?.querySelectorAll<HTMLElement>('[role="option"]')[Math.max(0, order.current.indexOf(beside?.id ?? active))]?.focus()
  }
  const onPanelOver = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    // On its way to the card, the pointer may cross another row: the card changes only when it rests there.
    if (target.closest('.nds-scope-card')) { clearTimeout(timer.current); return }
    const row = target.closest('[role="option"]')
    if (!row || !popRef.current) return
    const id = order.current[[...popRef.current.querySelectorAll('[role="option"]')].indexOf(row)]
    if (id && id !== shown) later(ROW_DELAY, () => setShown(id))
  }

  const list = (
    <ListboxPanel
      panelRef={rich ? undefined : popRef}
      style={rich ? undefined : style}
      className="nds-scope-menu-pop"
      ariaLabel={ariaLabel}
      options={scopeMenuOptions(items, showPercent)}
      value={active}
      onCommit={(id) => { onChange(id); close() }}
      onCancel={close}
      {...(rich ? { onMatchesChange: (matches: readonly { value: string }[]) => { order.current = matches.map((m) => m.value) },
        onActiveIndexChange: (index: number) => { const id = order.current[index]; if (id) { clearTimeout(timer.current); setShown(id) } } } : {})}
    />
  )

  return (
    <div className={rich ? 'nds-scope-menu has-detail' : 'nds-scope-menu'} ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        className="nds-scope nds-scope-trigger"
        data-scope-trigger=""
        data-scope-id={active}
        data-scope-held={held ? 'true' : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={peek && !open ? cardId : undefined}
        aria-labelledby={labelId ? `${labelId} ${faceId}` : undefined}
        aria-label={labelId ? undefined : ariaLabel}
        aria-description={held ? item?.disabledReason : detail ? scopeDetailText(detail) : undefined}
        title={item ? chipTitle(item) : undefined}
        onClick={() => { clearTimeout(timer.current); setPeek(false); setShown(active); setOpen((o) => !o) }}
        {...(rich ? {
          onMouseEnter: peekIn,
          onMouseLeave: peekOut,
          onFocus: (e: { currentTarget: HTMLElement }) => { if (detail && !quiet.current && e.currentTarget.matches(':focus-visible')) later(CARD_DELAY, () => setPeek(true)) },
          onBlur: (e: { relatedTarget: EventTarget | null }) => { quiet.current = false; if (!open && !popRef.current?.contains(e.relatedTarget as Node | null)) peekOut() },
          onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
            if (!peek || open) return
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); clearTimeout(timer.current); setPeek(false) }
            else if (e.key === 'Tab' && !e.shiftKey && detail?.action) { e.preventDefault(); focusAction() }
          },
        } : {})}
      >
        <span id={faceId} className="nds-scope-face">
          {tone && <span className={`nds-scope-dot ${tone}`} aria-hidden />}
          <span className="nds-scope-label">{item?.label ?? active}</span>
          {ready && (
            <>
              <span className="nds-scope-sep" aria-hidden>·</span>
              <span className="nds-scope-state">{ready.summary ?? readinessMeta(ready.state, 'scope').label}</span>
            </>
          )}
          {r === 'loading' && <span className="nds-scope-pct loading" role="status" aria-busy="true" aria-label={`${item?.label ?? active} — checking readiness`} />}
          {ready && showsPct(ready, showPercent) && <span className={`nds-scope-pct${ready.pct == null ? ' unknown' : ''}`}>{pctLabel(ready)}</span>}
        </span>
        <ChevronDown size={13} className="chev" aria-hidden />
      </button>
      {open && createPortal(rich
        ? <div ref={popRef} style={style} className="nds-scope-pop" onKeyDownCapture={onPanelKey} onMouseOver={onPanelOver}>
            {list}
            {beside && <ScopeCard item={beside} onAction={act} />}
          </div>
        : list, document.body)}
      {rich && peek && !open && detail && item && createPortal(
        <div ref={popRef} id={cardId} style={style} className="nds-scope-pop" onKeyDownCapture={onPanelKey} onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={peekOut}>
          <ScopeCard item={item} onAction={act} />
        </div>, document.body)}
    </div>
  )
}
