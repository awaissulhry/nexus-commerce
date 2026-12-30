'use client'

import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Skeleton } from '@nexus/ui/primitives'
import { OVERRIDE_REASON } from '@nexus/factory-domain/core/overrides'
import { currencyPlaces, formatDate, formatMoney } from '../../../../../lib/i18n/format'
import { Textarea } from '../../../../../lib/i18n/ds-parts'
import { useLocale } from '../../../../../lib/i18n/provider'
import { sized } from '../../../../../lib/size'
import { UsualSizes } from '../../../../../lib/usual-sizes/UsualSizes'
import { StopAnswer } from '../../../../../lib/window-shell/view/StopAnswer'
import { useFlowWords } from '../../record/flow-words'
import { promiseHintOf } from '../confirm-model'
import type { ChoiceAsked, ConfirmLook, Question, SizeAsked } from '../look-api'
import { answered, choiceKey, choiceMade, linesElsewhereOf, openCount, PO_NUMBER, priceSaidOf, questionSaid, saidOnly, sizeKey, whoSaid, type ConfirmAnswers, type Pick } from '../questions'
import './confirm-questions.css'

const dayWords = (day: string, locale: 'it' | 'en'): string => formatDate(`${day.slice(0, 10)}T12:00:00Z`, { locale })

/** The day we promise beside the day the customer wants. The field starts filled in; empty, it says so and offers "No date yet". */
export function ConfirmDays({ promise, noDate, wanted, usual, problem, today, onPromise, onNoDate }: { readonly promise: string; readonly noDate: boolean; readonly wanted: string | null; readonly usual: ConfirmLook['usualDay']; readonly problem: string | null; readonly today: string; readonly onPromise?: (value: string) => void; readonly onNoDate?: (on: boolean) => void }) {
  const f = useFlowWords()
  const locale = useLocale()
  const hint = promiseHintOf(promise, wanted, usual)
  const said = noDate ? f('cf.noDateHint') : hint === 'cf.usual' && usual ? f(usual.of === 'CUSTOMER' ? 'cf.usualCustomer' : 'cf.usual', { days: usual.days, count: usual.orders }) : hint ? f(hint) : undefined
  return (
    <div className="fw-od-fields fw-od-two">
      <div>
        <Field label={f('cf.promised')} error={problem ?? undefined} hint={said}>
          <Input type="date" value={noDate ? '' : promise} min={today} disabled={noDate} onChange={(event) => onPromise?.(event.target.value)} aria-invalid={problem ? true : undefined} />
        </Field>
        {promise === '' || noDate ? <Checkbox checked={noDate} onChange={(event) => onNoDate?.(event.target.checked)} label={f('cf.noDate')} /> : null}
      </div>
      <Field label={f('cf.wanted')} hint={wanted && usual && !noDate && promise > wanted.slice(0, 10) ? f('cf.laterThanWanted') : undefined}>
        <span className="fw-od-cfwanted">{wanted ? dayWords(wanted, locale) : f('cf.wantedNone')}</span>
      </Field>
    </div>
  )
}

export interface QuestionsModel {
  /** null: being read. */
  readonly look: ConfirmLook | null
  readonly sizes: readonly SizeAsked[]
  /** A product wants a choice before it is made. */
  readonly choices?: readonly ChoiceAsked[] | undefined
  readonly questions: readonly Question[]
  readonly answers: ConfirmAnswers
  readonly customer: string | null
  /** What is still open of the order and stops nothing ("Leather, the lining"). */
  readonly stillOpen?: readonly string[]
  /** false: the customer's number is typed on the order itself, not here (only "Without it"). */
  readonly numberHere?: boolean
  /** The window makes an offer: it says nothing of an address, which the offer asks itself. */
  readonly offer?: boolean
}
export interface QuestionsActions {
  readonly onPick?: (asked: SizeAsked, pick: Pick) => void
  readonly onChoose?: (asked: ChoiceAsked, valueId: string) => void
  readonly onTick?: (code: string, on: boolean) => void
  readonly onWords?: (words: string) => void
  readonly onNumber?: (number: string) => void
  /** The factory's first size lists were made from here. */
  readonly onSizesMade?: () => void
}

/**
 * Everything the Confirm asks, where it stands, before the press: a size at its line, a tick for each normal stop, the words only where somebody
 * decides; then what is good to know and asks nothing. Nothing open: one line says that all is clear. Draws its model; reads and sends nothing.
 */
