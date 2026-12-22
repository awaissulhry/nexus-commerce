'use client'

import { Field } from '@nexus/ui/components'
import { Input, Select } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeSession } from '../../../../lib/session/context'
import { NS } from '../model'
import { readCutoffs, saveCutoffs, UNTIL, type CutoffsRead, type Until } from './api'
import { cutoffsDraft, cutoffsOf, cutoffsProblems, type CutoffsDraft } from './model'
import { OwnCard } from './OwnCard'
import { useOwnCard, type OwnCard as Card } from './use-own-card'

/** Until when a customer cancels or changes an order from the portal, and what a cancelled order costs them. */
export function OrderCutoffs({ companyId }: { readonly companyId: string }) {
  const may = useOfficeSession().permissions.includes('sales.settings.manage')
  const card = useOwnCard<CutoffsRead, CutoffsDraft>({ load: (api) => readCutoffs(api, companyId), draftOf: cutoffsDraft, write: (api, read, draft, key) => saveCutoffs(api, companyId, read, cutoffsOf(draft), key) })
  return <OrderCutoffsView card={card} may={may} />
}

export function OrderCutoffsView({ card, may }: { readonly card: Card<CutoffsRead, CutoffsDraft>; readonly may: boolean }) {
  const t = useT(NS)
  const f = useT('find')
  const { draft, read } = card
  const problems = draft ? cutoffsProblems(draft) : {}
  const until = (field: 'cancel' | 'change', rule: 'cancelUntil' | 'changeUntil') => (
    <Field label={f(`setting.${rule}`)}>
      <Select value={draft![field]} disabled={!may} onChange={(event) => card.set({ [field]: event.target.value as Until | '' })}>
        <option value="">{t('own.none')}</option>
        {UNTIL.map((status) => (
          <option key={status} value={status}>
            {t(`is.${rule}.${status}`)}
          </option>
        ))}
      </Select>
    </Field>
  )
  return (
    <OwnCard id="cutoffs" ready={draft !== null} failed={card.failed} note={read && read.source !== 'COMPANY' ? t('own.cutoffs.followed') : undefined} before={read && read.row === null ? t('own.cutoffs.leaves') : undefined} count={card.count} wrong={Object.keys(problems).length > 0} busy={card.busy} saved={card.saved} problem={card.problem} onSave={card.save} onDiscard={card.discard}>
      {draft && (
        <>
          {until('cancel', 'cancelUntil')}
          <Field label={f('setting.cancelDays')} error={problems.days ? t(problems.days) : undefined}>
            <Input inputMode="numeric" suffix={t('own.days')} value={draft.days} placeholder={t('own.none')} readOnly={!may} onChange={(event) => card.set({ days: event.target.value })} />
          </Field>
          <Field label={f('setting.cancelFee')} error={problems.fee ? t(problems.fee) : undefined}>
            <Input inputMode="decimal" suffix="%" value={draft.fee} placeholder={t('none.cancelFee')} readOnly={!may} onChange={(event) => card.set({ fee: event.target.value })} />
          </Field>
          {until('change', 'changeUntil')}
        </>
      )}
    </OwnCard>
  )
}
