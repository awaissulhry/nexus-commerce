'use client'

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { ChevronRight, Filter, Hand, X } from 'lucide-react' // F-MS-104: + Hand; owr-s2-39b: + ChevronRight (the qcard's arrow)
import { Button, FilterChip, Pill, Tag, Tooltip } from '@nexus/ui/primitives' // F-SA-275: + Pill; F-MS-104: + Tooltip
import { STAGE_SET_CHECK_DAYS } from '@nexus/factory-domain/production-brand/stage-set' // F-MS-104
import './sheet.css'
import './chips.css' // F-CW-101: the chips' own styles (a new file beside the new parts)
// ---- pg-w1 (portal grid plan § 2): the shared order cells (lib/order-cells) — the door, the status chip, the mark chip, a time kept
// whole. The sheet re-exports the door and the tail, so its importers stay as they are. Imported after the sheet's own css: the
// shared rules (moved verbatim) load after it, the cascade keeps its order.
import { DoorCell } from '../../../../../lib/order-cells/view/DoorCell'
import { StateChip } from '../../../../../lib/order-cells/view/StateChip'
import { MarkChip } from '../../../../../lib/order-cells/view/MarkChip'
import { tailWhole } from '../../../../../lib/order-cells/tail-whole'
export { DoorCell, tailWhole }
export { MessagesHeader, NewMessagesBubble } from '../../../../../lib/last-message-cell/view/NewMessagesBubble' // pg-w1 (Z10): the bubble on both faces
// ---- end pg-w1
// ---- F-SA-275: the production columns' cells (the shared health chip and the production parts' words, the supervisor marks) ----
import { HealthPill } from '../../../../../lib/production/view/HealthPill'
import { ageOf } from '../../../../../lib/production/model'
import { useProductionWords } from '../../../../../lib/production/words'
import { formatDate } from '../../../../../lib/i18n/format' // F-CW-102: a deposit's due day
import { useLocale } from '../../../../../lib/i18n/provider' // F-CW-102
import type { OrderRow } from '../../api'
import { STATUS_TONE } from '../../model'
import { answerHrefOf, supervisorCellOf, waitingItemsOf, type WaitingMark } from './model'
// ---- end F-SA-275
// ---- F-CW-102: the row's chips (Where it is, Customer urgency); pg-w1: the New messages bubble is the shared cell's (re-exported above) ----
import { Banknote, CirclePause, Hourglass, Lock, MessageSquare } from 'lucide-react'
import { romeToday } from '../../model'
import { healthChipOf, orderHref, piecesPartsOf, priorityChipOf, stageChipOf, stopChipOf, urgencyChipOf, type PiecesPart, type StopChip } from './model'
import { PHASE_ICON } from '../../../../../lib/order-groups/groups' // pg-w1: the group marks of both faces
// ---- owr-s2-34 (look round 5, C-O10a; prototype rec.js ordersGrid): the design's grid on the customer's Work tab — "Where it is" in one
// line (the department chip, On hold, the department bar: lib/department + the orders sheet's DeptDots), Urgency (Late, else
// Restricted) and New messages as a flag ("2 new"), in the office cards' flag look (lib/orders-sheet office-cards.css) ----
import { Clock } from 'lucide-react'
import { departmentByNo, departmentToneClass, fixedDepartments, unknownDepartment } from '../../../../../lib/department/model'
import { useDepartmentWords } from '../../../../../lib/department/words'
import { DeptChip } from '../../../../../lib/department/view/DeptChip'
import { DeptDots } from '../../../../../lib/orders-sheet/view/DeptDots'
import type { SheetDepartmentStep } from '../../../../../lib/orders-sheet/model'
import { dockClick } from '../../../../../lib/last-message-cell/view/LastMessageCell'
import type { Unread } from '../../../../../lib/last-message-cell/model'
import '../../../../../lib/orders-sheet/view/office-cards.css'
// ---- end owr-s2-34
// ---- end F-CW-102

type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/**
 * B-TH-225 / B-TH-226 — the parts of the Orders sheet the design system does not have (Owner yes on decision 2: they live in
 * factory-web): the door (a real link in the link colour, or plain words with the reason when the reader may not open it), the
 * peek card (a link that shows a small card after half a second of rest or on focus; Space opens it at once), the funnel
 * button (a value that narrows the sheet, never a page) and the chips row (F-SA-224: the Customer switcher is areas/sales/_shared). Words: the `orders-sheet`
 * catalogue. F-SA-212: the Picture cell and its viewer are the ONE picture part (lib/record-picture).
 */

// ---- doors -------------------------------------------------------------------------------------------------------------------
// pg-w1: the door cell (DoorCell) is the shared cells' (lib/order-cells/view/DoorCell.tsx), re-exported above.

