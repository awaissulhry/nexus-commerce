'use client'

import type { ReactNode } from 'react'
import { ArrowLeftRight, Banknote, Calendar, Check, Clock, Eye, FileText, History, Hourglass, ImageIcon, KanbanSquare, List, MapPin, MessageSquare, MessageSquareWarning, PauseCircle, ChevronRight, Link2, Tag, Undo2, User } from 'lucide-react'
import { Banner, DetailPopover } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { CardState } from '../../../../../lib/record-overview/Overview'
import { PiecesGrid } from '../../../../../lib/production/view/PiecesGrid'
import { FreshnessLine } from '../../../../../lib/production/view/FreshnessLine'
import type { ChangeRequest } from '../../api'
import { oneNumberOf, waitFaceOf } from '../../../../../lib/order-waits/model' // N14; next round B1: oneNumberOf
import { AskDoorButton } from '../../../../../lib/order-waits/view/AskDoorButton'
import { WaitDoorButton } from '../../../../../lib/order-waits/view/WaitDoorButton'
import { asksCountOf, type AsksWaits, type CountedAsk } from '../../asks-count'
import type { OverviewRow, ProgressModel, RequestRowModel, RequestsModel, WhereModel, WhereStrip } from '../../overview/model'
import { useOrderWords } from '../../words'
import type { OrderRecordActions } from '../OrderRecordView'
import { Row, RowGroup, Section } from '../sections'
import './look.css'

/**
 * owb-po-lm3 (LOOK MATCH; design `rec.js orderBody('portal')`: reqs · dates · pay · photos · facts · linked, `waitingGroups()`,
 * `stepsLine()`) — the Overview's flowing sections on the section kit: Asks & changes (WAITING ON YOU rows framed with "your turn"
 * and ONE plain button · WAITING ON THE FACTORY · Answered) with All changes, Next dates ("Promised for …", Wanted for / Promised,
 * the gates as chips), What you pay (ONE sentence + Money), Order facts, Progress by line (production), and "Need help with the
 * graphics?". Built from the page's reads; a section with nothing to say is one quiet line or not drawn.
 */

