'use client'

import { StoreImage } from '../../../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { ArrowLeftRight, Check, Pencil, Send, UserCheck } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { Modal } from '../../../../../../lib/i18n/ds-parts'
import { Textarea } from '../../../../../../lib/i18n/ds-parts' // owr-s2-f3 (row 5): the worker's one line
import { WithMessages } from '../../../../../../record-panels/i18n' // owr-s2-f3 (row 5): the design desk's words for its own act
import { formatTime } from '../../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { departmentToneClass } from '../../../../../../lib/department/model'
import { OfficeFlag } from '../../../../../../lib/orders-sheet/view/OfficeCards'
import { useFlowWords } from '../../flow-words'
import { ANSWER_MAX, FLOOR_ASK_TONE, floorAskDoorOf, type FloorAsk, type FloorAsksActions, type FloorAsksModel } from '../../production/floor-asks'
import '../../../orders.css'
import './production.css'

/**
 * owr-s2-9w G1 (walk 88; prototype rec.js:463 Problems & holds › the floor's asks, fplus.js:176-180 askCustBtns + fansModal) — the
 * order's open floor asks as the design's rows, one each: the answerer's icon (designer: pencil · team leader: user-check),
 * "<basket> asks the designer: Logo missing", the state chip (Asked · Works on it · With the customer), its ONE door — "Ask the
 * customer" (acts at once) or "Give the answer to the floor…" (primary, the window). The window "The customer's answer" (the design's
 * default size: md = 560 px; swap tile, blue): the ask's card, "What did the customer answer?", the one sentence of the wall, Cancel ·
 * Give the answer to the floor. Draws its props; fetches nothing (the page's floor-asks hook loads, the container passes the model).
 */

const TO_ICON = { DESIGNER: Pencil, TEAM_LEADER: UserCheck } as const

