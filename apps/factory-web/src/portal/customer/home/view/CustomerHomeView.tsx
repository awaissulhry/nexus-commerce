'use client'

import { useMemo, type ReactNode } from 'react'
import Link from 'next/link'
import { AlertCircle, Banknote, Check, CheckCheck, ChevronRight, Clock, Eye, Factory, Layers, MessageSquare, Plus, Ruler, ShoppingBag, Tag, Truck, UserPlus, type LucideIcon } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { Button, Pill, Skeleton } from '@nexus/ui/primitives'
import { nounOf, type Ask } from '../../answers/model'
import type { Answers } from '../../answers/use-answers'
import { AnswerStrip } from '../../answers/view/AnswerStrip'
import { useAnswerWords } from '../../answers/words'
import { departmentByNo, departmentToneClass, fixedDepartments, unknownDepartment } from '../../../../lib/department/model'
import { useDepartmentWords } from '../../../../lib/department/words'
import { StateChip } from '../../../../lib/order-cells/view/StateChip' // owb-po-lm7: the ONE chip (it brings its own styles)
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import type { TaskRowState } from '../../../shell/view/TasksView'
import { StandStill } from '../../../../lib/stand-still/FirstRead'
import { FootWaits } from '../../../shell/FootWaits'
import { SlowLine } from '../../../shared/SlowLine'
import { taskWordsOf, type DepartmentStep, type HomeTile, type PictureRef, type TileId, type WaitingRow, type WorkCard } from '../model'
import { useHomeWords } from '../words'
import { ApproveDialog, type ApproveActions, type ApproveDialogModel } from './ApproveDialog'
import '../../../../lib/department/department.css'
import '../customer-home.css'

/**
 * The customer's Home: ONE column. First the card "Waiting for you" with its number: the things that need a yes as pictures under one line and
 * one button, then a row for each other thing, its button at the end; nothing waits: one line. Then three tiles (In work · Shipped · Delivered,
 * each opens Orders on its tab), then six orders in work with the way to all of them and to the drafts. Draws one view model and fetches
 * nothing; the order pictures come through the page's batch read (none in a design case: the placeholder).
 */

type Async = 'loading' | 'error' | 'ready'

export interface CustomerHomeViewModel {
  prefix: string
  /**
   * The first day (no order ever, nothing waits): what to do first, in place of four tiles that say 0. Each door only where it opens for
   * this person. Null or absent: an ordinary day.
   */
  /** `files` false: photos and files cannot be added here, so the first-day card does not ask for them. */
  start?: { readonly newOrderHref: string | null; readonly peopleHref: string | null; readonly files?: boolean } | null
  /** The three tiles; null: the person does not see orders. */
  tiles: { readonly state: Async; readonly items: readonly HomeTile[] } | null
  /** The orders in work (six at most) and how many there are; how many drafts; where Orders is (null: no such page for this person). */
  /** A phone's first line: the newest order, so the page never opens with duties only; null: none. */
  newest?: WorkCard | null
  work: { readonly state: Async; readonly items: readonly WorkCard[]; readonly all: number; readonly drafts: number; readonly ordersHref: string | null } | null
  /**
   * Waiting for you: what needs a yes (`looks`), the other rows, how many wait in all, and how many orders are in work (the one line when
   * nothing waits). `error`: a read failed (what was read stays).
   */
  waiting: { readonly state: Async; readonly looks: readonly Ask[]; /** What only a colleague who sees prices answers. */ readonly colleagues?: ReactNode; readonly items: readonly WaitingRow<TaskRowState>[]; readonly count: number; readonly inWork: number | null }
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
  /** A question of the factory: its window. */
  onAsk?: (ask: Ask) => void
  /** A request with no answer of its own: marked done here (Undo while the API offers it). */
  onDone?: (task: TaskRowState) => void
  onUndo?: (task: TaskRowState) => void
  approve?: ApproveActions
}

/** What stands under "Waiting for you" is shown this long after the page at the latest (customer-home.css names the same time). */
const WAITS_MS = 2500

const TILE_ICON: Readonly<Record<TileId, LucideIcon>> = { work: Factory, shipped: Truck, delivered: CheckCheck }

