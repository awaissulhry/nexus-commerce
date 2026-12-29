'use client'

import { useState } from 'react'
import { Ban, Check } from 'lucide-react'
import { MAX_REFUSE_REASON } from '@nexus/factory-domain/sales/line-asks/rules'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { AddressShown } from '@nexus/factory-domain/parties/address-approval'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Skeleton } from '@nexus/ui/primitives'
import { Textarea } from '../../../../../lib/i18n/ds-parts'
import { useLocale } from '../../../../../lib/i18n/provider'
import type { OverrideWarning } from '../../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../../lib/window-shell/view/DoItAnywayWindow'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import { legalMoney, unitPrice } from '../../../quotes/model'
import type { Order } from '../../api'
import { NewAddresses } from '../../draft/view/NewAddresses'
import { useFlowWords } from '../../record/flow-words'
import { anywayReasonOf } from '../anyway-reason'
import type { LineAsk, LineFacts, LineNeed, LinesEntry } from '../model'
import { nameOfNewLine, newLinesSaid, newTotalOf } from '../new-lines'
import type { NewLine } from '../new-lines-api'
import type { ConfirmLinesActions } from '../use-lines'
import type { LineWhy } from '../why'
import { ConfirmLines, whyWords, type StyleChoice } from './ConfirmLines'

export interface NewLinesModel {
  /** The order and its lines are read; until then the window says so. */
  readonly ready: boolean
  /** They could not be read. */
  readonly unread: boolean
  readonly order: Pick<Order, 'number' | 'currency' | 'netAmount' | 'vatAmount' | 'priceBasis' | 'lines'> | null
  readonly customer: string | null
  /** The lines that still wait for an answer, and as the window asks them. */
  readonly asked: readonly NewLine[]
  readonly asks: readonly LineAsk[]
  readonly entries: LinesEntry
  readonly facts: LineFacts
  readonly coloursUnread: readonly string[]
  readonly styles: readonly StyleChoice[] | null
  readonly seesPrices: boolean
  /** The reader may confirm and refuse (orders.manage). */
  readonly mayAnswer: boolean
  /** D6: the lines whose typed price can be kept as the customer's agreed one, with the tick. */
  readonly keeps: Readonly<Record<string, { readonly on: boolean; readonly price: string }>>
  /** The first line that still needs something. */
  readonly held: { readonly id: string; readonly needs: readonly LineNeed[] } | null
  readonly busy: boolean
  /** Why it was not done: a key of `cn`; what is known of a line stands in `why`. */
  readonly failed: string | null
  readonly why: readonly LineWhy[]
  /** The warnings of the "Do it anyway…" window; null: none. */
  readonly anyway: readonly OverrideWarning[] | null
  readonly refusing: { readonly askId: string; readonly busy: boolean; readonly failed: string | null } | null
  /** The delivery addresses the customer added for these lines, above the button; `readAddress`: a press was refused for one nobody had read. */
  readonly addresses?: readonly AddressShown[]
  readonly readAddress?: boolean
}
export interface NewLinesActions {
  readonly lines?: ConfirmLinesActions
  readonly onReadAgain?: () => void
  readonly onKeep?: (askId: string, on: boolean) => void
  readonly onSend?: () => void
  readonly onAnyway?: (override: OverrideInput) => void
  readonly onAnywayClose?: () => void
  /** Opens "Refuse…" of a line; null: closes it. */
  readonly onRefuse?: (askId: string | null) => void
  readonly onRefuseSend?: (askId: string, reason: string) => void
}

/**
 * Session 2 PR 4 (O1, D3; design 4w) — "Confirm a new line": who asked it and when, its product (one that is there, or a new one for this
 * customer), its size, pieces and price (the price right only), what the Confirm does to the order; one line or all that wait. "Refuse…" asks
 * the reason the customer reads. Draws its model (confirm-row/use-new-lines).
 */