/** A value that narrows the sheet (Brand, Status, Company): a button with the funnel mark, never a page. */
export function FunnelButton({ tip, onClick, children }: { tip: string; onClick?: () => void; children: ReactNode }) {
  return (
    <button type="button" className="fw-sheet-funnel" title={tip} aria-label={tip} onClick={onClick} disabled={!onClick}>
      <span className="fw-sheet-funnel-value">{children}</span>
      <Filter size={12} aria-hidden />
    </button>
  )
}

// ---- the peek card -----------------------------------------------------------------------------------------------------------

const PEEK_AFTER = 500
const PEEK_CLOSE = 300

/**
 * A door with a peek (grid-F30): the link opens its thing on a click; resting on it half a second (or focusing it) shows a small
 * card under it, which stays while the pointer moves onto it and closes 300 ms after it leaves; Space on the link opens the card
 * at once and moves into it; Esc closes it and returns to the link. Touch: no peek, a tap opens.
 */
export function PeekLink({ href, className, label, children, card }: { href: string; className?: string; label: string; children: ReactNode; card: () => ReactNode }) {
  const anchor = useRef<HTMLAnchorElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const [moveIn, setMoveIn] = useState(false)

  const later = (next: boolean, ms: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(next), ms)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  useLayoutEffect(() => {
    if (!open || !anchor.current) return
    const rect = anchor.current.getBoundingClientRect()
    const height = panel.current?.offsetHeight ?? 160
    const width = panel.current?.offsetWidth ?? 280
    const below = rect.bottom + 6 + height <= window.innerHeight - 8
    setPos({ top: below ? rect.bottom + 6 : Math.max(8, rect.top - 6 - height), left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) })
  }, [open])
  useEffect(() => {
    if (open && moveIn) panel.current?.querySelector<HTMLElement>('a, button')?.focus()
  }, [open, moveIn, pos])
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    window.addEventListener('scroll', close, true)
    return () => window.removeEventListener('scroll', close, true)
  }, [open])

  const onKey = (event: ReactKeyboardEvent) => {
    if (event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      clearTimeout(timer.current)
      setMoveIn(true)
      setOpen(true)
    } else if (event.key === 'Escape' && open) {
      event.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <>
      <Link
        ref={anchor}
        href={href}
        className={className}
        data-door=""
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerEnter={(event) => (event.pointerType === 'touch' ? undefined : later(true, PEEK_AFTER))}
        onPointerLeave={(event) => (event.pointerType === 'touch' ? undefined : later(false, PEEK_CLOSE))}
        onFocus={() => {
          setMoveIn(false)
          later(true, PEEK_AFTER)
        }}
        onBlur={(event) => {
          if (panel.current?.contains(event.relatedTarget as Node | null)) return
          later(false, PEEK_CLOSE)
        }}
        onKeyDown={onKey}
      >
        {children}
      </Link>
      {open &&
        createPortal(
          <div
            ref={panel}
            className="nds-detailpop fw-sheet-peek"
            role="dialog"
            aria-label={label}
            style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
            onMouseEnter={() => clearTimeout(timer.current)}
            onMouseLeave={() => later(false, PEEK_CLOSE)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.stopPropagation()
              setOpen(false)
              anchor.current?.focus()
            }}
            onBlur={(event) => {
              if (panel.current?.contains(event.relatedTarget as Node | null) || event.relatedTarget === anchor.current) return
              later(false, PEEK_CLOSE)
            }}
          >
            {card()}
          </div>,
          document.body,
        )}
    </>
  )
}

/** A peek card's body: its title, rows of facts, a last line and the Open link. */
export function PeekCard({ title, rows, note, open }: { title: ReactNode; rows: ReadonlyArray<[string, ReactNode]>; note?: ReactNode; open: { href: string; label: string } }) {
  return (
    <>
      <p className="nds-detailpop-h">{title}</p>
      <dl className="fw-sheet-peek-rows">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {note && <p className="nds-detailpop-note">{note}</p>}
      <p className="nds-detailpop-foot">
        <Link className="fw-sheet-door" href={open.href}>
          {open.label}
        </Link>
      </p>
    </>
  )
}

// ---- the chips row ---------------------------------------------------------------------------------------------------------------

export interface SheetChip {
  readonly id: string
  readonly label: string
  /** F-SA-221: none — the page holds the term (the Made-to-measure page's "Made to measure"): a fixed chip without ✕. */
  readonly onClear?: (() => void) | null
  /** F-CW-101: quiet words beside the chip that say what it holds (a phase's whys: "1 waits for a yes · 1 waits for the deposit"). */
  readonly note?: string | null
}

