'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { MessageCircleReply } from 'lucide-react'
import { ANSWER_WAYS, THEIR_ANSWER_LIMITS, THEIR_ANSWERS, type AnswerWay, type TheirAnswer } from '@nexus/factory-domain/sales/quotes/their-answer'
import { Banner, Field } from '@nexus/ui/components'
import { Checkbox, Input, SegmentedControl, Skeleton } from '@nexus/ui/primitives'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { DateField, Textarea } from '../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { readTheirAnswer, writeTheirAnswer, type QuoteDetail, type TheirAnswerAsk } from '../api'
import { writeProblem } from '../problems'

export interface TheirAnswerForm {
  readonly answer: TheirAnswer | null
  readonly way: AnswerWay | null
  readonly name: string
  readonly on: string
  /** A garment made to a private person's measure: they accepted that it does not come back. */
  readonly keeps: boolean
  readonly reason: string
}

/** What is still missing, as the button says it; null: it can be written down. */
export function answerHeld(form: TheirAnswerForm, ask: Pick<TheirAnswerAsk, 'noWithdrawal' | 'mayYes' | 'yesWays'>): string | null {
  if (form.answer === null) return 'theirAnswer.held.answer'
  if (form.answer === 'ACCEPTED' && !ask.mayYes) return 'theirAnswer.held.mayYes'
  if (form.way === null || !waysOffered(form.answer, ask).includes(form.way)) return 'theirAnswer.held.way'
  if (form.name.trim() === '') return 'theirAnswer.held.name'
  if (form.on === '') return 'theirAnswer.held.on'
  if (form.answer === 'ACCEPTED' && ask.noWithdrawal && !form.keeps) return 'theirAnswer.held.keeps'
  return null
}

/** The offer's last day, when it is over: a yes counts only when they said it by then, so the day is asked and never put in for them. */
export const endedOn = (ask: Pick<TheirAnswerAsk, 'validUntil' | 'today'>): string | null => (ask.validUntil !== null && ask.validUntil < ask.today ? ask.validUntil : null)

export const waysOffered = (answer: TheirAnswer | null, ask: Pick<TheirAnswerAsk, 'yesWays'>): readonly AnswerWay[] => (answer === 'ACCEPTED' ? ask.yesWays : ANSWER_WAYS)

/**
 * "They answered…" on a sent offer: the customer called, wrote or signed, and somebody of the office writes it down. A yes makes the order, as the
 * yes of their own link does; it cannot be taken back, and the window says so before the press.
 */