export function ConfirmNewLinesView({ model, actions, onClose }: { readonly model: NewLinesModel; readonly actions?: NewLinesActions; readonly onClose: () => void }) {
  const f = useFlowWords()
  const locale = useLocale()
  const { order, asked, asks, busy } = model
  const customer = model.customer ?? f('cr.thisCustomer')
  const alone = asked.length === 1 ? asked[0]! : null
  const nameById = (id: string): string => nameOfNewLine(asked.find((line) => line.id === id)!, f)
  const acts = model.ready && asked.length > 0
  const held = !model.mayAnswer ? f('cn.noRight') : model.held ? f('cr.held', { line: nameById(model.held.id), need: model.held.needs.map((need) => f(`cr.need.${need}`)).join(', ') }) : null
  const refuseHeld = !model.mayAnswer ? f('cn.noRight') : null
  const refuse = (line: NewLine) => (
    <Button size="sm" variant="link" heldReason={refuseHeld} aria-label={f('cn.refuseLine', { line: nameOfNewLine(line, f) })} onClick={() => actions?.onRefuse?.(line.id)}>
      {f('cn.refuseAct')}
    </Button>
  )
  const keep = (id: string) => {
    const found = model.keeps[id]
    return found && order ? <Checkbox checked={found.on} onChange={(event) => actions?.onKeep?.(id, event.target.checked)} label={f('cn.keep', { price: unitPrice(found.price, order.currency, locale), customer })} /> : null
  }
  const said = model.ready ? newLinesSaid(asked, asks, customer, f, locale).map((line, index) => ({ ...line, act: alone ? undefined : refuse(asked[index]!), foot: keep(line.ask.id) })) : []
  const refusing = model.refusing ? asked.find((line) => line.id === model.refusing!.askId) : undefined
  const confirm = { words: f('cn.act', { count: asked.length }), busy }
  return (
    <>
      <WindowShell
        open
        width={520}
        icon={null}
        onClose={onClose}
        closeHeld={busy ? f('cn.sending') : null}
        title={alone ? `${f('cn.one')} · ${nameOfNewLine(alone, f)}` : asked.length > 1 ? f('cn.many', { count: asked.length }) : f('cn.one')}
        above={acts && model.addresses && model.addresses.length > 0 ? <NewAddresses addresses={model.addresses} asked={model.readAddress === true} /> : undefined}
        more={alone ? refuse(alone) : undefined}
        act={acts ? { ...confirm, icon: <Check aria-hidden />, held, onAct: () => actions?.onSend?.() } : null}
      >
        <div className="fw-cr-window">
          {model.unread ? (
            <Banner tone="danger" title={f('cn.unread')}>
              <Button size="sm" variant="secondary" onClick={() => actions?.onReadAgain?.()}>
                {f('cr.readAgain')}
              </Button>
            </Banner>
          ) : null}
          {model.failed ? <Refused failed={model.failed} why={model.why} /> : null}
          {!model.ready && !model.unread ? <Skeleton height={96} /> : null}
          {model.ready && asked.length === 0 ? <p className="fw-cr-quiet">{f('cn.none')}</p> : null}
          {acts && order ? (
            <>
              <ConfirmLines
                model={{ lines: said, entries: model.entries, facts: model.facts, unread: model.coloursUnread, styles: model.styles, customer: model.customer, seesPrices: model.seesPrices, currency: order.currency, vatOnTop: order.priceBasis === 'GROSS' ? (order.lines.find((line) => line.vatRatePct !== null)?.vatRatePct ?? null) : null, why: model.why }}
                actions={actions?.lines}
              />
              <p className="fw-cr-quiet">{sumOf(model, order, customer, f, locale)}</p>
            </>
          ) : null}
        </div>
      </WindowShell>
      <DoItAnywayWindow open={model.anyway !== null} onClose={() => actions?.onAnywayClose?.()} warnings={model.anyway ?? []} reason={anywayReasonOf(model.anyway ?? [], f)} act={{ ...confirm, run: (override) => actions?.onAnyway?.(override) }} />
      {refusing ? <RefuseWindow key={refusing.id} name={nameOfNewLine(refusing, f)} state={model.refusing!} onSend={(reason) => actions?.onRefuseSend?.(refusing.id, reason)} onClose={() => actions?.onRefuse?.(null)} /> : null}
    </>
  )
}

/** How many points are to put right (each stands at its line) and those of the whole order. */
function Refused({ failed, why }: { readonly failed: string; readonly why: readonly LineWhy[] }) {
  const f = useFlowWords()
  const whole = [...new Set(why.filter((entry) => entry.lineId === null).map((entry) => whyWords(entry.why, f)))]
  return (
    <Banner tone="danger" title={why.length > 0 ? f('cr.notYet', { count: why.length }) : f(failed)}>
      {whole.length > 0 ? (
        <ul className="fw-cr-why">
          {whole.map((words) => (
            <li key={words}>{words}</li>
          ))}
        </ul>
      ) : null}
    </Banner>
  )
}

/** "Adds 1 line to SEED-SO-0112 · new total € 3,810.00 · Bianca Brand is told. History keeps who and when." */
function sumOf(model: NewLinesModel, order: NonNullable<NewLinesModel['order']>, customer: string, f: ReturnType<typeof useFlowWords>, locale: ReturnType<typeof useLocale>): string {
  const total = model.seesPrices ? newTotalOf(order, model.asks, model.entries) : null
  const people = [...new Set(model.asked.map((line) => line.askedBy ?? customer))]
  const parts = [f('cn.adds', { count: model.asks.length, order: order.number }), total === null ? null : f((order.vatAmount ?? 0) > 0 ? 'cn.totalNet' : 'cn.total', { total: legalMoney(total, order.currency, locale) }), f('cn.told', { count: people.length, who: people.join(', ') })]
  return `${parts.filter(Boolean).join(' · ')}. ${f('cn.history')}`
}

function RefuseWindow({ name, state, onSend, onClose }: { readonly name: string; readonly state: NonNullable<NewLinesModel['refusing']>; readonly onSend: (reason: string) => void; readonly onClose: () => void }) {
  const f = useFlowWords()
  const [reason, setReason] = useState('')
  return (
    <WindowShell
      open
      width={520}
      icon={null}
      onClose={onClose}
      closeHeld={state.busy ? f('cn.sending') : null}
      title={`${f('cn.refuseTitle')} · ${name}`}
      act={{ words: f('cn.refuseGo'), danger: true, icon: <Ban aria-hidden />, busy: state.busy, held: reason.trim() === '' ? f('cn.reasonFirst') : null, onAct: () => onSend(reason.trim()) }}
    >
      <div className="fw-cr-window">
        {state.failed ? <Banner tone="danger" title={f(state.failed)} /> : null}
        <Field label={f('cn.reason')} hint={f('cn.reasonHint')}>
          <Textarea rows={3} maxLength={MAX_REFUSE_REASON} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </div>
    </WindowShell>
  )
}
