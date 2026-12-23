'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Archive, ArrowRight, Briefcase, Check, FileText, Hand, History, Info, MessageSquare, Receipt, Shirt, TriangleAlert, Truck, type LucideIcon } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Checkbox, Pill, RadioCard } from '@nexus/ui/primitives'
import { useOfficeApi } from '../../../../lib/session/context'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { useStateOf } from '../../../../lib/use-state-of'
import { setOrderStep, setOrderSteps } from './api'
import { actWordsOf, changesOf, factsKey, failedWordsOf, keepsOf, manyDoneWords, noteKeyOf, sayText, showHintOf, showWordsOf, staysOf, STEP_SET_REASON_MAX, stepCardsOf, stepHeld, stepKey, stepSmallKey, windowLineOf, type ChangeLine, type HandStep, type KeepLine, type StepOrder } from './model'
import './step.css'

/**
 * N16 "Step by hand" (owner round 2026-12-17, Session 3; D1; pictures 18, 19): THE "Move … to a step" window — one order (the order
 * page's ⋯, the row's ⋯) or many (the band's "Move N to a step…": the orders' chips first, each with its facts). As drawn: the five steps
 * in ONE row, each with its small word (the facts' own: "now: the facts"; on a phone one under the other), the grey "What changes", the
 * amber "What does NOT move" (each part with its real door at the right), Why? (needed), "Show this step to <customer>" (ticked), when the
 * facts take over again, and the act "→ Move to Shipped" / "→ Move 3 to Shipped". Keyboard: the steps are radios (arrows), Tab walks the
 * rest, ⌘ Enter acts (the shell's). Nothing but the step shown moves (the server's own rule).
 */
export interface StepWindowProps {
  readonly open: boolean
  readonly onClose: () => void
  /** One order (its version guards the press) or many (≤ 50, one group). */
  readonly orders: readonly StepOrder[]
  /** Many: the ticked rows that stay — those that cannot move, those over the 50. */
  readonly stays?: { readonly other: number; readonly later: number } | undefined
  /** The customers' names, each once (the tick names them). */
  readonly customers: readonly string[]
  /** The company's address prefix (`/w/<company>`): the doors of What does NOT move. */
  readonly prefix: string
  /** It moved: the host reads again and says these words. */
  readonly onDone: (words: string) => void
}

const CHANGE_ICON: Readonly<Record<ChangeLine['key'], LucideIcon>> = { shown: Hand, history: History, chat: MessageSquare }
const KEEP_ICON: Readonly<Record<KeepLine['key'], LucideIcon>> = { stock: Briefcase, work: Archive, shipments: Truck, ddt: FileText, money: Receipt }

export function StepWindow({ open, onClose, orders, stays, customers, prefix, onDone }: StepWindowProps) {
  const t = useT('orders')
  const locale = useLocale() === 'it' ? 'it' : 'en'
  const api = useOfficeApi()
  const [step, setStep] = useStateOf<HandStep | null>([open], null)
  const [reason, setReason] = useStateOf([open], '')
  const [show, setShow] = useStateOf([open], true)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (open) setProblem(null)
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
      setProblem(failedWordsOf(error, 'stepByHand.failed', locale, say))
    } finally {
      setBusy(false)
    }
  }
  const note = (card: (typeof cards)[number]) => (card.facts ? t('stepByHand.nowFacts') : card.shown ? t('stepByHand.nowShown') : null)
  return (
    <WindowShell
      open={open}
      onClose={onClose}
      icon={null}
      width={one ? 760 : 800}
      title={one ? t('stepByHand.title', { number: one.number }) : t('stepByHand.titleMany', { count })}
      subtitle={windowLineOf(orders, customers, say)}
      act={{ words: sayText(actWordsOf(step, count), say), icon: <ArrowRight size={16} aria-hidden />, onAct: () => void run(), held: held ? sayText(held, say) : null, busy }}
    >
      <div className="fw-step">
        {!one && (
          <ul className="fw-step-orders" aria-label={t('stepByHand.titleMany', { count })}>
            {orders.map((order) => (
              <li key={order.id}>
                <span className="fw-step-order-pic" aria-hidden="true">
                  {order.picture ?? <Shirt size={16} />}
                </span>
                <span>
                  <b>{order.number}</b>
                  <small>{t('stepByHand.factsChip', { step: t(factsKey(order.status)) })}</small>
                </span>
              </li>
            ))}
          </ul>
        )}
        {staysOf(stays).map((words) => (
          <p key={words.key} className="fw-step-note">
            <Info size={14} aria-hidden /> {sayText(words, say)}
          </p>
        ))}
        <fieldset className="fw-step-pick">
          <legend className="fw-step-label">{t('stepByHand.pick')}</legend>
          <div className="fw-step-cards">
            {cards.map((card) => (
              <RadioCard
                key={card.step}
                className="fw-step-card"
                name="fw-step-pick"
                value={card.step}
                checked={step === card.step}
                selected={step === card.step}
                disabled={card.held !== null}
                onChange={() => setStep(card.step)}
                title={t(stepKey(card.step))}
                description={
                  <>
                    {t(stepSmallKey(card.step))}
                    {note(card) ? (
                      <Pill tone="info" title={card.held ?? undefined}>
                        {note(card)}
                      </Pill>
                    ) : null}
                    {card.held ? <span className="nds-vh">{card.held}</span> : null}
                  </>
                }
              />
            ))}
          </div>
        </fieldset>
        <section className="fw-step-box">
          <h3 className="fw-step-box-h">
            <Check size={16} aria-hidden /> {one ? t('stepByHand.changes') : t('stepByHand.changesMany')}
          </h3>
          <ul className="fw-step-list">
            {changesOf(step, count).map((line) => {
              const Icon = CHANGE_ICON[line.key]
              return (
                <li key={line.key}>
                  <Icon size={14} aria-hidden />
                  <span>
                    {t(line.words)}
                    {line.step ? step ? <b>{sayText(line.step, say)}</b> : <span className="fw-step-unpicked">{sayText(line.step, say)}</span> : null}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
        <section className="fw-step-box is-kept">
          <h3 className="fw-step-box-h">
            <TriangleAlert size={16} aria-hidden /> {t('stepByHand.keeps')}
          </h3>
          <ul className="fw-step-list">
            {keepsOf(prefix).map((line) => {
              const Icon = KEEP_ICON[line.key]
              return (
                <li key={line.key}>
                  <Icon size={14} aria-hidden />
                  <span>{t(`stepByHand.keep.${line.key}`)}</span>
                  <Link className="fw-step-door" href={line.door.href}>
                    {t(line.door.words)}
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
        <Field
          label={
            <>
              {t('stepByHand.why')} <span className="fw-step-needed">{t('stepByHand.needed')}</span>
            </>
          }
        >
          <Textarea rows={2} honourRows className="fw-step-why" maxLength={STEP_SET_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <Checkbox
          className="fw-step-tick"
          checked={show}
          onChange={(event) => setShow(event.target.checked)}
          label={
            <>
              <b>{sayText(showWordsOf(customers), say)}</b>
              <small>{sayText(showHintOf(step, show), say)}</small>
            </>
          }
        />
        <p className="fw-step-note">
          <Info size={14} aria-hidden /> {t(noteKeyOf(step))}
        </p>
        {problem ? <Banner tone="danger" title={problem} /> : null}
      </div>
    </WindowShell>
  )
}