export function useTheirAnswer(api: ApiClient, quoteOf: () => QuoteDetail | null, onDone: (quote: QuoteDetail, answer: TheirAnswer) => void): { readonly open: () => void; readonly window: ReactNode } {
  const t = useT('sales')
  const locale = useLocale()
  const [quote, setQuote] = useState<QuoteDetail | null>(null)
  const [ask, setAsk] = useState<TheirAnswerAsk | null>(null)
  const [form, setForm] = useState<TheirAnswerForm | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const key = useRef('')
  const said = (error: unknown): string => (isApiError(error) && ['invalid', 'conflict', 'forbidden'].includes(error.kind) ? error.message : t(writeProblem(error).key))

  const open = useCallback(() => {
    const now = quoteOf()
    if (!now) return
    setQuote(now)
    setAsk(null)
    setForm(null)
    setProblem(null)
    readTheirAnswer(api, now.id).then(
      (read) => {
        setAsk(read)
        setForm({ answer: null, way: null, name: read.name ?? '', on: endedOn(read) ? '' : read.today, keeps: false, reason: '' })
      },
      (error: unknown) => setProblem(said(error)),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, quoteOf])

  const change = (patch: Partial<TheirAnswerForm>) => {
    key.current = ''
    setProblem(null)
    setForm((now) => (now ? { ...now, ...patch } : now))
  }
  const send = async () => {
    if (busy || !quote || !ask || !form || form.answer === null || form.way === null || answerHeld(form, ask)) return
    setBusy(true)
    setProblem(null)
    // The same press again after a lost answer is the same act.
    key.current ||= newIdempotencyKey()
    try {
      const next = await writeTheirAnswer(
        api,
        quote,
        {
          versionId: ask.versionId,
          answer: form.answer,
          way: form.way,
          name: form.name.trim(),
          on: form.on,
          ...(form.answer === 'ACCEPTED' && ask.noWithdrawal ? { noWithdrawalAccepted: form.keeps } : {}),
          ...(form.answer === 'DECLINED' && form.reason.trim() ? { reason: form.reason.trim() } : {}),
        },
        key.current,
      )
      setQuote(null)
      onDone(next, form.answer)
    } catch (error) {
      setProblem(said(error))
    } finally {
      setBusy(false)
    }
  }

  if (!quote) return { open, window: null }
  const customer = quote.party.legalName
  const held = !ask || !form ? t('held.busy') : answerHeld(form, ask)
  const options = (values: readonly string[], words: string) => values.map((value) => ({ value, label: t(`theirAnswer.${words}.${value}`) }))
  return {
    open,
    window: (
      <WindowShell
        open
        onClose={() => (busy ? undefined : setQuote(null))}
        closeHeld={busy ? t('held.busy') : null}
        icon={MessageCircleReply}
        tone="blue"
        title={t('theirAnswer.title', { customer })}
        subtitle={t('theirAnswer.of', { number: quote.number, revision: ask?.revision ?? quote.currentRevision })}
        act={{ words: t(form?.answer ? (form.answer === 'DECLINED' ? 'theirAnswer.goNo' : 'theirAnswer.goYes') : 'theirAnswer.go'), onAct: () => void send(), held: held && ask && form ? t(held) : held, busy }}
        above={form?.answer ? <p className="fw-stop-lead">{form.answer === 'DECLINED' ? t('theirAnswer.afterNo') : `${t(ask?.confirms ? 'theirAnswer.afterYes' : 'theirAnswer.afterYesTell')} ${t('theirAnswer.stays')}`}</p> : undefined}
      >
        {!ask || !form ? (
          problem ? null : <Skeleton height={160} />
        ) : (
          <>
            <Field label={t('theirAnswer.what', { customer })} required>
              <SegmentedControl ariaLabel={t('theirAnswer.what', { customer })} wrap options={options(THEIR_ANSWERS, 'answer')} value={form.answer ?? ''} onChange={(value) => change({ answer: value as TheirAnswer })} />
            </Field>
            <Field label={t('theirAnswer.how')} required hint={form.answer === 'ACCEPTED' && ask.person ? t('theirAnswer.person') : undefined}>
              <SegmentedControl ariaLabel={t('theirAnswer.how')} wrap options={options(waysOffered(form.answer, ask), 'way')} value={form.way ?? ''} onChange={(value) => change({ way: value as AnswerWay })} />
            </Field>
            <Field label={t('theirAnswer.who')} required hint={t('theirAnswer.whoHint')}>
              <Input value={form.name} maxLength={THEIR_ANSWER_LIMITS.name} onChange={(event) => change({ name: event.target.value })} />
            </Field>
            <Field label={t('theirAnswer.when')} required hint={endedOn(ask) && form.answer !== 'DECLINED' ? t('theirAnswer.ended', { date: formatDate(endedOn(ask)!, { locale }) }) : undefined}>
              <DateField value={form.on} min={ask.sentOn} max={form.answer === 'DECLINED' ? ask.today : (endedOn(ask) ?? ask.today)} onChange={(value) => change({ on: value })} />
            </Field>
            {form.answer === 'ACCEPTED' && ask.noWithdrawal ? <Checkbox checked={form.keeps} onChange={(event) => change({ keeps: event.target.checked })} label={t('theirAnswer.keeps')} /> : null}
            {form.answer === 'DECLINED' ? (
              <Field label={t('theirAnswer.why')} hint={t('theirAnswer.whyHint')}>
                <Textarea rows={2} maxLength={THEIR_ANSWER_LIMITS.reason} value={form.reason} onChange={(event) => change({ reason: event.target.value })} />
              </Field>
            ) : null}
          </>
        )}
        {problem ? <Banner tone="danger" title={problem} /> : null}
      </WindowShell>
    ),
  }
}
