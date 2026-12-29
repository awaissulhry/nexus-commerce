'use client'

import { useMemo } from 'react'
import { Banner, Card, Field } from '@nexus/ui/components'
import { Button, Input, Skeleton } from '@nexus/ui/primitives'
import { formatBareMoney } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { useTypedForm } from '../../../../../lib/typed-cell/use-typed-form'
import { parsePrice } from '../../../../../lib/typed-price'
import { money, type Phrase } from '../../../_shared/model'
import type { DifferencesMonth, Tolerance } from '../api'

export interface DifferencesModel {
  readonly value: Tolerance | null
  /** What was closed this month, by whom; null: not read yet, or not to be read. */
  readonly month?: DifferencesMonth | null
  readonly problem: string | null
  readonly busy: boolean
  readonly refused: Phrase | null
  readonly currency: string
}

/** Minor units of what was typed; null: nothing typed; undefined: not an amount with cents. */
export function minorOf(text: string): number | null | undefined {
  if (text.trim() === '') return null
  const value = parsePrice(text)
  if (value === null || !/^\d+(\.\d{1,2})?$/.test(value)) return undefined
  return Math.round(Number(value) * 100)
}

export function DifferencesView({ model, actions }: { model: DifferencesModel; actions?: { onRetry?: () => void; onSave?: (amount: number) => Promise<boolean> } }) {
  const t = useT('finance-setup')
  const f = useT('finance')
  const locale = useLocale()
  const now = model.value?.inForce.amount
  // The rule is read again when somebody changes it: what is typed and not saved stays, and Save says first what stands there now.
  const read = useMemo(() => ({ amount: now ? formatBareMoney(now / 100, locale) : '' }), [now, locale])
  const form = useTypedForm<{ readonly amount: string }>({
    read,
    same: (_, one, other) => (minorOf(one.amount) ?? 0) === (minorOf(other.amount) ?? 0) && (minorOf(one.amount) === undefined) === (minorOf(other.amount) === undefined),
    named: (_, says) => [t('differences.title'), says.amount],
    onSave: async (draft) => {
      const amount = minorOf(draft.amount)
      return amount !== undefined && ((await actions?.onSave?.(amount ?? 0)) ?? true)
    },
  })
  const text = form.draft?.amount ?? ''
  const typed = minorOf(text)
  const most = model.value?.most
  const tooMuch = typeof typed === 'number' && most !== undefined && typed > most
  // Empty is 0: nothing is closed this way, whatever the rule for all companies says.
  const wanted = typed === undefined || tooMuch ? undefined : (typed ?? 0)
  if (model.problem)
    return (
      <Card padded className="fw-fin-card">
        <h2 className="fw-fin-h2">{t('differences.title')}</h2>
        <Banner tone="danger" title={f(model.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{f('common.retry')}</Button>} />
      </Card>
    )
  if (!model.value)
    return (
      <Card padded className="fw-fin-card" aria-busy="true">
        <h2 className="fw-fin-h2">{t('differences.title')}</h2>
        <Skeleton height={36} />
      </Card>
    )
  const hidden = now === undefined
  const wrong = tooMuch ? t('differences.most', { amount: money(most!, model.currency, locale) }) : t('differences.problem')
  const held = model.busy ? f('held.busy') : wanted === undefined ? wrong : wanted === (now ?? 0) ? t('differences.same') : null
  return (
    <Card padded className="fw-fin-card">
      <h2 className="fw-fin-h2">{t('differences.title')}</h2>
      <p className="fw-fin-hint">{t('differences.explain')}</p>
      {model.refused && <Banner tone="danger" title={f(model.refused.key, model.refused.params)} />}
      {hidden ? (
        <p>{t('topics.line.differences.hidden')}</p>
      ) : model.value.mayChange ? (
        <form
          className="fw-fin-stack-tight"
          onSubmit={(event) => {
            event.preventDefault()
            if (!held) form.save()
          }}
        >
          <Field label={t('differences.upTo', { currency: model.currency })} hint={t('differences.empty')} error={wanted === undefined ? wrong : undefined}>
            <Input value={text} inputMode="decimal" onChange={(event) => form.setDraft({ amount: event.target.value })} />
          </Field>
          <span>
            <Button size="sm" type="submit" variant="primary" heldReason={held}>
              {t('differences.save')}
            </Button>
          </span>
        </form>
      ) : (
        <>
          <p>{now ? t('topics.line.differences.upTo', { amount: money(now, model.currency, locale) }) : t('topics.line.differences.none')}</p>
          <p className="fw-fin-hint">{t('differences.owner')}</p>
        </>
      )}
      {model.value.inForce.source === 'TENANT' && <p className="fw-fin-hint">{t('differences.fromAll')}</p>}
      {model.month && (
        <>
          <h3 className="fw-fin-h3">{t('differences.month.title')}</h3>
          {model.month.people.length === 0 ? (
            <p className="fw-fin-hint">{t('differences.month.none')}</p>
          ) : (
            <ul className="fw-fin-list">
              {model.month.people.map((row) => (
                <li key={row.person.id}>
                  {[
                    row.person.name ?? t('differences.month.app'),
                    t('differences.month.times', { count: row.count }),
                    ...(row.sums ?? []).flatMap((sum) => [...(sum.short > 0 ? [t('differences.month.short', { amount: money(sum.short, sum.currency, locale) })] : []), ...(sum.over > 0 ? [t('differences.month.over', { amount: money(sum.over, sum.currency, locale) })] : [])]),
                  ].join(' · ')}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  )
}
