'use client'

import { useMemo, type ReactNode } from 'react'
import { ArrowLeftRight, Check, Clock, Lock } from 'lucide-react'
import { Button, Pill } from '@nexus/ui/primitives'
import { OrderChangeLog } from '../../../../lib/change-log/OrderChangeLog'
import type { ReadOrderLog } from '../../../../lib/change-log/api'
import type { LogRow, LogValue } from '../../../../lib/change-log/model' // owr-s2-28 step 7
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { ddmmOf } from '../../../../lib/record-thread/files-view/day' // owr-s2-36: the design's dd/mm
import { whoViewOf } from '../../../../lib/change-log/model' // owr-portal-fb (L12): "Sent by <who>"
import { useChangeLogWords } from '../../../../lib/change-log/words'
import type { ChangeRequest, OrderRecord } from '../api'
import { askPartsOf } from '../ask-parts'
import type { AsksWaits } from '../asks-count' // N14
import type { RequestsModel } from '../overview/model'
import { usePageWords } from '../page-words'
import { useOrderWords } from '../words'
import { AsksLook, KeyValues, type WaitRow } from './overview/LookCards'
import type { OrderRecordActions } from './OrderRecordView'
import { rich, Section, type SectionTone } from './sections'
import './order-tabs.css'

/**
 * owr-s2-6 (walks 7 + 119, S1's re-shoot; P/rec.js `changesWindow`) — "Asks & changes": the order's window behind the Overview's "All
 * changes" (it was "All changes" with the log alone). Its icon tile, "Your order N · <subject>", then four sections — **Waiting** (the
 * Overview's rows: on you, on the factory, each with its door) · **Can it still change?** (part by part, now and at the next step: Can
 * change · Needs the factory's yes · Can't change any more) · **Your agreement** (its tag, its sentence, the factory's confirmation) ·
 * **What changed** (the ONE change log, its faces the base's allow-list) — and the foot: Ask for a change… (while the order may still be
 * asked) · Close. Never an office note, a worker or a series. Draws its model; the log reads through its own port.
 */

/**
 * Where the order stands for a change (the design's `pre / mid / printed`): a confirmed order is past "pre"; owr-portal-fb (L12; P/rec.js
 * canChangeRows `pre`): an order the factory did not answer yet (RequestOrderPage) is "pre". Sent, the customer takes it back, changes it and
 * sends it again ("pre"); not sent yet, it changes freely ("draft"); once the factory works on its design it is no longer taken back
 * ("started"); refused or withdrawn, nothing changes any more.
 */
export type ChangeStage = 'draft' | 'pre' | 'started' | 'refused' | 'withdrawn' | 'mid' | 'printed' | 'left'
/** The design's three words: Can change · Needs the factory's yes · Can't change any more. */
export type ChangeMark = 'can' | 'yes' | 'no'

/** In the factory and not on the pieces yet · on the pieces (in production) · left the factory (or cancelled): a change is a return. */
export function changeStageOf(status: OrderRecord['order']['status']): ChangeStage {
  if (status === 'REQUESTED' || status === 'CONFIRMED') return 'mid'
  if (status === 'IN_PRODUCTION' || status === 'READY') return 'printed'
  return 'left'
}

const PARTS = ['lines', 'design', 'promise', 'price', 'delivery'] as const
type Part = (typeof PARTS)[number]
const AT: Readonly<Record<ChangeStage, Readonly<Record<Part, ChangeMark>>>> = {
  draft: { lines: 'can', design: 'can', promise: 'yes', price: 'yes', delivery: 'can' },
  pre: { lines: 'can', design: 'can', promise: 'yes', price: 'yes', delivery: 'can' },
  started: { lines: 'yes', design: 'yes', promise: 'yes', price: 'yes', delivery: 'yes' },
  refused: { lines: 'no', design: 'no', promise: 'no', price: 'no', delivery: 'no' },
  withdrawn: { lines: 'no', design: 'no', promise: 'no', price: 'no', delivery: 'no' },
  mid: { lines: 'yes', design: 'yes', promise: 'yes', price: 'yes', delivery: 'can' },
  printed: { lines: 'yes', design: 'no', promise: 'yes', price: 'yes', delivery: 'can' },
  left: { lines: 'no', design: 'no', promise: 'no', price: 'no', delivery: 'no' },
}