/** Every narrowing as a chip with ✕ (grid-F25: nothing filters the sheet that is not a chip); Clear all from two on. */
// F-SA-221: a term the page holds is a fixed chip (said, never removable); Clear all counts the removable ones and keeps it.
export function SheetChips({ chips, t, onClearAll }: { chips: readonly SheetChip[]; t: Translate; onClearAll: () => void }) {
  if (chips.length === 0) return null
  const removable = chips.filter((chip) => chip.onClear)
  return (
    <div className="fw-sheet-chips" role="group" aria-label={t('chips.label')}>
      {chips.map((chip) => {
        const drawn = chip.onClear ? (
          <FilterChip key={chip.id} pressed onClick={chip.onClear} aria-label={t('chips.remove', { name: chip.label })}>
            {chip.label} <X size={12} aria-hidden />
          </FilterChip>
        ) : (
          <Tag key={chip.id} tone="info">
            {chip.label}
          </Tag>
        )
        // F-CW-101: a chip may say in quiet words what it holds (never a second chip).
        return chip.note ? (
          <span key={chip.id} className="fw-sheet-chip-noted">
            {drawn}
            <span className="fw-sheet-chip-note">{chip.note}</span>
          </span>
        ) : (
          drawn
        )
      })}
      {removable.length > 1 && (
        <Button size="sm" variant="link" onClick={onClearAll}>
          {t('chips.clearAll')}
        </Button>
      )}
    </div>
  )
}

// F-SA-224: the Customer switcher moved to areas/sales/_shared/customer-switcher (one customer filter for every Sales list).

// ── F-SA-275 (sales page plan N5 / N2, picks R5, P10, P4; 11-customer-page §3.5): Where it is, Waiting on, Supervisor ──────────────

// ── F-MS-104 ──
/**
 * F-MS-104 (04 §5, R17): beside a stage set by hand, a 12 px hand (aria-hidden) and the same words for a screen reader; the DS
 * Tooltip says the order holds who and why (no name, no reason in the list). Amber once it was set 7 days ago or more, and then the
 * words say "check it" too (never the colour alone). Part of the stage, not a third mark: the dense cell keeps the stage and health.
 */
export function ByHandMark({ old, t }: { old: boolean; t: Translate }) {
  const days = STAGE_SET_CHECK_DAYS
  return (
    <Tooltip label={t(old ? 'list.byHand.oldTip' : 'list.byHand.tip', { days })} portal>
      <span className={old ? 'fw-sheet-hand old' : 'fw-sheet-hand'} data-by-hand={old ? 'old' : ''}>
        <Hand size={12} aria-hidden />
        <span className="nds-vh">{t(old ? 'list.byHand.oldMark' : 'list.byHand.mark', { days })}</span>
      </span>
    </Tooltip>
  )
}
// ── end F-MS-104 ──

/**
 * Where it is: the plain stage (the words the customer reads too) and the health chip (no "why" in a dense cell), then this order's
 * own pieces ("120 of 300 sewn") or "Sewing not counted here" (never 0). No stage kept (waiting for a yes, shipped, closed…): the
 * order's status. Not read: "—". F-MS-104: a stage set by hand carries its mark (ByHandMark); the customer page's Work tab draws
 * this same cell.
 * F-CW-102 (10-design §3.5; lead settles S3, S13, S15, S38) — the chips cell, the same on every host of the ONE sheet. Line 1 = up to
 * three chips, never cut: (1) the stage with its group's mark — the order's real status word where no stage is "now" (Partly
 * shipped with its pieces); (2) the health, only Late / At risk; (3) the ONE thing that stops it or who it waits on (a door where
 * there is one: On hold → the order's Production tab, a request → its review). Line 2 = this order's own pieces ("Sewn 152 of 244 ·
 * 24 ready now"), quiet. The chips WRAP whole (never half a chip): when they need two lines the pieces line gives way for that row
 * (it stays in the cell's tooltip; the row keeps its height). `dense` (a narrow cell beside the dock): chip 3 keeps its head — its
 * tail ("· due 25 Nov", "· 3 d") and its mark go to its tooltip. F-CP-107 (cp-fx16) stays: with the Status column on screen a
 * status word is never said twice.
 */