/** `packages`: what waits for the customer's word on its packages (rows of the card); `answers`: the window and the pictures of a yes. */
export function CustomerHomeView({ model, actions, packages, answers }: { model: CustomerHomeViewModel; actions?: CustomerHomeActions; packages?: ReactNode; answers?: Answers }) {
  return (
    <div className="fw-pch">
      {model.newest && !model.start ? <Newest card={model.newest} pictures={model.pictures ?? null} /> : null}
      {model.start ? <Start model={model.start} onChat={actions?.onChat} /> : <Waiting model={model.waiting} packages={packages} answers={answers} pictures={model.pictures ?? null} slow={model.slow ?? false} actions={actions} />}
      {model.waiting.state === 'loading' ? <FootWaits /> : null}
      {/* Nobody knows before how high the card above will be: what stands under it comes with it, and grey rows until then. */}
      {model.tiles || model.work ? (
        <StandStill reading={model.waiting.state === 'loading'} most={WAITS_MS}>
          {model.start || !model.tiles ? null : <Tiles model={model.tiles} />}
          {model.work ? <Work model={model.work} first={!!model.start} pictures={model.pictures ?? null} slow={model.slow ?? false} onRetry={actions?.onRetryOrders} /> : null}
        </StandStill>
      ) : null}
      {answers?.window}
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
        <span className="fw-pch-sub">{t(id === 'order' && model.files === false ? 'start.orderHintNoFiles' : `start.${id}Hint`)}</span>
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
      <span className="fw-pch-sub">
        <SlowLine slow={slow}>{t('state.slow')}</SlowLine>
      </span>
    </div>
  )
}

function Picture({ picture, number, size, pictures }: { picture: PictureRef; number: string; size: 'board' | 'phone'; pictures: ReadPictures | null }) {
  return <RecordPicture source={picture.source} recordId={picture.id} number={number} size={size} read={pictures} />
}