/**
 * "Can it still change?": the sentence, the next step's words and each part now / next (the price only with the price grain).
 * owr-s2-words (no-stops § 2): `partlyShipped` — part of the order left: "It left the factory" was untrue for the rest, which the
 * customer can only raise in the chat (no change ask while it is partly shipped).
 */
export function canChangeOf(stage: ChangeStage, seesPrices: boolean, partlyShipped = false): { readonly sentence: string; readonly next: string; readonly parts: readonly { readonly part: Part; readonly now: ChangeMark; readonly next: ChangeMark }[] } {
  // No next step and nothing part by part: the sentence says it all.
  if (stage === 'refused' || stage === 'withdrawn') return { sentence: `changes.can.sentence.${stage}`, next: 'changes.can.next.confirmed', parts: [] }
  const before = stage === 'draft' || stage === 'pre' || stage === 'started'
  const later: ChangeStage = before ? 'mid' : stage === 'mid' ? 'printed' : 'left'
  return {
    sentence: stage === 'draft' || stage === 'started' ? `changes.can.sentence.${stage}` : stage === 'pre' ? 'changes.can.sentence.free' : stage === 'left' ? (partlyShipped ? 'changes.can.sentence.partly' : 'changes.can.sentence.left') : 'changes.can.sentence.ask',
    next: before ? 'changes.can.next.confirmed' : stage === 'mid' ? 'changes.can.next.printed' : 'changes.can.next.shipped',
    parts: PARTS.filter((part) => part !== 'price' || seesPrices).map((part) => ({ part, now: AT[stage][part], next: AT[later][part] })),
  }
}

/**
 * owr-s2-28 step 7 (look M-7; P/rec.js changeStories `asks` + storiesTable): each of the customer's asks on the order is ONE story of
 * "What changed" — when it was asked, by the customer ("You": the design's "You asked"), its kind in the server's words, the line and
 * its pieces before → asked when it is about one line, and its answer as a chip (waits · accepted · said no · withdrawn). Its kind
 * is "Asks"; the audit's "Change accepted" line of it is not shown a second time (lib/change-log withStories). Never an office note.
 */
export function askStoriesOf(items: readonly ChangeRequest[], locale: 'en' | 'it'): readonly LogRow[] {
  return items.map((item): LogRow => {
    const parts = askPartsOf(item)
    const cell = item.cells.length === 1 ? item.cells[0]! : null
    // One thing asked of one line: its value before → asked (a note, a colour, a material, an address in its own words).
    const part = parts.length === 1 ? parts[0]! : null
    const one = part ?? cell
    return {
      id: `ask:${item.id}`,
      at: item.askedAt,
      who: { face: 'YOU', name: null, departmentNo: null },
      action: 'CHANGE_ASKED',
      icon: 'arrow-left-right',
      subject: one ? { kind: 'LINE', label: String(one.seq) } : { kind: 'ORDER', label: null },
      from: part ? valueOf(part.from) : cell ? { kind: 'COUNT', n: cell.before } : null,
      to: part ? valueOf(part.to) : cell ? { kind: 'COUNT', n: cell.asked } : null,
      reason: null,
      story: { what: item.kindWords[locale], answer: { tone: ASK_TONE[item.status], words: item.words[locale] } },
    }
  })
}
const valueOf = (value: number | string | null): LogValue | null => (typeof value === 'number' ? { kind: 'COUNT', n: value } : value === null ? null : { kind: 'TEXT', text: value })
const ASK_TONE: Readonly<Record<ChangeRequest['status'], 'neutral' | 'success' | 'warning' | 'danger'>> = { OPEN: 'warning', COUNTERED: 'warning', ACCEPTED: 'success', REFUSED: 'danger', WITHDRAWN: 'neutral' }