export function ConfirmQuestions({ model, actions }: { readonly model: QuestionsModel; readonly actions?: QuestionsActions }) {
  const f = useFlowWords()
  const locale = useLocale()
  const wordsIn = locale === 'it' ? 'it' : 'en'
  const { look, sizes, choices = [], questions, answers } = model
  const asked = sizes.length + choices.length + questions.length
  const open = openCount(sizes, questions, answers, choices)
  const priceLater = look?.notes.find((note) => note.code === 'PRICE_LATER') ?? null
  const who = priceLater ? whoSaid(priceLater.who, f) : null
  const yesLater = look?.notes.find((note) => note.code === 'YES_WHEN_PRICED') ?? null
  const measured = look?.notes.find((note) => note.code === 'BECOMES_MEASURED')?.seqs ?? []
  const waits = (look?.notes ?? []).filter((note) => note.code !== 'PRICE_LATER' && note.code !== 'YES_WHEN_PRICED' && note.code !== 'BECOMES_MEASURED')
  const priceSaid = priceSaidOf(look)
  const elsewhere = linesElsewhereOf(look)
  const stillOpen = model.stillOpen ?? []
  const known = saidOnly(look)
  return (
    <div className="fw-cf-asks" aria-busy={look === null || undefined}>
      {asked > 0 ? <p className="fw-stop-lead" role="status">{open === 0 ? f('cf.allAnswered') : f('cf.toAnswer', { count: open })}</p> : null}
      {/* A new factory has no size list, so no size is one of its own: they stand one press away. */}
      {actions?.onSizesMade && sizes.some((size) => size.sizes.length <= 1) ? <UsualSizes onMade={actions.onSizesMade} /> : null}
      {sizes.map((size) => {
        const pick = answers.picks[sizeKey(size)]
        const picked = typeof pick === 'object' ? pick.size : pick
        const choice = (key: string, words: string, value: Pick) => (
          <Button key={key} size="sm" variant={picked === key ? 'primary' : 'secondary'} aria-pressed={picked === key} onClick={() => actions?.onPick?.(size, value)}>
            {words}
          </Button>
        )
        return (
          <StopAnswer key={sizeKey(size)} done={pick !== undefined} title={f('cf.size.title', { line: size.seq })} words={f('cf.size.words', { words: size.words })}>
            {size.sizes.map((name) => choice(name, sized(name), { size: name }))}
            {choice('MADE_TO_MEASURE', f('cf.size.measured'), 'MADE_TO_MEASURE')}
            {choice('LATER', f('cf.size.later'), 'LATER')}
          </StopAnswer>
        )
      })}
      {choices.map((choice) => (
        <StopAnswer key={choiceKey(choice)} done={choiceMade(choice, answers)} title={f('cf.choice.title', { line: choice.seq, name: choice.group[wordsIn] })} words={f('cf.choice.words', { count: choice.atLeast })}>
          {choice.values.map((value) => {
            const on = (answers.chosen?.[choiceKey(choice)] ?? []).includes(value.id)
            return (
              <Button key={value.id} size="sm" variant={on ? 'primary' : 'secondary'} aria-pressed={on} onClick={() => actions?.onChoose?.(choice, value.id)}>
                {value.name[wordsIn]}
              </Button>
            )
          })}
        </StopAnswer>
      ))}
      {questions.map((question) => {
        const said = questionSaid(question, answers, f, locale, model.customer)
        const done = answered(question, answers)
        if (question.answer === 'STOP') {
          const deciders = whoSaid(question.who ?? [], f)
          const ask = deciders ? f('cf.stopAskWho', { who: deciders }) : f('cf.stopAsk')
          return <Banner key={question.code} tone="danger" title={said.title ?? said.words}>{said.title ? `${said.words} ${ask}` : ask}</Banner>
        }
        const number = question.code === PO_NUMBER
        return (
          <StopAnswer
            key={question.code}
            done={done}
            title={said.title ?? undefined}
            words={said.words}
            aside={number && model.numberHere !== false ? <Input className="fw-cf-number" value={answers.number} maxLength={100} placeholder={f('cf.q.PO_NUMBER_REQUIRED.field')} aria-label={f('cf.q.PO_NUMBER_REQUIRED.field')} onChange={(event) => actions?.onNumber?.(event.target.value)} /> : undefined}
            tick={
              question.answer === 'TICK'
                ? { words: f(TICK_WORDS[question.code] ?? 'cf.q.goOn'), checked: answers.ticks[question.code] === true && !(number && answers.number.trim() !== ''), disabled: number && answers.number.trim() !== '', onTick: (on) => actions?.onTick?.(question.code, on) }
                : undefined
            }
          />
        )
      })}
      {questions.some((question) => question.answer === 'WORDS') ? (
        <Field label={f('cf.q.why')} hint={f('cf.q.whyHint')}>
          <Textarea rows={2} maxLength={OVERRIDE_REASON.max} value={answers.words} onChange={(event) => actions?.onWords?.(event.target.value)} />
        </Field>
      ) : null}
      {look === null && asked === 0 ? <Skeleton height={56} /> : null}
      {look?.unread ? <Banner className="fw-stop" tone="warning" title={f('cf.notChecked.title')}>{f('cf.notChecked.words')}</Banner> : null}
      {priceSaid ? <PriceSaidNote said={priceSaid} customer={model.customer} /> : null}
      {look !== null && !look.unread && asked === 0 && look.held === null && look.newAddresses.length === 0 ? <Banner className="fw-stop" tone="success" title={f('cf.clear')}>{f(model.offer ? 'cf.clearOffer' : priceLater ? 'cf.clearNoPrice' : 'cf.clearWords')}</Banner> : null}
      {waits.map((wait) => {
        const names = whoSaid(wait.who, f)
        return (
          <Banner key={wait.code} className="fw-cf-note" tone="warning" title={f(`cf.willWait.${wait.code}`)}>
            {names ? f('cf.willWait.who', { who: names }) : f('cf.willWait.nobody')}
          </Banner>
        )
      })}
      {priceLater || stillOpen.length > 0 || known.length > 0 || elsewhere.length > 0 || measured.length > 0 ? <p className="fw-stop-lead">{f('cf.goodToKnow')}</p> : null}
      {measured.length > 0 ? <Banner className="fw-cf-note" tone="info" title={f('cf.becomesMeasured.title', { count: measured.length, seqs: measured.join(', ') })}>{f('cf.becomesMeasured.words')}</Banner> : null}
      {elsewhere.map((place) => (
        <Banner key={place.words} className="fw-cf-note" tone="info" title={f('cf.elsewhere', { count: place.seqs.length, seqs: place.seqs.join(', ') })}>
          {place.words}
        </Banner>
      ))}
      {priceLater ? <Banner className="fw-cf-note" tone="info" title={f('cf.price.title')}>{who ? f('cf.price.who', { who }) : f('cf.price.nobody')}</Banner> : null}
      {yesLater ? <Banner className="fw-cf-note" tone="info" title={f('cf.yesWhenPriced.title')}>{whoSaid(yesLater.who, f) ? f('cf.yesWhenPriced.who', { who: whoSaid(yesLater.who, f)! }) : f('cf.yesWhenPriced.nobody')}</Banner> : null}
      {known.map((question) => {
        const said = questionSaid(question, answers, f, locale, model.customer)
        return (
          <Banner key={question.code} className="fw-cf-note" tone="info" title={said.title ?? said.words}>
            {said.title ? said.words : null}
          </Banner>
        )
      })}
      {stillOpen.length > 0 ? <Banner className="fw-cf-note" tone="info" title={f('cf.stillOpen.title', { count: stillOpen.length })}>{`${stillOpen.join(' · ')}. ${f('cf.stillOpen.words')}`}</Banner> : null}
    </div>
  )
}