export function WhereItIsCell({ row, t, s, statusShown = false, waitingShown = false, mark, prefix, doorHref, today, now, dense = false, half, line = false, qcard = false }: { row: OrderRow; t: Translate; s: Translate; statusShown?: boolean; /** cw fx5 (walk W-29): the Waiting on column is on screen — chip 3 never repeats it. */ waitingShown?: boolean; mark?: WaitingMark | null; prefix?: string; doorHref?: ((requestId: string) => string) | null; today?: string; now?: number; dense?: boolean; /** cw fx5 (walk W-13): one half for the phone card — its chips (they wrap freely), or its pieces line (it wraps, never cut); nothing to say: nothing drawn. */ half?: 'chips' | 'pieces'; /** owr-s2-34: the design's ONE line (WhereLine below). */ line?: boolean; /** owr-s2-39b step 3: the design's phone qcard — the ONE line's chip without the department bar (prototype `lifeChip(o)` alone); nothing to say: nothing drawn. */ qcard?: boolean }) {
  const w = useProductionWords()
  const locale = useLocale()
  const stage = stageChipOf(row)
  // Not read (the production part comes with the column): nothing is guessed.
  if (!stage) return half || qcard ? null : <span className="fw-sheet-plain">—</span>
  const health = healthChipOf(row)
  const stop = stopChipOf(row, mark, today ?? romeToday(), waitingShown)
  const pieces = piecesPartsOf(row)
  // F-CP-107 (cp-fx16): the same fact never twice in one row — a status word is not repeated beside the Status column.
  const first = stage.kind === 'status' && statusShown ? null : stage
  const piecesText = pieces.map((part) => (part.kind === 'stage' ? w.t(`parts.stage.${part.stage}`) : piecesWords(part, t, s, w.t))).join(' · ')
  const piecesLine =
    pieces.length > 0 ? (
      <span className={half === 'pieces' ? 'fw-sheet-wi-pcs is-wrap' : 'fw-sheet-wi-pcs'}>
        {pieces.map((part, index) => (
          <Fragment key={index}>
            {index > 0 && ' · '}
            {part.kind === 'stage' ? (
              <>
                <b>{w.t(`parts.stage.${part.stage}`)}</b>
                {part.byHand && <ByHandMark old={part.byHand.old} t={t} />}
              </>
            ) : part.strong ? (
              <b>{piecesWords(part, t, s, w.t)}</b>
            ) : (
              piecesWords(part, t, s, w.t)
            )}
          </Fragment>
        ))}
      </span>
    ) : null
  if (half === 'pieces') return piecesLine
  if ((line || qcard) && !half) return <WhereLine row={row} t={t} s={s} first={first} title={piecesText} prefix={prefix} doorHref={doorHref} now={now} dots={!qcard} />
  if (!first && !health && !stop) return half ? null : (piecesLine ?? <span className="fw-sheet-plain">—</span>)
  const Icon = first ? PHASE_ICON[first.phase] : null
  return (
    <span className={half === 'chips' ? 'fw-sheet-wi is-card' : dense ? 'fw-sheet-wi is-dense' : 'fw-sheet-wi'} title={half === 'chips' ? undefined : piecesText || undefined}>
      {first && Icon && first.kind === 'stage' && (
        <Pill tone="info" icon={<Icon size={11} aria-hidden />} className="fw-sheet-st">
          <b>{w.t(`parts.stage.${first.stage}`)}</b>
          {first.byHand && <ByHandMark old={first.byHand.old} t={t} /> /* F-MS-104 */}
        </Pill>
      )}
      {first && Icon && first.kind === 'status' && (
        // pg-w1: the shared status chip (lib/order-cells: the portal's list and the order page draw it too) — the same Pill.
        <StateChip chip={{ words: t(`status.${first.status}`), tone: STATUS_TONE[first.status], mark: Icon, ...(first.shipped ? { tail: s('shippedOf', first.shipped) } : {}), ...(first.status === 'CLOSED' ? { line: true } : {}) }} />
      )}
      {health && <HealthPill face="office" explain={false} computed={health} daysLate={row.daysLate} />}
      {stop && <StopChipPart chip={stop} row={row} t={t} s={s} prefix={prefix} doorHref={doorHref} dense={dense} now={now ?? Date.now()} date={(day) => formatDate(`${day}T12:00:00Z`, { locale })} />}
      {half !== 'chips' && piecesLine}
    </span>
  )
}

// ---- owr-s2-34 (look round 5, C-O10a "Where it is on two lines with extra chips"; prototype rec.js ordersGrid `<div class="row wrap">
// lifeChip(o) + (o.life === 'production' ? deptBar(o) : '')`, ui.js lifeChip / stageChip / deptBar) ----
/** The server's department states in the orders sheet's words (office-sheet/map.ts, the portal's list: the same three). */
const STEP_STATE: Readonly<Record<'DONE' | 'NOW' | 'TO_COME', SheetDepartmentStep['state']>> = Object.freeze({ DONE: 'done', NOW: 'now', TO_COME: 'later' })