/** "Your agreement": a change waits for your yes · not confirmed yet · the design waits for your approval · agreed. */
export type AgreementTag = 'waiting' | 'notConfirmed' | 'design' | 'agreed' | 'refused' | 'withdrawn'
export function agreementOf(order: Pick<OrderRecord['order'], 'reconfirmNeeded' | 'status' | 'design'>): AgreementTag {
  if (order.reconfirmNeeded) return 'waiting'
  if (order.status === 'REQUESTED') return 'notConfirmed'
  if (order.design === 'WAITING_YOU') return 'design'
  return 'agreed'
}
const TAG_TONE: Readonly<Record<AgreementTag, SectionTone>> = { waiting: 'yellow', notConfirmed: 'slate', design: 'pink', agreed: 'emerald', refused: 'red', withdrawn: 'slate' }
const TAG_PILL: Readonly<Record<AgreementTag, 'warning' | 'neutral' | 'info' | 'success' | 'danger'>> = { waiting: 'warning', notConfirmed: 'neutral', design: 'info', agreed: 'success', refused: 'danger', withdrawn: 'neutral' }
const MARK_PILL: Readonly<Record<ChangeMark, 'success' | 'warning' | 'neutral'>> = { can: 'success', yes: 'warning', no: 'neutral' }

export interface AsksChangesModel {
  readonly open: boolean
  /** "Your order 12 · <subject>" — the customer's own number, never an office series. */
  readonly title: string
  /** owr-portal-fb (L12): what the window reads of the order — a confirmed order's record, or a Draft / Sent order's (RequestOrderPage). */
  readonly record: Pick<OrderRecord, 'seesPrices' | 'milestones'> & { readonly order: Pick<OrderRecord['order'], 'status' | 'reconfirmNeeded' | 'design' | 'orderDate'> }
  /** owr-portal-fb (L12; P/rec.js canChangeRows): the stage of "Can it still change?" when the record's status does not say it (a request: `draft` · `pre` · `started` · `refused` · `withdrawn`). */
  readonly stage?: ChangeStage
  /** owr-portal-fb (L12; P/rec.js agreementOf "Your order · Sent by <name> · <when>"): the Send of the order, as its ONE log says it; absent: no row. */
  readonly sent?: { readonly at: string; readonly who: LogRow['who'] } | null
  readonly you: readonly WaitRow[]
  readonly factory: readonly WaitRow[]
  /** N14: what the page's header counts; absent or null: an older read. */
  readonly waits?: AsksWaits | null
  readonly requests: RequestsModel | null
  readonly items: readonly ChangeRequest[]
  /** The ONE log's read port (the portal's route). */
  readonly log: ReadOrderLog | null
  /** The foot's "Ask for a change…" (the order may still be asked; who may not ask reads the band's held words). */
  readonly ask: boolean
}

export function AsksChangesWindow({ model, actions, onClose, onAsk }: { model: AsksChangesModel; actions?: OrderRecordActions; onClose: () => void; onAsk?: () => void }) {
  const page = usePageWords()
  const { t } = useOrderWords()
  const ask =
    model.ask && onAsk ? (
      <Button size="sm" variant="secondary" onClick={onAsk}>
        <ArrowLeftRight size={14} aria-hidden /> {page('changes.ask')}
      </Button>
    ) : undefined
  return (
    // owr-s2-28 (look M-7; P/rec.js changesWindow `.modal.wide.sendmodal` = 760 px, its foot `Ask for a change…` + `Close` FILLED): the design's
    // width, and Close given as the window's ONE act with no second way-out button (owr-b-18 18.3: "Close alone, given as the act").
    // owr-s2-31 (look round 5 M-7; P/rec.js:603 `.mfoot` — no `.grow`: both at the right): "Ask for a change…" right BESIDE Close
    // (owr-b-23's `before`), never at the foot's left edge.
    <WindowShell open={model.open} onClose={onClose} title={page('changes.title')} subtitle={model.title} icon={ArrowLeftRight} tone="blue" size="xl" width={760} before={ask} act={{ words: t('dialog.close'), onAct: onClose }} leave={false}>
      {model.open ? <AsksChangesBody model={model} actions={actions} onClose={onClose} /> : null}
    </WindowShell>
  )
}