export function FloorAskRows({ model, actions }: { readonly model: FloorAsksModel; readonly actions?: FloorAsksActions }) {
  const f = useFlowWords()
  const asks = model.asks.value ?? []
  if (asks.length === 0) return null
  return (
    <ul className="fw-fa-rows" aria-label={f('owr.floorAsk.title')}>
      {asks.map((ask) => {
        const Icon = TO_ICON[ask.to]
        const door = floorAskDoorOf(ask)
        const words = f('owr.floorAsk.asks', { to: f(`owr.floorAsk.to.${ask.to}`), what: f(`owr.floorAsk.what.${ask.typeCode}`) })
        return (
          <li key={ask.callId} className="fw-fa-row" id={`about-HelpCall-${ask.callId}`} tabIndex={-1}>
            <Icon size={15} aria-hidden />
            <span className="fw-fa-grow">
              {ask.basketCode ? (
                <>
                  <b className="fw-fa-code">{ask.basketCode}</b> {words}
                </>
              ) : (
                f('owr.floorAsk.floorAsks', { to: f(`owr.floorAsk.to.${ask.to}`), what: f(`owr.floorAsk.what.${ask.typeCode}`) })
              )}
              {/* Nobody on the order designs: no designer sees this question, and the office is told. */}
              {ask.noDesigner ? <span className="fw-so-hint"> {f('owr.floorAsk.noDesigner')}</span> : null}
            </span>
            {/* owr-s3-asks (N14 item 3): the customer replied: the row says so, the window shows the reply. */}
            <OfficeFlag tone={ask.customerReply ? 'yellow' : FLOOR_ASK_TONE[ask.state]}>{f(ask.customerReply ? 'owr.floorAsk.replied' : `owr.floorAsk.state.${ask.state}`)}</OfficeFlag>
            {(ask.noDesigner?.giveTo ?? []).map((person) => (
              <Button key={person.id} size="sm" variant="primary" heldReason={model.busy ? f('owr.floorAsk.giving') : null} onClick={() => actions?.onGiveDesigner?.(person)}>
                <Pencil size={14} aria-hidden /> {f('owr.floorAsk.giveTo', { name: person.name })}
              </Button>
            ))}
            {door === 'ask' ? (
              <Button size="sm" variant="secondary" heldReason={model.busy ? f('owr.floorAsk.busy') : null} onClick={() => actions?.onAskCustomer(ask.callId)}>
                <Send size={14} aria-hidden /> {f('owr.floorAsk.askCustomer')}
              </Button>
            ) : null}
            {door === 'answer' ? (
              <Button size="sm" variant="primary" onClick={() => actions?.onAnswerOpen(ask.callId)}>
                <Check size={14} aria-hidden /> {f('owr.floorAsk.giveAnswer')}
              </Button>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

/** "The customer's answer" (fansModal): open while `model.answering` holds an ask. */
export function FloorAnswerWindow({ model, actions }: { readonly model: FloorAsksModel; readonly actions?: FloorAsksActions }) {
  const f = useFlowWords()
  const t = useT('orders')
  const locale = useLocale()
  const open = model.answering
  if (!open) return null
  const ask: FloorAsk = open.ask
  const sub = [ask.basketCode, ask.about, f('owr.floorAsk.askedAt', { at: formatTime(ask.since, { locale }) })].filter((part): part is string => !!part)
  const close = () => actions?.onAnswerClose()
  return (
    <Modal
      open
      size="md"
      icon={ArrowLeftRight}
      tone="blue"
      onClose={close}
      title={f('owr.floorAsk.window')}
      footer={
        <>
          <span className="grow" />
          <Button size="sm" onClick={close} disabled={open.sending}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={open.sending ? t('common.working') : null} onClick={() => actions?.onAnswerSend()} aria-keyshortcuts="Meta+Enter Control+Enter">
            <Check size={14} aria-hidden /> {f('owr.floorAsk.send')}
          </Button>
        </>
      }
    >
      <form
        className="fw-so-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          actions?.onAnswerSend()
        }}
      >
        {open.problem ? <Banner tone="danger" title={t(open.problem.key, open.problem.params)} /> : null}
        <div className={`fw-fa-card ${departmentToneClass(FLOOR_ASK_TONE[ask.state])}`}>
          {/* owr-s2-16 (owr-s2-9c's picture; prototype fplus.js:177 basketPic(b, 56)): the piece's picture before the ask's words. */}
          {ask.picture?.small ? <StoreImage className="fw-fa-card-pic" src={ask.picture.small.url} alt="" loading="lazy" /> : null}
          <span className="fw-fa-card-said">
            <span className="fw-fa-card-t">{f(`owr.floorAsk.what.${ask.typeCode}`)}</span>
            <span className="fw-fa-card-s">
              {sub.map((part, index) => (
                <span key={index} className={index === 0 && ask.basketCode ? 'fw-fa-code' : undefined}>
                  {index > 0 ? ' · ' : ''}
                  {part}
                </span>
              ))}
            </span>
          </span>
        </div>
        {ask.customerReply ? <p className="fw-so-hint">{f('owr.floorAsk.reply', { at: formatTime(ask.customerReply.at, { locale }), words: ask.customerReply.text })}</p> : null}
        <Field label={f('owr.floorAsk.field')}>
          <Input value={open.text} maxLength={ANSWER_MAX} autoFocus placeholder={f('owr.floorAsk.placeholder')} onChange={(event) => actions?.onAnswerText(event.target.value)} />
        </Field>
        <p className="fw-so-hint">{f('owr.floorAsk.note')}</p>
      </form>
    </Modal>
  )
}

/** owr-s2-f3 (row 5): the design desk's catalogue — "Done — tell the worker" says its own words, ONE wording for one act. */
const DESK_NS = 'design-desk'

/**
 * owr-s2-f3 (row 5; P rec.js:507 `faskDone`) — "Done — tell the worker" opened from a designer's floor ask on the order's waiting list:
 * the design desk's own act (answerAsk: the call is answered; production.calls.answer), its words, one line the worker reads on the basket
 * (optional, at most the call's note). Mounted ONCE by the page; open while `model.done` holds an ask.
 */
export function FloorDoneWindow({ model, actions }: { readonly model: FloorAsksModel | null | undefined; readonly actions?: FloorAsksActions }) {
  if (!model?.done) return null
  return (
    <WithMessages namespaces={[DESK_NS]}>
      <FloorDone open={model.done} actions={actions} />
    </WithMessages>
  )
}

function FloorDone({ open, actions }: { readonly open: NonNullable<FloorAsksModel['done']>; readonly actions?: FloorAsksActions }) {
  const f = useFlowWords()
  const t = useT('orders')
  const d = useT(DESK_NS)
  const locale = useLocale()
  const ask = open.ask
  const sub = [ask.basketCode, ask.about, f('owr.floorAsk.askedAt', { at: formatTime(ask.since, { locale }) })].filter((part): part is string => !!part)
  const close = () => actions?.onDoneClose?.()
  return (
    <Modal
      open
      size="md"
      icon={Check}
      tone="blue"
      onClose={close}
      title={d('floor.window')}
      footer={
        <>
          <span className="grow" />
          <Button size="sm" onClick={close} disabled={open.sending}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={open.sending ? t('common.working') : null} onClick={() => actions?.onDoneSend?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
            <Check size={14} aria-hidden /> {d('floor.send')}
          </Button>
        </>
      }
    >
      <form
        className="fw-so-dialog"
        onSubmit={(event) => {
          event.preventDefault()
          actions?.onDoneSend?.()
        }}
      >
        {open.problem ? <Banner tone="danger" title={t(open.problem.key, open.problem.params)} /> : null}
        <div className={`fw-fa-card ${departmentToneClass(FLOOR_ASK_TONE[ask.state])}`}>
          {ask.picture?.small ? <StoreImage className="fw-fa-card-pic" src={ask.picture.small.url} alt="" loading="lazy" /> : null}
          <span className="fw-fa-card-said">
            <span className="fw-fa-card-t">{f(`owr.floorAsk.what.${ask.typeCode}`)}</span>
            <span className="fw-fa-card-s">{sub.join(' · ')}</span>
          </span>
        </div>
        <Field label={d('floor.words')} hint={d('floor.wordsHint')}>
          <Textarea value={open.text} rows={3} maxLength={ANSWER_MAX} autoFocus onChange={(event) => actions?.onDoneText?.(event.target.value)} />
        </Field>
      </form>
    </Modal>
  )
}