/** owr-s2-34: the row's department bar as the orders sheet draws it — only for an order in production (the design's rule); none read: []. */
export function deptStepsOf(row: Pick<OrderRow, 'status' | 'departments'>): SheetDepartmentStep[] {
  if (row.status !== 'IN_PRODUCTION' || !row.departments) return []
  return row.departments.map((step) => ({ no: step.no, state: STEP_STATE[step.state] }))
}

/** owr-s2-34: the department the order's work is in now (prototype lifeChip0: an order in production says its department), else null. */
export const deptNowOf = (row: Pick<OrderRow, 'status' | 'departments'>): number | null => (row.status === 'IN_PRODUCTION' ? (row.departments?.find((step) => step.state === 'NOW')?.no ?? null) : null)

/**
 * owr-s2-34 — "Where it is" in the design's ONE line: the chip (an order in production: its department now, the number in its tone, the
 * short name — DeptChip, as the orders sheet's List; else today's chip 1, the stage or the state), "On hold" when a work order of it is
 * held (the design's yellow flag after the chip), then the department bar. No health chip (Late is the Urgency column's), no other
 * chip 3 (what waits is the card's "What waits:" line and the Waiting on column), no pieces line: it stays in the cell's tooltip.
 */
function WhereLine({ row, t, s, first, title, prefix, doorHref, now, dots = true }: { row: OrderRow; t: Translate; s: Translate; first: ReturnType<typeof stageChipOf> | null; title: string; prefix?: string | undefined; doorHref?: ((requestId: string) => string) | null | undefined; now?: number | undefined; /** owr-s2-39b: false on the phone qcard (the design's `lifeChip` alone). */ dots?: boolean }) {
  const w = useProductionWords()
  const say = useDepartmentWords()
  const locale = useLocale()
  const nowNo = deptNowOf(row)
  const dept = nowNo !== null ? (departmentByNo(fixedDepartments(say), nowNo) ?? unknownDepartment(nowNo, say('unknown', { no: nowNo }))) : null
  const steps = deptStepsOf(row)
  const held = row.production?.held === true
  const Icon = first ? PHASE_ICON[first.phase] : null
  return (
    <span className="fw-sheet-wi is-line" title={title || undefined}>
      {dept ? (
        <DeptChip dept={dept} />
      ) : first && Icon && first.kind === 'stage' ? (
        <Pill tone="info" icon={<Icon size={11} aria-hidden />} className="fw-sheet-st">
          <b>{w.t(`parts.stage.${first.stage}`)}</b>
          {first.byHand && <ByHandMark old={first.byHand.old} t={t} />}
        </Pill>
      ) : first && Icon && first.kind === 'status' ? (
        <StateChip chip={{ words: t(`status.${first.status}`), tone: STATUS_TONE[first.status], mark: Icon, ...(first.shipped ? { tail: s('shippedOf', first.shipped) } : {}), ...(first.status === 'CLOSED' ? { line: true } : {}) }} />
      ) : null}
      {held && <StopChipPart chip={{ kind: 'held' }} row={row} t={t} s={s} prefix={prefix} doorHref={doorHref} dense now={now ?? Date.now()} date={(day) => formatDate(`${day}T12:00:00Z`, { locale })} />}
      {dots && steps.length > 0 && <DeptDots steps={steps} />}
    </span>
  )
}

/**
 * owr-s2-34 (look round 5, C-O10a "design Urgency"; prototype rec.js ordersGrid: `lateFlag(o) || (o.restricted ? Restricted : —)`, ui.js
 * lateFlag) — the order is late (red clock "Late"; its days late are the hint), else restricted on the floor (red lock "Restricted"),
 * else a quiet "—". The customer's urgency and our priority keep their own column (Customer urgency, in Customise).
 */
export function urgencyFlagOf(row: Pick<OrderRow, 'daysLate' | 'restricted'>): 'late' | 'restricted' | null {
  if ((row.daysLate ?? 0) > 0) return 'late'
  return row.restricted === true ? 'restricted' : null
}

export function UrgencyFlagCell({ row, t, s }: { row: OrderRow; t: Translate; s: Translate }) {
  const flag = urgencyFlagOf(row)
  if (!flag) return <span className="fw-sheet-quiet">—</span>
  const late = flag === 'late'
  const words = late ? s('office.chip.late') : s('design.restricted')
  const hint = late ? t('list.daysLate', { count: row.daysLate ?? 0 }) : s('design.restrictedHint')
  return (
    <span className={`fw-oc-flag ${departmentToneClass('red')}`} title={hint} data-flag={flag}>
      {late ? <Clock size={12} aria-hidden /> : <Lock size={12} aria-hidden />}
      {words}
    </span>
  )
}

