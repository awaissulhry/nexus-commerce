'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Hand } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Checkbox, Pill, RadioCard } from '@nexus/ui/primitives'
import { useOfficeApi } from '../../../../lib/session/context'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { isApiError } from '../../../../lib/api/errors'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { setOrderStep, setOrderSteps } from './api'
import { actWordsOf, changesOf, factsKey, keepsOf, manyDoneWords, sayText, STEP_SET_REASON_MAX, stepCardsOf, stepHeld, stepKey, type HandStep, type StepOrder } from './model'
import './step.css'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3; D1): THE "Move to a step" window — one order (the order page's ⋯, the row's
 * ⋯) or many (the band's "Move N to a step…"). The override kit's look (DoItAnywayWindow): the five steps (the facts' own says "now:
 * the facts"), What changes, What does NOT move (each part with its real door), Why? (needed), "Show this step to <customer>" (ticked),
 * the note that the facts take over again by themselves, and the act "Move to Shipped" / "Move 3 to Shipped". Keyboard: the steps are
 * radios (arrows), Tab walks the rest, ⌘ Enter acts (the shell's). Nothing but the step shown moves (the server's own rule).
 */
export interface StepWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** One order (its version guards the press) or many (≤ 50, one group). */
  readonly orders: readonly StepOrder[]
  /** The customer's name when the orders are one customer's (the tick names them); null: several customers. */
  readonly customer: string | null
  /** The company's address prefix (`/w/<company>`): the doors of What does NOT move. */
  readonly prefix: string
  /** It moved: the host reads again and says these words. */
  readonly onDone: (words: string) => void
}

export function StepWindow({ open, onClose, orders, customer, prefix, onDone }: StepWindowProps) {
  const t = useT('orders')
  const locale = useLocale() === 'it' ? 'it' : 'en'
  const api = useOfficeApi()
  const [step, setStep] = useState<HandStep | null>(null)
  const [reason, setReason] = useState('')
  const [show, setShow] = useState(true)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setStep(null)
    setReason('')
    setShow(true)
    setProblem(null)
  }, [open])
  const count = orders.length
  const cards = useMemo(() => stepCardsOf(orders, locale), [orders, locale])
  const held = stepHeld({ step, reason, cards, count })
  const one = count === 1 ? orders[0]! : null
  const say = (key: string, params?: Record<string, string | number>) => t(key, params)
  const run = async () => {
    if (held || !step || busy) return
    setBusy(true)
    setProblem(null)
    try {
      if (one) {
        await setOrderStep(api, one.id, { version: one.version ?? 1, step, reason: reason.trim(), showCustomer: show })
        onDone(t('stepByHand.done.one', { number: one.number, step: t(stepKey(step)) }))
      } else {
        const answer = await setOrderSteps(api, { orderIds: orders.map((order) => order.id), step, reason: reason.trim(), showCustomer: show })
        onDone(manyDoneWords(answer, step, locale).map((words) => sayText(words, say)).join(' · '))
      }
    } catch (error) {
      setProblem(isApiError(error) && error.kind === 'conflict' && one ? t('stepByHand.stale') : t('stepByHand.failed', { why: isApiError(error) ? error.message : t('stepByHand.refusedOther') }))
    } finally {
      setBusy(false)
    }
  }
  return (
    <WindowShell
      open={open}
      onClose={onClose}
      icon={Hand}
      tone="orange"
      size="lg"
      title={one ? t('stepByHand.title') : t('stepByHand.titleMany', { count })}
      subtitle={one ? one.number : undefined}
      act={{ words: sayText(actWordsOf(step, count), say), onAct: () => void run(), held: held ? sayText(held, say) : null, busy }}
    >
      <div className="fw-step">
        <p className="fw-step-lead">{one ? t('stepByHand.lead') : t('stepByHand.leadMany')}</p>
        {!one && (
          <ul className="fw-step-orders" aria-label={t('stepByHand.titleMany', { count })}>
            {orders.map((order) => (
              <li key={order.id}>
                <Pill tone="neutral">
                  {order.number} · {t('stepByHand.factsChip', { step: t(factsKey(order.status)) })}
                </Pill>
              </li>
            ))}
          </ul>
        )}
        <fieldset className="fw-step-cards">
          <legend className="fw-step-heading">{t('stepByHand.pick')}</legend>
          {cards.map((card) => (
            <RadioCard
              key={card.step}
              name="fw-step-pick"
              value={card.step}
              checked={step === card.step}
              selected={step === card.step}
              disabled={card.held !== null}
              onChange={() => setStep(card.step)}
              title={t(stepKey(card.step))}
              description={card.held ?? (card.shown ? t('stepByHand.nowShown') : card.facts ? t('stepByHand.nowFacts') : undefined)}
            />
          ))}
        </fieldset>
        <section>
          <h3 className="fw-step-heading">{t('stepByHand.changes')}</h3>
          <ul className="fw-step-list">
            {changesOf({ customer, showCustomer: show, count }).map((line) => (
              <li key={line.key}>{sayText(line, say)}</li>
            ))}
          </ul>
        </section>
        <section>
          <h3 className="fw-step-heading">{t('stepByHand.keeps')}</h3>
          <ul className="fw-step-list">
            {keepsOf(prefix).map((line) => (
              <li key={line.key}>
                <span>{t(`stepByHand.keep.${line.key}`)}</span>
                <Link className="fw-step-door" href={line.door.href}>
                  {t(line.door.words)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <Field label={t('stepByHand.why')} hint={t('stepByHand.whyHint')}>
          <Textarea rows={3} maxLength={STEP_SET_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <div>
          <Checkbox checked={show} onChange={(event) => setShow(event.target.checked)} label={customer ? t('stepByHand.show', { customer }) : t('stepByHand.showMany')} />
          <p className="fw-step-note">{step ? t('stepByHand.showHint', { step: t(stepKey(step)) }) : t('stepByHand.showHintNone')}</p>
        </div>
        <p className="fw-step-note">{t('stepByHand.note')}</p>
        {problem ? <Banner tone="danger" title={problem} /> : null}
      </div>
    </WindowShell>
  )
}