// ── a phone's first line ─────────────────────────────────────────────────────────────────────────────────────────────────
function Newest({ card, pictures }: { card: WorkCard; pictures: ReadPictures | null }) {
  const { t } = useHomeWords()
  const name = card.number ?? t('work.yourOrder')
  return (
    <Link className="fw-pch-newest" href={card.href} aria-label={t('work.newest', { name })}>
      <Picture picture={card.picture} number={name} size="phone" pictures={pictures} />
      <span className="fw-pch-newest-words">
        <b>{name}</b>
        <span className="fw-pch-sub">{card.subject ?? t('work.noSubject')}</span>
      </span>
      <CardChip card={card} />
      <ChevronRight size={16} aria-hidden />
    </Link>
  )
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
        {model.ordersHref && !first && model.state === 'ready' ? (
          <span className="fw-pch-end">
            {model.drafts > 0 ? <Link href={`${model.ordersHref}?chip=DRAFT`}>{t('work.drafts', { count: model.drafts })}</Link> : null}
            {model.all > 0 ? (
              <Link href={`${model.ordersHref}?chip=OPEN`}>
                {t('work.all', { count: model.all })}
                <ChevronRight size={14} aria-hidden />
              </Link>
            ) : null}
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
 * lib/department's chip in its tone) from the order's department bar — without one, the board's own word ("Cutting"), else the life word.
 */
// owb-po-lm7 (S2's StateChip `size="md"`, #2229): the life word is the ONE shared chip at the DS md size (the copy drawn here went); in
// production the department now (the shared DeptChip: StateChip carries no department).
function CardChip({ card }: { card: WorkCard }) {
  const say = useDepartmentWords()
  const list = useMemo(() => fixedDepartments(say), [say])
  const now = card.life === 'IN_PRODUCTION' ? (card.departments?.find((step) => step.state === 'NOW') ?? null) : null
  if (now) return <DeptChip dept={departmentByNo(list, now.no) ?? unknownDepartment(now.no, say('unknown', { no: now.no }))} />
  return <StateChip life={card.life} stage={card.stage} size="md" />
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
function Waiting({ model, packages, answers, pictures, slow, actions }: { model: CustomerHomeViewModel['waiting']; packages?: ReactNode; answers?: Answers | undefined; pictures: ReadPictures | null; slow: boolean; actions?: CustomerHomeActions | undefined }) {
  const { t } = useHomeWords()
  // What may come later stands under its own line, and the number does not count it.
  const waits = model.items.filter((row) => row.kind !== 'detail')
  const later = model.items.filter((row) => row.kind === 'detail')
  const list = (rows: readonly WaitingRow<TaskRowState>[], label: string) => (
    <ul className="fw-pch-wrows" aria-label={label}>
      {rows.map((row) => (
        <WaitingItem key={row.key} row={row} pictures={pictures} actions={actions} />
      ))}
    </ul>
  )
  const nothing = model.state === 'ready' && model.count === 0 && model.looks.length === 0 && model.items.length === 0 && !model.colleagues
  return (
    <Card padded className={nothing ? 'fw-pch-card' : 'fw-pch-card fw-pch-tone-yellow is-waiting'} role="region" aria-labelledby="fw-pch-waiting">
      <div className="fw-pch-cardhead" data-nothing={nothing || undefined}>
        <h2 id="fw-pch-waiting" className={nothing ? 'nds-vh' : 'fw-pch-title'}>
          {t('waiting.title')}
        </h2>
        {model.state === 'loading' || nothing || model.count === 0 ? null : (
          <Pill tone="warning">
            <span aria-hidden>{model.count}</span>
            <span className="nds-vh">{t('waiting.count', { count: model.count })}</span>
          </Pill>
        )}
      </div>
      {nothing ? (
        <p className="fw-pch-nothing">
          <Check size={16} aria-hidden />
          {[t('waiting.empty'), model.inWork ? t('waiting.inWork', { count: model.inWork }) : null].filter(Boolean).join(' ')}
        </p>
      ) : model.state === 'loading' ? (
        <Reading rows={2} height={72} slow={slow} />
      ) : (
        <>
          {model.looks.length > 0 && answers ? <Looks asks={model.looks} answers={answers} /> : null}
          {waits.length > 0 ? list(waits, t('waiting.title')) : null}
          {model.colleagues ?? null}
          {packages}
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

/** The things that need a yes: one line, one button for all of them, their pictures. */
function Looks({ asks, answers }: { readonly asks: readonly Ask[]; readonly answers: Answers }) {
  const { t } = useAnswerWords()
  return (
    <section className="fw-pch-looks">
      <div className="fw-pch-looks-head">
        <p>
          <strong>{t(`strip.${nounOf(asks.map((ask) => ask.kind))}`, { count: asks.length })}</strong> {t('strip.waits')}
        </p>
        <Button variant="primary" size="lg" aria-haspopup="dialog" onClick={() => answers.open(asks)}>
          <Eye size={16} aria-hidden />
          {asks.length === 1 ? t('strip.look') : t('strip.lookAll', { count: asks.length })}
        </Button>
      </div>
      <AnswerStrip asks={asks} files={answers.files} onOpen={(id) => answers.open(asks, id)} />
    </section>
  )
}

/** One row: the order's picture, what waits, whose it is, and the button that does it at the end (the whole row opens the same place). */
function Row({ href, picture, number, title, sub, act, pictures, done }: { readonly href: string; readonly picture: PictureRef | null; readonly number: string; readonly title: string; readonly sub: string | null; readonly act: ReactNode; readonly pictures: ReadPictures | null; readonly done?: boolean }) {
  return (
    <li className={done ? 'fw-pch-wrow is-done' : 'fw-pch-wrow'}>
      <Link className="fw-pch-wrow-main" href={href}>
        {picture ? <Picture picture={picture} number={number} size="phone" pictures={pictures} /> : <RecordPicture source="customerRequest" recordId={number} number={title} picture={null} size="phone" read={null} />}
        <span className="fw-pch-wrow-text">
          <span className="fw-pch-wrow-title">{title}</span>
          {sub ? <span className="fw-pch-wrow-sub">{sub}</span> : null}
        </span>
      </Link>
      {act ? <span className="fw-pch-wrow-acts">{act}</span> : null}
    </li>
  )
}

/** The button that leads there; `short` is its word on a phone, beside the row's own words. */
const GoButton = ({ href, icon: Icon, short, children }: { readonly href: string; readonly icon?: LucideIcon; readonly short?: string; readonly children: ReactNode }) => (
  <Button asChild>
    <Link href={href}>
      {Icon ? <Icon size={14} aria-hidden /> : null}
      {short ? (
        <>
          <span className="fw-pch-long">{children}</span>
          <span className="fw-pch-short">{short}</span>
        </>
      ) : (
        children
      )}
    </Link>
  </Button>
)

function WaitingItem({ row, pictures, actions }: { row: WaitingRow<TaskRowState>; pictures: ReadPictures | null; actions?: CustomerHomeActions | undefined }) {
  const { t, day, locale } = useHomeWords()
  const answer = useAnswerWords()
  const your = t('work.yourOrder')
  const named = (parts: readonly (string | null)[]): string => parts.filter(Boolean).join(' · ')
  switch (row.kind) {
    case 'order':
      // The order's other things that wait: its window opens on them.
      return <Row href={row.href} picture={row.picture} number={row.number ?? your} title={t(row.more ? 'waiting.more' : 'waiting.count', { count: row.count })} sub={named([row.number ?? your, row.subject])} pictures={pictures} act={<GoButton href={row.href}>{t('act.open')}</GoButton>} />
    case 'detail': {
      const key = `waiting.${row.open}`
      const title = row.what ? t(key, { what: row.what }) : t(`${key}Many`, { count: row.lines })
      return <Row href={row.href} picture={row.picture} number={row.number ?? your} title={title} sub={named([row.number ?? your, t('waiting.later')])} pictures={pictures} act={<GoButton href={row.href} icon={row.open === 'leather' ? Layers : Ruler} short={t(`act.${row.open}Short`)}>{t(`act.${row.open}`)}</GoButton>} />
    }
    case 'label':
      return <Row href={row.href} picture={row.picture} number={row.number ?? your} title={t('waiting.label')} sub={named([row.number ?? your, t('waiting.labelWhere')])} pictures={pictures} act={<GoButton href={row.href} icon={Truck} short={t('act.labelShort')}>{t('act.label')}</GoButton>} />
    case 'prices':
      return <Row href={row.href} picture={null} number={`prices-${row.year}`} title={t('waiting.prices', { count: row.count, year: row.year })} sub={t('waiting.pricesWhat')} pictures={pictures} act={<GoButton href={row.href} icon={Tag} short={t('act.pricesShort')}>{t('act.prices')}</GoButton>} />
    case 'deposit':
      return <Row href={row.href} picture={row.picture} number={row.number ?? your} title={t('waiting.deposit')} sub={named([row.number ?? your, row.late ? t('waiting.overdue', { date: day(row.dueDate) }) : t('waiting.due', { date: day(row.dueDate) })])} pictures={pictures} act={<GoButton href={row.href} icon={Banknote} short={t('act.payShort')}>{t('act.pay')}</GoButton>} />
    case 'question': {
      const { ask } = row
      return (
        <li className="fw-pch-wrow">
          <button type="button" className="fw-pch-wrow-main" aria-haspopup="dialog" onClick={() => actions?.onAsk?.(ask)}>
            {row.picture ? <Picture picture={row.picture} number={answer.aboutOf(ask)} size="phone" pictures={pictures} /> : <RecordPicture source="customerRequest" recordId={ask.id} number={answer.nameOf(ask)} picture={null} size="phone" read={null} />}
            <span className="fw-pch-wrow-text">
              <span className="fw-pch-wrow-title">{answer.t(`row.${ask.kind}`)}</span>
              <span className="fw-pch-wrow-sub">{named([answer.aboutOf(ask), ask.name])}</span>
            </span>
          </button>
          <span className="fw-pch-wrow-acts">
            <Button aria-haspopup="dialog" onClick={() => actions?.onAsk?.(ask)}>
              <Eye size={14} aria-hidden />
              {answer.t('row.look')}
            </Button>
          </span>
        </li>
      )
    }
    case 'task': {
      const { task } = row
      const due = task.due && task.due.state !== 'none' ? (task.due.state === 'overdue' ? t('waiting.overdue', { date: task.due.text ?? day(task.due.at) }) : task.due.state === 'today' ? t('waiting.today') : t('waiting.due', { date: task.due.text ?? day(task.due.at) })) : null
      const said = taskWordsOf(task, locale)
      // A task of an order says the order first, by the customer's own number.
      const order = said.name ?? (said.order ? (said.order.no !== null ? t('waiting.order', { n: said.order.no }) : your) : null)
      const act = task.done ? (
        <>
          <span className="fw-pch-wrow-done" role="status">
            <Check size={14} aria-hidden /> <span className="fw-pch-long">{t('waiting.done')}</span>
            <span className="fw-pch-short">{t('waiting.doneShort')}</span>
          </span>
          {task.done.canUndo ? (
            <Button size="sm" variant="quiet" heldReason={task.busy ? t('waiting.undoing') : null} onClick={() => actions?.onUndo?.(task)}>
              {t('waiting.undo')}
            </Button>
          ) : null}
        </>
      ) : task.act === 'inline' ? (
        <>
          {/* What goes back and where to stands on the return's page: that press comes first. On a phone the row itself is that press. */}
          {task.kind === 'SEND_GOODS_BACK' ? (
            <span className="fw-pch-long">
              <GoButton href={task.href}>{t('waiting.goodsWhere')}</GoButton>
            </span>
          ) : null}
          <Button heldReason={task.held ?? (task.busy ? t('held.busy') : null)} onClick={() => actions?.onDone?.(task)}>
            {task.verb}
          </Button>
        </>
      ) : (
        <GoButton href={task.href}>{task.verb}</GoButton>
      )
      return <Row href={task.href} picture={row.picture} number={order ?? task.id} title={said.title} sub={named([order, said.record, due]) || null} pictures={pictures} done={!!task.done} act={act} />
    }
  }
}
