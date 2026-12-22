'use client'

import { useMemo, type MouseEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { AlertCircle, Check, CheckCheck, ChevronRight, Clock, Factory, Hourglass, MessageSquare, Plus, ShoppingBag, Truck, UserPlus, type LucideIcon } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { Button, Pill, Skeleton } from '@nexus/ui/primitives'
import { departmentByNo, departmentToneClass, fixedDepartments, unknownDepartment } from '../../../../lib/department/model'
import { useDepartmentWords } from '../../../../lib/department/words'
import { StateChip } from '../../../../lib/order-cells/view/StateChip' // owb-po-lm7: the ONE chip (it brings its own styles)
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import type { TaskRowState } from '../../../shell/view/TasksView'
import { taskWordsOf, type DepartmentStep, type HomeTile, type PictureRef, type TileId, type WaitingRow, type WorkCard } from '../model'
import { useHomeWords } from '../words'
import { ApproveDialog, type ApproveActions, type ApproveDialogModel } from './ApproveDialog'
import '../../../../lib/department/department.css'
import '../customer-home.css'

/**
 * The customer's Home (owb-po-lm1 — the look of the prototype's `portalHome()`, design portal.customer.home): ONE column of three
 * blocks — four tiles (In work · Shipped · Waiting for you · Delivered: a coloured icon tile, the number, the word, a coloured left
 * edge; each opens Orders on its chip), the card "Your orders in work" with New order at the right of its head (one card per order:
 * its picture, "Your order 14", the subject, the status chip and Late), and the card "Waiting for you" with its count (one yellow-edged
 * row per thing the customer can do: a line's leather or sizes, the shipping label, and every request of the frame's task list — an
 * approval opens the Approve pop-up, a request with no answer of its own is marked done in place with Undo). Draws one view model
 * and fetches nothing; the order pictures come through the page's batch read (none in a design case: the placeholder).
 */

type Async = 'loading' | 'error' | 'ready'

export interface CustomerHomeViewModel {
  prefix: string
  /**
   * The first day (no order ever, nothing waits): what to do first, in place of four tiles that say 0. Each door only where it opens for
   * this person. Null or absent: an ordinary day.
   */
  start?: { readonly newOrderHref: string | null; readonly peopleHref: string | null } | null
  /** The four tiles; null: the person does not see orders. */
  tiles: { readonly state: Async; readonly items: readonly HomeTile[] } | null
  /** Your orders in work; null: the person does not see orders. `newOrderHref` null: no New order (no right, a preview). */
  work: { readonly state: Async; readonly items: readonly WorkCard[]; readonly newOrderHref: string | null } | null
  /**
   * Waiting for you: the rows (what the orders need, then the task list) and how many wait. `error`: a read failed (rows kept).
   * owr-s2-3 (P5; prototype portal.js:40): no "All waiting" door in the card's head (the Waiting for you page stays in the menu).
   */
  waiting: { readonly state: Async; readonly items: readonly WaitingRow<TaskRowState>[]; readonly count: number }
  /** The page's batch picture read; none: the placeholder. */
  pictures?: ReadPictures | null
  /** A read takes longer than a second: "Still loading…". */
  slow?: boolean
  approve: ApproveDialogModel | null
}

export interface CustomerHomeActions {
  onRetryOrders?: () => void
  /** Opens the conversation with the factory. */
  onChat?: () => void
  onRetryWaiting?: () => void
  /** An approval row (Approve / Review): the Approve pop-up at its request. */
  onApprove?: (requestId: string) => void
  /** A request with no answer of its own: marked done here (Undo while the API offers it). */
  onDone?: (task: TaskRowState) => void
  onUndo?: (task: TaskRowState) => void
  approve?: ApproveActions
}

const TILE_ICON: Readonly<Record<TileId, LucideIcon>> = { work: Factory, shipped: Truck, waiting: Hourglass, delivered: CheckCheck }

/** `packages`: what waits for the customer's word on its packages (portal/customer/packages); absent or empty: nothing is drawn. */
export function CustomerHomeView({ model, actions, packages }: { model: CustomerHomeViewModel; actions?: CustomerHomeActions; packages?: ReactNode }) {
  return (
    <div className="fw-pch">
      {model.start ? <Start model={model.start} onChat={actions?.onChat} /> : model.tiles ? <Tiles model={model.tiles} /> : null}
      {packages}
      {model.work ? <Work model={model.work} first={!!model.start} pictures={model.pictures ?? null} slow={model.slow ?? false} onRetry={actions?.onRetryOrders} /> : null}
      {model.start ? null : <Waiting model={model.waiting} pictures={model.pictures ?? null} slow={model.slow ?? false} actions={actions} />}
      {model.approve ? <ApproveDialog model={model.approve} actions={actions?.approve} /> : null}
    </div>
  )
}

// ── the first day ──────────────────────────────────────────────────────────────────────────────────────────────────────────
function Start({ model, onChat }: { model: NonNullable<CustomerHomeViewModel['start']>; onChat?: (() => void) | undefined }) {
  const { t } = useHomeWords()
  const row = (id: 'order' | 'chat' | 'people', Icon: LucideIcon) => (
    <>
      <span className={`fw-pch-start-icon is-${id}`} aria-hidden>
        <Icon size={20} />
      </span>
      <span className="fw-pch-start-words">
        <b>{t(`start.${id}`)}</b>
        <span className="fw-pch-sub">{t(`start.${id}Hint`)}</span>
      </span>
      <ChevronRight size={16} aria-hidden />
    </>
  )
  return (
    <Card padded className="fw-pch-card" role="region" aria-labelledby="fw-pch-start">
      <h2 id="fw-pch-start" className="fw-pch-title">
        {t('start.title')}
      </h2>
      <ul className="fw-pch-starts">
        {model.newOrderHref ? (
          <li>
            <Link className="fw-pch-start" href={model.newOrderHref}>
              {row('order', Plus)}
            </Link>
          </li>
        ) : null}
        <li>
          <button type="button" className="fw-pch-start" onClick={() => onChat?.()}>
            {row('chat', MessageSquare)}
          </button>
        </li>
        {model.peopleHref ? (
          <li>
            <Link className="fw-pch-start" href={model.peopleHref}>
              {row('people', UserPlus)}
            </Link>
          </li>
        ) : null}
      </ul>
    </Card>
  )
}

// ── the tiles ──────────────────────────────────────────────────────────────────────────────────────────────────────────
function Tiles({ model }: { model: NonNullable<CustomerHomeViewModel['tiles']> }) {
  const { t } = useHomeWords()
  return (
    <section className="fw-pch-kpis" aria-label={t('tiles.label')}>
      {model.items.map((tile) => {
        const Icon = TILE_ICON[tile.id]
        const value = model.state === 'loading' ? <Skeleton width={28} height={24} /> : model.state === 'ready' && tile.value !== null ? String(tile.value) : '—'
        const body = (
          <>
            <span className="fw-pch-kic" aria-hidden>
              <Icon size={18} />
            </span>
            <span className="fw-pch-kbody">
              <span className="fw-pch-kn">{value}</span>
              <span className="fw-pch-kl">{t(tile.label)}</span>
            </span>
          </>
        )
        const className = `fw-pch-kpi fw-pch-tone-${tile.tone}`
        return tile.href ? (
          <Link key={tile.id} className={className} href={tile.href} data-tile={tile.id}>
            {body}
          </Link>
        ) : (
          <div key={tile.id} className={className} data-tile={tile.id}>
            {body}
          </div>
        )
      })}
    </section>
  )
}

// ── shared bits ────────────────────────────────────────────────────────────────────────────────────────────────────────
function Empty({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="fw-pch-empty">
      <span className="fw-pch-empty-icon" aria-hidden>
        <Icon size={22} />
      </span>
      <span>{children}</span>
    </div>
  )
}

function Failed({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const { t } = useHomeWords()
  return (
    <div className="fw-pstate" role="alert">
      <AlertCircle size={18} aria-hidden />
      <span>{text}</span>
      {onRetry ? <Button onClick={onRetry}>{t('state.retry')}</Button> : null}
    </div>
  )
}

function Reading({ rows, height, slow }: { rows: number; height: number; slow: boolean }) {
  const { t } = useHomeWords()
  return (
    <div className="fw-pch-reading" role="status" aria-label={slow ? t('state.slow') : t('state.loading')}>
      {Array.from({ length: rows }, (_, row) => (
        <Skeleton key={row} height={height} />
      ))}
      {slow ? <span className="fw-pch-sub">{t('state.slow')}</span> : null}
    </div>
  )
}

function Picture({ picture, number, size, pictures }: { picture: PictureRef; number: string; size: 'board' | 'phone'; pictures: ReadPictures | null }) {
  return <RecordPicture source={picture.source} recordId={picture.id} number={number} size={size} read={pictures} />
}

// ── Your orders in work ────────────────────────────────────────────────────────────────────────────────────────────────
function Work({ model, first, pictures, slow, onRetry }: { model: NonNullable<CustomerHomeViewModel['work']>; first: boolean; pictures: ReadPictures | null; slow: boolean; onRetry?: () => void }) {
  const { t } = useHomeWords()
  return (
    <Card padded className="fw-pch-card" role="region" aria-labelledby="fw-pch-work">
      <div className="fw-pch-cardhead">
        <h2 id="fw-pch-work" className="fw-pch-title">
          {t(first ? 'work.titleFirst' : 'work.title')}
        </h2>
        {model.newOrderHref && !first ? (
          <span className="fw-pch-end">
            <Button variant="primary" size="lg" asChild>
              <Link href={model.newOrderHref}>
                <Plus size={16} aria-hidden />
                {t('work.newOrder')}
              </Link>
            </Button>
          </span>
        ) : null}
      </div>
      {model.state === 'loading' ? (
        <Reading rows={3} height={110} slow={slow} />
      ) : model.state === 'error' ? (
        <Failed text={t('work.failed')} onRetry={onRetry} />
      ) : model.items.length === 0 ? (
        <Empty icon={ShoppingBag}>{t(first ? 'work.emptyFirst' : 'work.empty')}</Empty>
      ) : (
        <ul className="fw-pch-ocards" aria-label={t('work.title')}>
          {model.items.map((card) => {
            // owr-s2-31 (look S2-23b): the Sheet's and the List's name — "Your order 12", a draft "Draft", else "Your order".
            const name = card.number ?? t(card.draft ? 'work.draft' : 'work.yourOrder')
            return (
              <li key={card.key}>
                <Link className="fw-pch-ocard" href={card.href}>
                  <Picture picture={card.picture} number={name} size="board" pictures={pictures} />
                  <span className="fw-pch-ocard-body">
                    <span className="fw-pch-ocard-head">
                      <span className="fw-pch-ocard-no">{name}</span>
                      <span className="fw-pch-ocard-sub">{card.subject ?? t('work.noSubject')}</span>
                    </span>
                    <span className="fw-pch-ocard-chips">
                      <CardChip card={card} />
                      {card.late ? (
                        <Pill tone="danger" icon={<Clock size={11} aria-hidden />}>
                          {t('work.late')}
                        </Pill>
                      ) : null}
                    </span>
                    {card.departments ? <DeptSegments steps={card.departments} /> : null}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

/**
 * owb-po-lm1c — a card's status chip as the prototype draws it (ui.js `lifeChip`): the life word alone, at the DS's md size (the
 * shared life model: tone, mark, outlined before the work); in production the department the work is at now ("3 Patch & print",
 * lib/department's chip in its tone) from the order's department bar — without one, the life word "In production".
 */
// owb-po-lm7 (S2's StateChip `size="md"`, #2229): the life word is the ONE shared chip at the DS md size (the copy drawn here went); in
// production the department now (the shared DeptChip: StateChip carries no department).
function CardChip({ card }: { card: WorkCard }) {
  const say = useDepartmentWords()
  const list = useMemo(() => fixedDepartments(say), [say])
  const now = card.life === 'IN_PRODUCTION' ? (card.departments?.find((step) => step.state === 'NOW') ?? null) : null
  if (now) return <DeptChip dept={departmentByNo(list, now.no) ?? unknownDepartment(now.no, say('unknown', { no: now.no }))} />
  return <StateChip life={card.life} size="md" />
}

/**
 * owb-po-lm1b — an order's department bar as the prototype draws it (ui.js `deptBar`): one thin segment per department of its route,
 * in the department's own tone (lib/department: the names and tones by number), full where the work is done, with a ring where it
 * is now, quiet where it is to come. An image with words (its name says every department and where the work stands), never a control.
 */
function DeptSegments({ steps }: { steps: readonly DepartmentStep[] }) {
  const say = useDepartmentWords()
  const list = useMemo(() => fixedDepartments(say), [say])
  const stateWord = { DONE: say('bar.done'), NOW: say('bar.now'), TO_COME: say('bar.next') } as const
  const named = steps.map((step) => ({ step, dept: departmentByNo(list, step.no) ?? unknownDepartment(step.no, say('unknown', { no: step.no })) }))
  const label = `${say('bar.label', { count: steps.length })}: ${named.map(({ step, dept }) => `${dept.shortName} ${stateWord[step.state]}`).join(' · ')}`
  return (
    <span className="fw-pch-deptbar" role="img" aria-label={label}>
      {named.map(({ step, dept }, index) => (
        <i key={`${index}:${step.no}`} className={departmentToneClass(dept.tone)} data-state={step.state} title={`${dept.shortName} · ${stateWord[step.state]}`} />
      ))}
    </span>
  )
}

// ── Waiting for you ────────────────────────────────────────────────────────────────────────────────────────────────────
function Waiting({ model, pictures, slow, actions }: { model: CustomerHomeViewModel['waiting']; pictures: ReadPictures | null; slow: boolean; actions?: CustomerHomeActions }) {
  const { t } = useHomeWords()
  // N14 (owner round 2026-12-17, Session 3): the pill counts the rows that wait; the details that may come later stand under their own line.
  const waits = model.items.filter((row) => row.kind !== 'detail')
  const later = model.items.filter((row) => row.kind === 'detail')
  const list = (rows: readonly WaitingRow<TaskRowState>[], label: string) => (
    <ul className="fw-pch-wrows" aria-label={label}>
      {rows.map((row) => (
        <WaitingItem key={row.key} row={row} pictures={pictures} actions={actions} />
      ))}
    </ul>
  )
  return (
    <Card padded className="fw-pch-card" role="region" aria-labelledby="fw-pch-waiting">
      <div className="fw-pch-cardhead">
        <h2 id="fw-pch-waiting" className="fw-pch-title">
          {t('waiting.title')}
        </h2>
        {model.state === 'loading' ? null : (
          <Pill tone="warning">
            <span aria-hidden>{model.count}</span>
            <span className="nds-vh">{t('waiting.count', { count: model.count })}</span>
          </Pill>
        )}
      </div>
      {model.state === 'loading' ? (
        <Reading rows={2} height={72} slow={slow} />
      ) : (
        <>
          {waits.length > 0 ? list(waits, t('waiting.title')) : model.state === 'ready' ? <Empty icon={Check}>{t('waiting.empty')}</Empty> : null}
          {later.length > 0 ? (
            <>
              <h3 className="fw-pch-later">{t('waiting.laterTitle')}</h3>
              {list(later, t('waiting.laterTitle'))}
            </>
          ) : null}
          {model.state === 'error' ? <Failed text={t('waiting.failed')} onRetry={actions?.onRetryWaiting} /> : null}
        </>
      )}
    </Card>
  )
}

/** A plain press opens the Approve pop-up; ⌘-, Ctrl-, Shift- or a middle click keeps the link (the request's page in a new tab). */
const plainPress = (event: MouseEvent<HTMLAnchorElement>): boolean => !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)

function WaitingItem({ row, pictures, actions }: { row: WaitingRow<TaskRowState>; pictures: ReadPictures | null; actions?: CustomerHomeActions }) {
  const { t, day, locale } = useHomeWords()
  if (row.kind === 'order') {
    // N14: the order's other things that wait — its window opens on them.
    return (
      <li className="fw-pch-wrow">
        <Link className="fw-pch-wrow-main" href={row.href}>
          <Picture picture={row.picture} number={row.number ?? t('work.yourOrder')} size="phone" pictures={pictures} />
          <span className="fw-pch-wrow-text">
            <span className="fw-pch-wrow-title">{t(row.more ? 'waiting.more' : 'waiting.count', { count: row.count })}</span>
            <span className="fw-pch-wrow-sub">{[row.number ?? t('work.yourOrder'), row.subject].filter(Boolean).join(' · ')}</span>
          </span>
        </Link>
      </li>
    )
  }
  if (row.kind !== 'task') {
    const name = row.number ?? t('work.yourOrder')
    const what = row.kind === 'detail' ? t(row.open === 'leather' ? 'waiting.leather' : 'waiting.sizes', { what: row.what ? `${row.what} ${row.seq}` : t('waiting.line', { n: row.seq }) }) : t('waiting.label')
    const why = row.kind === 'detail' ? t('waiting.later') : t('waiting.labelWhere')
    return (
      <li className="fw-pch-wrow">
        <Link className="fw-pch-wrow-main" href={row.href}>
          <Picture picture={row.picture} number={name} size="phone" pictures={pictures} />
          <span className="fw-pch-wrow-text">
            <span className="fw-pch-wrow-title">{what}</span>
            <span className="fw-pch-wrow-sub">{`${name} · ${why}`}</span>
          </span>
        </Link>
      </li>
    )
  }
  const task = row.task
  const due = task.due && task.due.state !== 'none' ? (task.due.state === 'overdue' ? t('waiting.overdue', { date: task.due.text ?? day(task.due.at) }) : task.due.state === 'today' ? t('waiting.today') : t('waiting.due', { date: task.due.text ?? day(task.due.at) })) : null
  const named = taskWordsOf(task, locale) // owr-s2-36 step 6: the server's own words (yours, detail), else the task's own words
  // owb-po-lm1d: a task of an order says the order first, as the prototype's rows ("Your order 14 · …"); owr-s2-36: the server's name of
  // the customer's own number when the read gives one ("Your order 11", "Il vostro ordine 11").
  const order = named.name ?? (named.order ? (named.order.no !== null ? t('waiting.order', { n: named.order.no }) : t('work.yourOrder')) : null)
  const sub = [order, named.record, due].filter(Boolean).join(' · ')
  const approval = row.approval && !task.done ? row.approval : null
  return (
    <li className={task.done ? 'fw-pch-wrow is-done' : 'fw-pch-wrow'}>
      <Link
        className="fw-pch-wrow-main"
        href={task.href}
        aria-haspopup={approval ? 'dialog' : undefined}
        onClick={
          approval
            ? (event) => {
                if (!plainPress(event) || !actions?.onApprove) return
                event.preventDefault()
                actions.onApprove(approval)
              }
            : undefined
        }
      >
        {/* owb-po-lm1d: a picture at the row's left as the prototype's rows (`orderPic(w.o, 48)`): the order's when the task names one,
            else the shared part's empty picture (the garment mark; `picture={null}` reads nothing) — never an icon tile. */}
        {row.picture ? (
          <Picture picture={row.picture} number={named.name ?? (named.order?.no != null ? t('waiting.order', { n: named.order.no }) : named.title)} size="phone" pictures={pictures} />
        ) : (
          <RecordPicture source="customerRequest" recordId={task.id} number={named.title} picture={null} size="phone" read={null} />
        )}
        <span className="fw-pch-wrow-text">
          <span className="fw-pch-wrow-title">{named.title}</span>
          {sub ? <span className="fw-pch-wrow-sub">{sub}</span> : null}
        </span>
      </Link>
      {task.done ? (
        <span className="fw-pch-wrow-acts">
          <span className="fw-pch-wrow-done" role="status">
            <Check size={14} aria-hidden /> {t('waiting.done')}
          </span>
          {task.done.canUndo ? (
            <Button size="sm" variant="quiet" heldReason={task.busy ? t('waiting.undoing') : null} onClick={() => actions?.onUndo?.(task)}>
              {t('waiting.undo')}
            </Button>
          ) : null}
        </span>
      ) : task.act === 'inline' ? (
        <span className="fw-pch-wrow-acts">
          <Button size="sm" heldReason={task.held ?? (task.busy ? t('held.busy') : null)} onClick={() => actions?.onDone?.(task)}>
            {task.verb}
          </Button>
        </span>
      ) : null}
    </li>
  )
}