/** The window's body (exported for the tests: a server render draws no dialog). */
export function AsksChangesBody({ model, actions, onClose }: { model: AsksChangesModel; actions?: OrderRecordActions; /** A wait's door closes the window first. */ onClose?: () => void }): ReactNode {
  const page = usePageWords()
  const { locale } = useOrderWords()
  const log = useChangeLogWords()
  const order = model.record.order
  const stories = useMemo(() => askStoriesOf(model.items, locale), [model.items, locale]) // owr-s2-28 step 7
  const can = canChangeOf(model.stage ?? changeStageOf(order.status), model.record.seesPrices, order.status === 'PARTLY_SHIPPED')
  const tag = model.stage === 'refused' || model.stage === 'withdrawn' ? model.stage : agreementOf(order)
  const confirmed = order.status !== 'REQUESTED'
  // owr-portal-fb (L12; P/rec.js agreementOf `sent`): "Your order · Sent by <who> · <dd/mm hh:mm>" — who as the ONE log names it (You, a colleague).
  const sender = model.sent ? whoViewOf(model.sent.who) : null
  const sent = model.sent && sender ? page('changes.agree.sentBy', { who: sender.kind === 'name' ? sender.name : log.t(sender.kind === 'word' ? sender.key : 'who.DEPARTMENT'), when: log.short(model.sent.at) }) : null
  return (
    <div className="fw-pord-stack">
      <AsksLook requests={model.requests} items={model.items} you={model.you} factory={model.factory} waits={model.waits ? { ...model.waits, ...(onClose ? { onGo: onClose } : {}) } : null} actions={actions} inWindow />
      <Section id="changes-can" title={page('changes.can.title')} icon={<Lock size={16} aria-hidden />} tone="blue" info={page('changes.can.info')} answer={rich(page(can.sentence))}>
        {can.parts.length === 0 ? null : <table className="fw-pord-cantable">
          <thead>
            <tr>
              <th scope="col">{page('changes.can.part')}</th>
              <th scope="col">{page('changes.can.now')}</th>
              <th scope="col">{page('changes.can.nextHead', { when: page(can.next) })}</th>
            </tr>
          </thead>
          <tbody>
            {can.parts.map((row) => (
              <tr key={row.part}>
                <th scope="row">{page(`changes.can.parts.${row.part}`)}</th>
                <td>
                  <Pill tone={MARK_PILL[row.now]}>{page(`changes.can.mark.${row.now}`)}</Pill>
                </td>
                <td>
                  <Pill tone={MARK_PILL[row.next]}>{page(`changes.can.mark.${row.next}`)}</Pill>
                </td>
              </tr>
            ))}
          </tbody>
        </table>}
      </Section>
      <Section
        id="changes-agreement"
        title={page('changes.agree.title')}
        icon={<Check size={16} aria-hidden />}
        tone={TAG_TONE[tag]}
        info={page('changes.agree.info')}
        answer={
          <>
            <Pill tone={TAG_PILL[tag]}>{page(`changes.agree.tag.${tag}`)}</Pill> {page(`changes.agree.sentence.${tag}`)}
          </>
        }
      >
        {/* owr-s2-28 (look M-7; P/rec.js agreementOf portal: "The factory’s confirmation · The factory · <when>"): the factory is ONE name, the day
            the order was confirmed (its Confirmed step's day; the order's day before the read had one). */}
        {/* owr-s2-36 (look round 6 M-7; P/core.js:343 `fmtT` "18/11 03:20"): the design's dd/mm — the read gives the confirmed DAY only (no time
            of day: none is made up), another year adds it ("04/11/2025"), as the Versions window (ddmmOf). */}
        {confirmed || sent ? <KeyValues rows={[sent ? [page('changes.agree.yourOrder'), sent] : null, confirmed ? [page('changes.agree.confirmed'), page('changes.agree.byFactory', { date: ddmmOf((model.record.milestones.find((step) => step.key === 'CONFIRMED')?.date ?? order.orderDate).slice(0, 10), locale) })] : null]} /> : null}
      </Section>
      <Section id="changes-log" title={page('changes.log.title')} icon={<Clock size={16} aria-hidden />} tone="blue" info={page('changes.log.info')}>
        {/* owr-s2-28 step 7 (look M-7): + the customer's asks as stories — the chips count them under "Asks". */}
        <OrderChangeLog read={model.log} kinds /* owr-s2-17 (look M-7): All · Asks · Lines · Dates · Design · Status */ stories={stories} />
      </Section>
    </div>
  )
}