// ---- owr-s2-39b step 3 (look round 7 C-O10a: "Promised dates drawn as blue links · design plain dark text"; "phone: the old order card
// (underlined number, 'Thread' + ⋯, PO line, several chips, 'Subject —') · design the qcard (picture · number · subject · promised · chip
// · ›)"; prototype rec.js ordersGrid `.qcards` + `td` Promised, q-order.css:88 `.qcard{flex-wrap:wrap} .qcard-c{flex:0 0 100%;padding-left:46px}`)

/** The design grid's Promised: the day as plain text; none: a quiet "—" (Late is the Urgency column's). */
export function DesignPromised({ day }: { day: string | null }) {
  return day ? <span className="fw-sheet-plainday">{day}</span> : <span className="fw-sheet-quiet">—</span>
}

/**
 * The phone qcard's head — ONE link to the order: its picture (36 px, the ONE picture part; no picture window inside a link), the number
 * in bold over one small line "<subject, else New order> · promised <day>", the arrow. `subject` is said by the host through the ONE
 * no-subject rule (lib/order-cells/order-title.ts orderSubjectWith).
 */
export function QCardHead({ href, number, subject, promised, picture }: { href: string; number: string; subject: string; promised: string | null; picture: ReactNode }) {
  return (
    <Link className="fw-sheet-qcard" href={href}>
      {picture}
      <span className="fw-sheet-qcard-words">
        <b>{number}</b>
        <small>{promised ? `${subject} · ${promised}` : subject}</small>
      </span>
      <ChevronRight size={16} aria-hidden className="fw-sheet-qcard-go" />
    </Link>
  )
}

/**
 * The qcard's chips under its head (the design's `qcard-c`: `lifeChip(o)` + `lateFlag(o)` + Restricted): where it is (the ONE line's chip
 * and On hold, without the department bar), Late, Restricted. Nothing to say: nothing drawn (no empty line).
 */
export function QCardChips({ row, t, s, prefix, doorHref, today }: { row: OrderRow; t: Translate; s: Translate; prefix?: string; doorHref?: ((requestId: string) => string) | null; today?: string }) {
  const late = (row.daysLate ?? 0) > 0
  const restricted = row.restricted === true
  const where = stageChipOf(row) ? <WhereItIsCell row={row} t={t} s={s} qcard prefix={prefix} doorHref={doorHref ?? null} today={today} /> : null
  if (!where && !late && !restricted) return null
  return (
    <span className="fw-sheet-qcard-c">
      {where}
      {late && (
        <span className={`fw-oc-flag ${departmentToneClass('red')}`} title={t('list.daysLate', { count: row.daysLate ?? 0 })} data-flag="late">
          <Clock size={12} aria-hidden />
          {s('office.chip.late')}
        </span>
      )}
      {restricted && (
        <span className={`fw-oc-flag ${departmentToneClass('red')}`} title={s('design.restrictedHint')} data-flag="restricted">
          <Lock size={12} aria-hidden />
          {s('design.restricted')}
        </span>
      )}
    </span>
  )
}
// ---- end owr-s2-39b step 3

/**
 * owr-s2-34 (look round 5, C-O10a "design New messages"; prototype rec.js ordersGrid: `nm ? flag t-blue flagbtn msg "n new" : —`) — the
 * reader's own new messages on the order as ONE blue flag ("2 new"), a door to its conversation (on a page with a dock it docks it —
 * ⌘ / Ctrl keeps the order's thread in a new tab), else a quiet "—". The customers list's design face says it the same way.
 */
export function NewMessagesFlag({ unread, href, record, onOpen, s }: { unread: Unread | undefined; href: string; record: string; onOpen?: (() => void) | null; s: Translate }) {
  const count = unread && unread.readable !== false ? unread.newCount : 0
  if (count <= 0) return <span className="fw-sheet-quiet">—</span>
  const words = s('office.chip.new', { count })
  const hint = `${record} · ${s('office.chip.newHint', { count })}`
  const look = `fw-oc-flag fw-sheet-flagbtn ${departmentToneClass('blue')}`
  if (onOpen)
    return (
      <button type="button" className={look} title={hint} aria-label={hint} data-door="" onClick={(event) => dockClick(event, href, onOpen)} onAuxClick={(event) => event.button === 1 && window.open(href, '_blank', 'noopener')}>
        <MessageSquare size={12} aria-hidden />
        {words}
      </button>
    )
  return (
    <Link className={look} href={href} title={hint} aria-label={hint} data-door="">
      <MessageSquare size={12} aria-hidden />
      {words}
    </Link>
  )
}
// ---- end owr-s2-34

/** One part of the pieces line in words: the sheet's, the `orders` catalogue's (shipped) or the production parts' (sewing not counted). */
function piecesWords(part: Extract<PiecesPart, { kind: 'words' }>, t: Translate, s: Translate, production: Translate): string {
  const words = part.words
  return words.production ? production(words.key, words.params) : words.orders ? t(words.key, words.params) : s(words.key, words.params)
}