/** The words beside a stop's tick; any other: "Go on". */
const TICK_WORDS: Readonly<Record<string, string>> = { [PO_NUMBER]: 'cf.q.withoutIt', SIZES_TO_FOLLOW: 'cf.q.comesLater', ADDRESS_LATER: 'cf.q.comesLater', INVOICE_ADDRESS_LATER: 'cf.q.comesLater', ADDRESSES_LATER: 'cf.q.comesLater', SHIP_TO_ARCHIVED: 'cf.q.comesLater', MTM_AS_ORDER: 'cf.q.asOrder', OWN_DESIGN_COMPLETED: 'cf.q.addIt', STYLE_ARCHIVED: 'cf.q.addIt', COLOURWAY_NOT_ACTIVE: 'cf.q.addIt', SIZE_NOT_IN_RANGE: 'cf.q.addIt', SIZE_NOT_OFFERED: 'cf.q.addIt' }

const PRICES_SHOWN = 6
/** The price the press takes, and where it comes from: read before it, never taken silently. Who sees no prices reads where they come from. */
function PriceSaidNote({ said, customer }: { readonly said: NonNullable<ReturnType<typeof priceSaidOf>>; readonly customer: string | null }) {
  const f = useFlowWords()
  const locale = useLocale()
  const several = said.rows.length > 1
  return (
    <Banner className="fw-cf-note" tone="info" title={f('cf.cost.title')}>
      <ul className="fw-od-notes">
        {said.rows.slice(0, PRICES_SHOWN).map((row) => (
          <li key={`${row.from}:${row.price}`}>
            {several ? `${f('cf.cost.rows', { seqs: row.seqs.join(', '), count: row.seqs.length })}: ` : ''}
            {row.price === null ? f(`cf.cost.${row.from}`) : <><b>{f(said.withVat ? 'cf.cost.eachVat' : 'cf.cost.each', { price: formatMoney(Number(row.price), said.currency, locale) })}</b>, {f(`cf.cost.${row.from}`)}</>}
          </li>
        ))}
        {said.rows.length > PRICES_SHOWN ? <li>{f('cf.cost.more', { count: said.rows.length - PRICES_SHOWN })}</li> : null}
        {said.unread ? <li>{f('cf.cost.unread', { customer: customer ?? f('cf.cost.theCustomer') })}</li> : null}
        {said.deposit ? <li>{f('cf.cost.deposit', { amount: formatMoney(said.deposit / 10 ** currencyPlaces(said.currency), said.currency, locale) })}</li> : null}
      </ul>
    </Banner>
  )
}