/** Facts as small caps labels over their values, in as many columns as fit (the design's `kv`). */
export function KeyValues({ rows, two = false }: { rows: readonly (readonly [string, ReactNode] | null | false)[]; /** owr-s2-31: two columns at every width (the Lines tab's Totals: 2 × 2). */ two?: boolean }): ReactNode {
  return (
    <dl className={two ? 'fw-pkv is-two' : 'fw-pkv'}>
      {rows
        .filter((row): row is readonly [string, ReactNode] => !!row)
        .map(([label, value]) => (
          <div key={label} className="fw-pkv-row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  )
}

/**
 * A row of WAITING ON YOU / WAITING ON THE FACTORY that is not a request: what holds the order, what waits on the customer.
 * owr-s2-28 (look round 3, P/rec.js waitingOf + waitingGroups): ONE row per thing, in the design's words, each with its ONE plain door —
 * a `link` door goes to a tab of the order ("Open Files", "Open Money") or to the design ("Look at the design").
 */
export interface WaitRow {
  readonly id: string
  readonly mark: 'waiting' | 'deposit' | 'hold' | 'problem' | 'approval' | 'reconfirm' | 'file' | 'sent'
  readonly text: string
  readonly lines?: readonly string[]
  readonly door: WhereStrip['door'] | { readonly kind: 'link'; readonly words: string; readonly href: string } | { readonly kind: 'design' } // owr-s1-p1: the design window
}

// owr-s2-28: the design's icons per thing (P/rec.js waitingOf: image · swap · file · bank · check · hourglass). owr-s2-36 (look round 6
// M-7): the design's `bank` sprite is the banknote (a note with its round middle), never the bank building.
const MARK: Readonly<Record<WaitRow['mark'], ReactNode>> = {
  waiting: <Hourglass size={16} aria-hidden />,
  deposit: <Banknote size={16} aria-hidden />,
  hold: <PauseCircle size={16} aria-hidden />,
  problem: <MessageSquareWarning size={16} aria-hidden />,
  approval: <ImageIcon size={16} aria-hidden />,
  reconfirm: <ArrowLeftRight size={16} aria-hidden />,
  file: <FileText size={16} aria-hidden />,
  sent: <Check size={16} aria-hidden />,
}

/** N14: the icon of a wait drawn from the header's own list (the card has no row of its own for it). */
const FACE_MARK: Readonly<Record<string, WaitRow['mark']>> = { image: 'approval', swap: 'reconfirm', file: 'file', truck: 'file', money: 'deposit', alert: 'problem', check: 'reconfirm' }

function WaitDoor({ door, actions }: { door: WaitRow['door']; actions?: OrderRecordActions }): ReactNode {
  const { t } = useOrderWords()
  if (!door) return null
  if (door.kind === 'link')
    return (
      <Button asChild size="sm" variant="secondary">
        <a href={door.href}>{door.words}</a>
      </Button>
    )
  if (door.kind === 'reconfirm')
    return (
      <AskDoorButton what="accept" heldReason={door.held} onClick={() => actions?.onReconfirm?.()}>
        {t('reconfirm.review')}
      </AskDoorButton>
    )
  if (door.kind === 'waiting')
    return (
      <Button asChild size="sm" variant="secondary">
        <a href={door.href}>{t('production.waitingLink')}</a>
      </Button>
    )
  if (door.kind === 'pay')
    return (
      <Button size="sm" variant="secondary" heldReason={door.held} onClick={() => actions?.onPay?.(door.depositId)}>
        {t('band.pay')}
      </Button>
    )
  if (door.kind === 'ask')
    return (
      <Button size="sm" variant="secondary" onClick={() => actions?.onAsk?.()}>
        {t('production.ask')}
      </Button>
    )
  // owr-s1-p1 (FINISH PORTAL H4; P/rec.js:519 `['modal', 'design|…', 'Look at the design']`)
  if (door.kind === 'design')
    return actions?.onDesign ? (
      <AskDoorButton what="design" onClick={() => actions.onDesign?.()}>
        {t('look.notice.lookDesign')}
      </AskDoorButton>
    ) : null
  return null
}

/** One request row: what it asks, its state chip, your note and our answer; ONE Withdraw while it waits on the factory. */
function RequestRow({ row, request, mine, actions }: { row: RequestRowModel; request: ChangeRequest | null; mine: boolean; actions?: OrderRecordActions }): ReactNode {
  const { t } = useOrderWords()
  const door =
    row.withdraw && request ? (
      <Button size="sm" variant="secondary" heldReason={row.withdraw.held} onClick={() => actions?.onWithdraw?.(request)}>
        {t('requests.withdraw')}
      </Button>
    ) : row.door ? (
      <Button asChild size="sm" variant="secondary">
        <a href={row.door.href}>{row.door.words}</a>
      </Button>
    ) : null
  return (
    <Row
      icon={<ArrowLeftRight size={16} aria-hidden />}
      mine={mine}
      end={
        mine || door ? (
          <>
            {mine ? <Pill tone="info" className="fw-pord-flag-blue">{t('look.asks.yourTurn')}</Pill> : null}
            {door}
          </>
        ) : undefined
      }
    >
      <span id={`change-request:${row.id}`}>
        {row.what} <Pill tone={row.chip.tone}>{row.chip.words}</Pill>
      </span>
      {row.yourNote ? <small>{row.yourNote}</small> : null}
      {row.answer ? <small>{row.answer}</small> : null}
    </Row>
  )
}

/**
 * owr-s2-6 (walk 7 + 119; P/rec.js changesWindow › "Waiting"): `inWindow` — the same rows as the "Asks & changes" window's first section:
 * "Waiting" (an hourglass), its answer "N things wait for you." / "Nothing waits for you. The factory works on the rest." / "Nothing
 * waits.", the two groups only (no Answered, no All changes: the window IS all changes).
 * N14 (Session 3): with `waits` the two groups are the header's own list, so the header, this card and its window say ONE number; what
 * the header does not count is under "Also open", with its door, without a number and without "your turn" (../asks-count.ts).
 */
export function AsksLook({ requests, items, you, factory, waits = null, actions, inWindow = false }: { requests: RequestsModel | null; items: readonly ChangeRequest[]; you: readonly WaitRow[]; factory: readonly WaitRow[]; /** N14; null: an older read, the card counts its own rows. */ waits?: AsksWaits | null; actions?: OrderRecordActions; inWindow?: boolean }): ReactNode {
  const { t, locale } = useOrderWords()
  if (requests && requests.state !== 'ready') return <CardState part={t('look.asks.title')} problem={requests.failed} onRetry={actions?.onRetryRequests} />
  const group = (id: 'you' | 'us' | 'answered') => requests?.groups.find((entry) => entry.id === id)?.rows ?? []
  const youRequests = group('you')
  const usRequests = group('us')
  const answered = inWindow ? [] : group('answered')
  const count = waits ? asksCountOf(waits.rows, { you, factory, requests: [...youRequests, ...usRequests] }) : null
  const also = count?.also ?? []
  const together = waits?.together ?? null
  /** "Nothing waits for you" is not said over a thing the customer can do already (a deposit whose day is still ahead). */
  const none = also.some((ask) => ask.is === 'wait' && you.includes(ask.row)) ? 'look.asks.waitLater' : 'look.asks.waitNoneYou'
  const mine = count ? count.you.length : you.length + youRequests.length
  // Next round 2026-12-18 (B1, Owner Q3 = A): the card's count is the order's ONE number (yours, else the factory's: oneNumberOf), as the
  // header, "Open" and the office's card; each group keeps its own count. An older read without the waits: the card's own rows, as before.
  const all = count ? oneNumberOf({ forYou: mine, onOther: count.factory.length }) : mine + factory.length + usRequests.length
  const request = (id: string) => items.find((item) => item.id === id) ?? null
  const wait = (row: WaitRow, isMine: boolean) => (
    <Row
      key={row.id}
      icon={MARK[row.mark]}
      mine={isMine}
      end={
        <>
          {isMine ? <Pill tone="info" className="fw-pord-flag-blue">{t('look.asks.yourTurn')}</Pill> : null}
          <WaitDoor door={row.door} actions={actions} />
        </>
      }
    >
      {row.text}
      {row.lines?.map((line, index) => (
        <small key={index}>{line}</small>
      ))}
    </Row>
  )
  // N14: a counted row — the card's own where it has one, else the header's words and door (in the window no door to the window itself; the
  // new lines asked have the grid's).
  const counted = ({ wait: one, ask }: CountedAsk, isMine: boolean) =>
    ask?.is === 'request' ? (
      <RequestRow key={ask.row.id} row={ask.row} request={request(ask.row.id)} mine={isMine} actions={actions} />
    ) : ask ? (
      wait(ask.row, isMine)
    ) : (
      <Row
        key={`${one.kind}:${one.door.id}`}
        icon={MARK[FACE_MARK[waitFaceOf(one.kind).icon] ?? 'waiting']}
        mine={isMine}
        end={
          <>
            {isMine ? <Pill tone="info" className="fw-pord-flag-blue">{t('look.asks.yourTurn')}</Pill> : null}
            {waits && (isMine || !inWindow || one.door.to === 'LINES') ? <WaitDoorButton wait={one} side="portal" doors={waits.doors} {...(waits.onGo ? { onGo: waits.onGo } : {})} /> : null}
          </>
        }
      >
        {one.label[locale]}
      </Row>
    )
  return (
    <Section
      id={inWindow ? 'changes-waiting' : 'asks'}
      wide={inWindow}
      title={inWindow ? t('look.asks.waiting') : t('look.asks.title')}
      icon={inWindow ? <Hourglass size={16} aria-hidden /> : <ArrowLeftRight size={16} aria-hidden />}
      tone={mine ? 'yellow' : all && !inWindow ? 'blue' : 'slate'}
      count={all}
      info={inWindow ? t('look.asks.waitingInfo') : t('look.asks.info')}
      buttons={
        actions?.onChanges && !inWindow
          ? [
              <Button key="all" size="sm" variant="secondary" onClick={actions.onChanges}>
                <Clock size={14} aria-hidden /> {t('look.asks.all')}
              </Button>,
            ]
          : []
      }
      answer={
        inWindow ? (
          mine ? (
            <strong>{t('look.asks.waitYou', { count: mine })}</strong>
          ) : all || also.length ? (
            <>
              <strong>{t(none)}</strong> {all ? t('look.asks.waitFactory') : null}
            </>
          ) : (
            <strong>{t('look.asks.nothing')}</strong>
          )
        ) : all || also.length ? (
          // N14: the header's own words for the same number.
          mine ? <strong>{t(count ? 'look.asks.waitYou' : 'look.asks.yourTurnCount', { count: mine })}</strong> : count ? t(none) : undefined
        ) : (
          t('look.asks.nothing')
        )
      }
    >
      {waits?.colleagues ?? null}
      {all || also.length || answered.length ? (
        <>
          {count ? (
            <>
              {mine ? (
                <RowGroup title={t('look.asks.onYou')} count={mine}>
                  {together ? (
                    <Row
                      key="together"
                      icon={<Eye size={16} aria-hidden />}
                      mine
                      end={
                        <Button size="sm" variant="primary" onClick={() => (waits?.onGo?.(), together.onOpen())}>
                          {together.act}
                        </Button>
                      }
                    >
                      {together.words}
                      <small>{together.under}</small>
                    </Row>
                  ) : null}
                  {count.you.filter((row) => !together?.ids.has(row.wait.door.id)).map((row) => counted(row, true))}
                </RowGroup>
              ) : null}
              {count.factory.length ? (
                <RowGroup title={t('look.asks.onFactory')} count={count.factory.length}>
                  {count.factory.map((row) => counted(row, false))}
                </RowGroup>
              ) : null}
              {also.length ? (
                <RowGroup title={t('look.asks.also')}>
                  {also.map((ask) => (ask.is === 'request' ? <RequestRow key={ask.row.id} row={ask.row} request={request(ask.row.id)} mine={false} actions={actions} /> : wait(ask.row, false)))}
                </RowGroup>
              ) : null}
            </>
          ) : null}
          {!count && mine ? (
            <RowGroup title={t('look.asks.onYou')} count={mine}>
              {you.map((row) => wait(row, true))}
              {youRequests.map((row) => (
                <RequestRow key={row.id} row={row} request={request(row.id)} mine actions={actions} />
              ))}
            </RowGroup>
          ) : null}
          {!count && factory.length + usRequests.length ? (
            <RowGroup title={t('look.asks.onFactory')} count={factory.length + usRequests.length}>
              {factory.map((row) => wait(row, false))}
              {usRequests.map((row) => (
                <RequestRow key={row.id} row={row} request={request(row.id)} mine={false} actions={actions} />
              ))}
            </RowGroup>
          ) : null}
          {answered.length ? (
            <RowGroup title={t('look.asks.answered')} count={answered.length}>
              {answered.map((row) => (
                <RequestRow key={row.id} row={row} request={request(row.id)} mine={false} actions={actions} />
              ))}
            </RowGroup>
          ) : null}
        </>
      ) : null}
    </Section>
  )
}

export interface DatesLookModel {
  readonly late: boolean
  readonly promised: string | null
  /** gh-s1-walk (E5): the order is confirmed — no promise then means the factory has not set it yet, never "set when confirmed". */
  readonly confirmed: boolean
  readonly wanted: string | null
  /** "Date moved 2 times" with its history (never who moved it), the promise's ONE place for it (L6); null: never moved. */
  readonly moved: WhereModel['moves']
  /** Our published plan's days ("Cutting starts … · Sewing starts … · Production ends …"), its hint; null: none (share level Gates+). */
  readonly plan: OverviewRow | null
  /** The gates and the approvals as chips — each its words, our state word, its day (share level Gates+); empty: none. */
  readonly gates: readonly OverviewRow[]
  /** ONE quiet line when the plan says nothing ("No gates or dates planned for this order yet."). */
  readonly none: string | null
  /** owb-po-lm6 (design `stepsLine()`): the six steps of the order, done or to come; empty: none (before Confirm, cancelled). */
  readonly steps: readonly { readonly id: string; readonly words: string; readonly done: boolean }[]
}

export function DatesLook({ model }: { model: DatesLookModel }): ReactNode {
  const { t } = useOrderWords()
  return (
    <Section
      id="dates"
      wide={false}
      title={t('look.dates.title')}
      icon={<Calendar size={16} aria-hidden />}
      tone={model.late ? 'red' : 'emerald'}
      info={t('look.dates.info')}
      answer={model.late ? <strong>{t('look.dates.late')}</strong> : model.promised ? <>{t('look.dates.promisedFor')} <strong>{model.promised}</strong>.</> : t('look.dates.noPromise')}
    >
      <KeyValues
        rows={[
          [t('look.dates.wanted'), model.wanted ?? <span className="fw-plk-sub">{t('look.dates.notGiven')}</span>],
          [
            t('look.dates.promised'),
            model.promised ? (
              <>
                {model.promised}
                {model.moved ? (
                  <>
                    {' '}
                    <DetailPopover
                      trigger={
                        <span className="fw-pord-moved-mark">
                          <History size={14} aria-hidden /> {model.moved.words}
                        </span>
                      }
                      triggerLabel={model.moved.open}
                      triggerClassName="fw-pord-moved-trigger"
                      label={model.moved.title}
                      hoverDelay={0}
                    >
                      <div className="fw-pord-history">
                        <strong>{model.moved.title}</strong>
                        <ol className="fw-pord-history-list">
                          {model.moved.history.map((move, index) => (
                            <li key={index}>
                              <span>{move.words}</span>
                              {move.reason ? <span className="fw-pord-sub">{move.reason}</span> : null}
                            </li>
                          ))}
                        </ol>
                      </div>
                    </DetailPopover>
                  </>
                ) : null}
              </>
            ) : (
              <span className="fw-plk-sub">{t(model.confirmed ? 'look.dates.notSetYet' : 'look.dates.setOnConfirm')}</span>
            ),
          ],
        ]}
      />
      {model.steps.length > 0 ? (
        <ol className="fw-plk-gates" aria-label={t('look.dates.steps')}>
          {model.steps.map((step) => (
            <li key={step.id} className={step.done ? 'is-done' : undefined}>
              <span className="fw-plk-gd">{step.done ? <Check size={10} aria-hidden /> : null}</span>
              {step.words}
              {step.done ? null : <span className="fw-sr"> · {t('look.dates.toCome')}</span>}
            </li>
          ))}
        </ol>
      ) : null}
      {model.plan ? (
        <p className="fw-plk-plan">
          <strong>{model.plan.label}</strong> {model.plan.value}
          {model.plan.hint ? <span className="fw-plk-sub"> · {model.plan.hint}</span> : null}
        </p>
      ) : null}
      {model.gates.length > 0 ? (
        <ol className="fw-plk-gates" aria-label={t('look.dates.gates')}>
          {model.gates.map((gate) => {
            const done = gate.chip?.tone === 'success'
            return (
              <li key={gate.id} className={done ? 'is-done' : gate.chip?.tone === 'warning' ? 'is-wait' : undefined}>
                <span className="fw-plk-gd">{done ? <Check size={10} aria-hidden /> : null}</span>
                <span>
                  {gate.label}
                  {gate.chip ? ` · ${gate.chip.words}` : ''}
                  {gate.value && gate.value !== '—' ? <span className="fw-plk-sub"> · {gate.value}</span> : null}
                </span>
              </li>
            )
          })}
        </ol>
      ) : null}
      {model.none ? <p className="fw-plk-sub">{model.none}</p> : null}
    </Section>
  )
}

export function PayLook({ sentence, moneyHref, match = null, waits = false, said = null }: { /** In place of "the factory answers with its price": who sees prices. */ said?: string | null; /** Next round Q1 = A: + what was cancelled of the total, by part (pieces, credited charges; null or absent: none, no part). */ sentence: { readonly total: string; readonly cancelledPieces?: string | null; readonly cancelledCharges?: string | null; readonly paid: string; readonly still: string; readonly toCome?: boolean; readonly waiting?: number } | null; moneyHref: string | null; /** owr-s2-7 (prototype rec.js:115): the order's own price check — "Not equal to your price" / "✓ Equal to your price" in the head (price holders only); null: nothing compared yet. */ match?: 'EQUAL' | 'NOT_EQUAL' | null; /** owr-portal-fb (H7; P/rec.js:114-115 `PP` null for a price holder): no factory price yet — "The factory answers with its price." */ waits?: boolean }): ReactNode {
  const { t } = useOrderWords()
  const chip =
    sentence && match === 'NOT_EQUAL' ? (
      <Pill key="match" tone="danger">
        {t('look.pay.notEqual')}
      </Pill>
    ) : sentence && match === 'EQUAL' ? (
      <Pill key="match" tone="success" icon={<Check size={12} aria-hidden />}>
        {t('look.pay.equal')}
      </Pill>
    ) : null
  return (
    <Section
      id="pay"
      wide={false}
      title={t('look.pay.title')}
      icon={<Banknote size={16} aria-hidden /> /* owr-s2-36: P/rec.js:114 `icon:'bank'` = the banknote sprite */}
      tone="emerald"
      info={t('look.pay.info')}
      buttons={
        moneyHref
          ? [
              ...(chip ? [chip] : []),
              <Button key="money" asChild size="sm" variant="secondary">
                <a href={moneyHref}>
                  <Banknote size={14} aria-hidden /> {t('look.pay.money')}
                </a>
              </Button>,
            ]
          : []
      }
      answer={
        sentence?.toCome ? (
          <>
            {t('look.pay.total')}: <strong>{t('look.pay.toFollow')}</strong>. {t('look.pay.toFollowWhy')}
          </>
        ) : sentence ? (
          <>
            {t('look.pay.total')} <strong>{sentence.total}</strong>
            {/* Next round 2026-12-18 (Owner Q1 = A): the agreed total, then what was cancelled of it, each part in its own words — the sum
                comes to still to pay. */}
            {sentence.cancelledPieces ? <> · {t('look.pay.cancelled', { amount: sentence.cancelledPieces })}</> : null}
            {sentence.cancelledCharges ? <> · {t('look.pay.cancelledCharges', { amount: sentence.cancelledCharges })}</> : null} · {t('look.pay.paid', { paid: sentence.paid })} · {t('look.pay.still')}{' '}
            <strong>{sentence.still}</strong>.{sentence.waiting ? ` ${t('look.pay.waiting', { count: sentence.waiting })}` : ''}
          </>
        ) : (
          (waits && said) || t(waits ? 'look.pay.answers' : 'look.pay.noPrices')
        )
      }
    />
  )
}

export function FactsLook({ rows, after = null }: { rows: readonly (readonly [string, ReactNode] | null | false)[]; /** owr-s2-28 step 6 (P/rec.js:118 `kv(…) + orderCustFact(o)`): a fact of its own under the grid ("For your customer"). */ after?: ReactNode }): ReactNode {
  const { t } = useOrderWords()
  return (
    <Section id="facts" wide={false} title={t('look.facts.title')} icon={<FileText size={16} aria-hidden />} tone="slate" info={t('look.facts.info')}>
      {/* owr-s2-36 (look round 6 M-40 / M-47; P/rec.js:118 `kv` in a half-width card): the facts two by two at every width. */}
      <KeyValues rows={rows} two />
      {after}
    </Section>
  )
}

/** In production at the share level Progress or more: PROGRESS BY LINE as its own wide section (the shared pieces grid). */
export function ProgressLook({ model, lines, pieces, linesHref, fresh, onRetry }: { model: ProgressModel; lines: number; pieces: number; linesHref: string; fresh: WhereModel['fresh']; onRetry?: () => void }): ReactNode {
  const { t } = useOrderWords()
  if (model.state !== 'ready') return <CardState part={t('look.progress.title')} problem={model.failed} onRetry={onRetry} />
  return (
    <Section
      id="progress"
      title={t('look.progress.title')}
      icon={<KanbanSquare size={16} aria-hidden />}
      tone="orange"
      count={lines}
      info={t('look.progress.info')}
      answer={t('look.progress.answer', { lines: t('look.lines.lines', { count: lines }), pieces: t('look.lines.pieces', { count: pieces }) })}
      buttons={[
        // Read again on a timer, said as such (pp-w2: never "Live"); offline: the time of the last good read.
        ...(fresh ? [<FreshnessLine key="fresh" mode={fresh.offline ? 'offline' : 'polling'} asOf={fresh.asOf} everySeconds={fresh.everySeconds ?? undefined} />] : []),
        <Button key="all" asChild size="sm" variant="secondary">
          <a href={linesHref}>
            <List size={14} aria-hidden /> {t('look.progress.all')}
          </a>
        </Button>,
      ]}
    >
      <PiecesGrid colourways={model.colourways} />
      {model.asOf ? <span className="fw-plk-sub">{model.asOf}</span> : null}
    </Section>
  )
}

/** Linked records: the order this one remakes (the design's "Remake of Your order 9" row); not drawn without a link. */
/**
 * Linked records (prototype rec.js:110-113): Remake of <order> ›, owr-s2-7: For your customer <name> › (the brand's own book), Deliver
 * directly to <name> + its line (no door: the copy on the order), Agreed prices <year> › (price holders only). No row: no section.
 */
export interface LinkedRows {
  readonly remake?: { readonly href: string; readonly name: string } | null
  readonly customer?: { readonly href: string; readonly name: string } | null
  readonly deliver?: { readonly name: string; readonly line: string } | null
  readonly agreed?: { readonly href: string; readonly year: string } | null
}

export function LinkedLook({ remake = null, customer = null, deliver = null, agreed = null }: LinkedRows): ReactNode {
  const { t } = useOrderWords()
  const count = [remake, customer, deliver, agreed].filter(Boolean).length
  if (count === 0) return null
  const door = (href: string, icon: ReactNode, words: ReactNode) => (
    <a className="fw-pord-row fw-plk-link" href={href}>
      <span className="fw-pord-row-i" aria-hidden="true">
        {icon}
      </span>
      <span className="fw-pord-row-t">{words}</span>
      <span className="fw-pord-row-e">
        <ChevronRight size={16} aria-hidden />
      </span>
    </a>
  )
  return (
    <Section id="linked" wide={false} title={t('look.linked.title')} icon={<Link2 size={16} aria-hidden />} tone="violet" count={count} info={t('look.linked.info')}>
      {remake
        ? door(
            remake.href,
            <Undo2 size={16} />,
            <>
              {t('look.linked.remake')} <strong>{remake.name}</strong>
            </>,
          )
        : null}
      {customer
        ? door(
            customer.href,
            <User size={16} />,
            <>
              {t('look.linked.forCustomer')} <strong>{customer.name}</strong>
            </>,
          )
        : null}
      {deliver ? (
        <div className="fw-pord-row">
          <span className="fw-pord-row-i" aria-hidden="true">
            <MapPin size={16} />
          </span>
          <span className="fw-pord-row-t">
            {t('look.linked.deliverTo')} <strong>{deliver.name}</strong>
            <small>{deliver.line}</small>
          </span>
        </div>
      ) : null}
      {agreed ? door(agreed.href, <Tag size={16} />, t('look.linked.agreed', { year: agreed.year })) : null}
    </Section>
  )
}

/** "Need help with the graphics?" — before the work starts: one press asks the factory (its office picks who helps). */
export function GraphicsLook({ onAsk, held }: { onAsk: () => void; held: string | null }): ReactNode {
  const { t } = useOrderWords()
  return (
    <div className="fw-plk-help">
      <span className="fw-pord-sec-tile fw-pord-tone-pink" aria-hidden="true">
        <ImageIcon size={16} aria-hidden />
      </span>
      <span className="fw-plk-help-t">
        <strong>{t('look.help.title')}</strong>
        <span className="fw-plk-sub">{t('look.help.line')}</span>
      </span>
      <Button size="sm" variant="secondary" heldReason={held} onClick={onAsk}>
        <ImageIcon size={14} aria-hidden /> {t('look.help.ask')}
      </Button>
    </div>
  )
}

/**
 * "The factory works on your design." with Chat — while the read says `design: 'HELP'` (somebody of the factory has the graphics), or
 * "The factory has your ask for help with the graphics." while it says ASKED (`asked`: the office has not given it yet). Never a name.
 */
export function DesignHelpLook({ onChat, held, asked = false }: { onChat?: () => void; held: string | null; asked?: boolean }): ReactNode {
  const { t } = useOrderWords()
  return (
    <Banner
      tone="info"
      icon={<ImageIcon size={16} aria-hidden />}
      title={t(asked ? 'look.help.asked' : 'look.help.helps')}
      action={
        onChat ? (
          <Button size="sm" variant="secondary" heldReason={held} onClick={onChat}>
            <MessageSquare size={14} aria-hidden /> {t('look.help.chat')}
          </Button>
        ) : undefined
      }
    >
      <p>{t(asked ? 'look.help.askedLine' : 'look.help.helpsLine')}</p>
    </Banner>
  )
}