/**
 * F-CW-102: chip 3 — the ONE thing that stops the order or who it waits on, in the approved words (the orders', the sheet's and the
 * production parts' own): its head always whole; its tail and its mark give way in a dense cell (they stay in its tooltip).
 */
function StopChipPart({ chip, row, t, s, prefix, doorHref, dense, now, date }: { chip: StopChip; row: OrderRow; t: Translate; s: Translate; prefix?: string | undefined; doorHref?: ((requestId: string) => string) | null | undefined; dense: boolean; now: number; date: (day: string) => string }) {
  const w = useProductionWords()
  const age = (since: string | null): string | null => {
    const phrase = ageOf(since, now)
    return phrase ? w.say(phrase) : null
  }
  let head: string
  let tail: string | null = null
  let tone: 'warning' | 'danger' | 'neutral' = 'warning'
  let Icon: typeof Hourglass = Hourglass
  let href: string | null = null
  let tip: string | null = null
  if (chip.kind === 'credit') head = t('waits.credit')
  else if (chip.kind === 'review') head = t('waits.review')
  else if (chip.kind === 'deposit') {
    Icon = Banknote
    tone = chip.overdue ? 'danger' : 'warning'
    head = chip.overdue ? s('stop.depositOverdue') : chip.extra ? s('stop.depositExtra') : t('board.deposit.OPEN')
    tail = chip.due ? (chip.overdue ? date(chip.due) : t('list.depositDue', { date: date(chip.due) })) : null
  } else if (chip.kind === 'reaccept') head = s('stop.reaccept')
  else if (chip.kind === 'held') {
    Icon = CirclePause
    head = t('production.held')
    href = prefix !== undefined ? orderHref(prefix, row, 'production') : null
    tip = s('stop.heldTip', { number: row.number })
  } else if (chip.kind === 'request') {
    Icon = MessageSquare
    head = chip.count > 1 ? s('waiting.requests', { count: chip.count }) : s('waiting.request')
    href = prefix !== undefined ? answerHrefOf(prefix, row, { kind: 'request', count: chip.count, requestId: chip.requestId }, doorHref) : null
    tip = s('waiting.answerTip', { number: row.number })
  } else if (chip.kind === 'reply') {
    Icon = MessageSquare
    head = s('waiting.reply', { time: age(chip.since) ?? '—' }) // the Waiting on cell's own words, whole
  } else {
    tone = 'neutral'
    head = w.t(`parts.waiting.office.${chip.on}`)
    tail = age(chip.since)
  }
  // pg-w1: drawn by the shared mark chip (lib/order-cells: the same Tag, mark, tail and door); its eight kinds and words stay here.
  return <MarkChip chip={{ tone, mark: Icon, head, tail, href, tip, dense }} />
}

/**
 * F-CW-102 (10-design §3.5; lead settles S6, S7, S31): the Customer urgency cell — READ ONLY. The customer's own mark as its chip
 * says it: "Urgent 2" (its place in the customer's OWN urgent list: never a place in our plan), "Urgent – asked" (dashed: its
 * request waits on us), "Set to regular by us" (a lock when we locked it); Regular: nothing. Where no header names the column (the
 * phone card: `bare`) "Urgent (customer) 2"; Italian always "Urgente (cliente) 2" ("Urgente" alone is the planner's rush word).
 * Beside it OUR priority when it is not Normal — "Priority: Top" (never a bare "Top" under this header) — unless the Priority
 * column is on screen (`priorityShown`): then it says it. The customer never sees our priority.
 */
export function CustomerUrgencyCell({ row, s, d, bare = false, priorityShown = false, askedHref = null }: { row: OrderRow; s: Translate; d: Translate; bare?: boolean; priorityShown?: boolean; askedHref?: string | null }) {
  const chip = urgencyChipOf(row)
  // F-CW-302 (S7): "Urgent – asked" is a door to the request that waits on us — the review window in place where the page holds it
  // (the customer's Work tab), else the order's Changes tab. The cell stays read-only: our own acts sit in the row ⋯ and More ▾.
  const asked = (
    <Tag tone="warning" className="fw-sheet-stop is-dash" title={s('urgency.askedTip')}>
      {s('urgency.ASKED')}
    </Tag>
  )
  const level = priorityShown ? null : priorityChipOf(row)
  if (!chip && !level) return null
  return (
    <span className="fw-sheet-urg">
      {chip?.state === 'URGENT' && (
        <Tag tone="warning" title={s('urgency.rankTip')}>
          {chip.rank !== null ? s(bare ? 'urgency.bareRank' : 'urgency.rank', { rank: chip.rank }) : s(bare ? 'urgency.bare' : 'urgency.URGENT')}
        </Tag>
      )}
      {chip?.state === 'ASKED' &&
        (askedHref ? (
          <Link href={askedHref} className="fw-sheet-chip-door" data-door="" title={s('urgency.askedTip')}>
            {asked}
          </Link>
        ) : (
          asked
        ))}
      {chip?.state === 'SET_BACK' && (
        <span className="fw-sheet-setback" title={s(chip.locked ? 'urgency.lockedTip' : 'urgency.SET_BACK')}>
          {chip.locked && <Lock size={11} aria-hidden />}
          <span>{s('urgency.SET_BACK')}</span>
        </span>
      )}
      {level && (
        <Tag tone={level === 'URGENT' ? 'danger' : level === 'HIGH' ? 'warning' : 'neutral'} title={s('urgency.priorityTip')}>
          {s('urgency.priority', { level: d(`priority.level.${level}`) })}
        </Tag>
      )}
    </span>
  )
}

// pg-w1: NewMessagesBubble and MessagesHeader are the shared message cell's (lib/last-message-cell/view/NewMessagesBubble.tsx), re-exported above.

// cw fx5 (walk W-7): tailWhole — words that end with a time keep the time whole — is the shared cells' (lib/order-cells/tail-whole.ts).

/**
 * Waiting on: the most urgent of a request to answer (a real link to the review window — on the customer page its door, else the
 * order's Changes), a reply that waits on us ("Reply waits · 4 h"), who acts next as the keeper keeps it ("Waiting on supplier ·
 * 2 d"); "+1 more" when more than one. Nothing waits: "—".
 */
export function WaitingOnCell({ row, mark, prefix, doorHref, s, now }: { row: OrderRow; mark?: WaitingMark | null; prefix: string; doorHref?: ((requestId: string) => string) | null; s: Translate; now: number }) {
  const w = useProductionWords()
  const items = waitingItemsOf(row, mark)
  const first = items[0]
  if (!first) return <span className="fw-sheet-plain">—</span>
  const age = (since: string | null) => {
    const phrase = ageOf(since, now)
    return phrase ? w.say(phrase) : null
  }
  const more = items.length > 1 ? <span className="fw-sheet-sub">{s('waiting.more', { count: items.length - 1 })}</span> : null
  if (first.kind === 'request')
    return (
      <span className="fw-sheet-cell">
        <Link href={answerHrefOf(prefix, row, first, doorHref)} className="fw-sheet-door" data-door="" title={s('waiting.answerTip', { number: row.number })}>
          {first.count > 1 ? s('waiting.requests', { count: first.count }) : s('waiting.request')}
        </Link>
        {more}
      </span>
    )
  if (first.kind === 'reply')
    return (
      <span className="fw-sheet-cell">
        <span className="fw-sheet-wraps">{tailWhole(s('waiting.reply', { time: age(first.since) ?? '—' }), age(first.since))}</span>
        {more}
      </span>
    )
  // F-CW-303: what WE asked and still wait for — production (the order's open production issues), the customer (our open ask).
  if (first.kind === 'askedProduction' || first.kind === 'askedCustomer') {
    const time = age(first.since)
    const words = first.kind === 'askedProduction' ? (time ? s('waiting.askedProduction', { time }) : s('waiting.askedProductionNow')) : s('waiting.askedCustomer', { customer: row.partyName, time: time ?? '—' })
    return (
      <span className="fw-sheet-cell">
        <span className="fw-sheet-wraps">{tailWhole(words, time)}</span>
        {more}
      </span>
    )
  }
  const since = age(first.since)
  return (
    <span className="fw-sheet-cell">
      <span className="fw-sheet-wraps">{since ? tailWhole(s('waiting.keeper', { who: w.t(`parts.waiting.office.${first.on}`), time: since }), since) : w.t(`parts.waiting.office.${first.on}`)}</span>
      {more}
    </span>
  )
}

/** Supervisor: Me / Someone else / Not set — never a name on a list (worker privacy); held in words without the work orders' right. */
export function SupervisorCell({ row, s, marks }: { row: OrderRow; s: Translate; marks: Translate }) {
  const cell = supervisorCellOf(row)
  if (cell.kind === 'unread') return <span className="fw-sheet-plain">—</span>
  if (cell.kind === 'withheld')
    return (
      <span className="fw-sheet-held" tabIndex={0} title={s('held.workorders')}>
        —
      </span>
    )
  return <span className={cell.mark === 'ME' ? 'fw-sheet-me' : undefined}>{marks(`mark.${cell.mark}`)}</span>
}
// ── end F-SA-275 ──
