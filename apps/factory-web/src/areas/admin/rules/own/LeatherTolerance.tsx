'use client'

import { Field } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { getLeatherTolerance, putLeatherTolerance, type LeatherTolerance as Read } from '../../../production/settings/cutting/api'
import { NS } from '../model'
import { isPercent, plainNumber, typed } from './model'
import { OwnCard } from './OwnCard'
import { useOwnCard, type OwnCard as Card } from './use-own-card'

interface Draft {
  readonly percent: string
}

/** How much the measured leather may differ from the tannery's paper: kept by who buys. */
export function LeatherTolerance({ companyId }: { readonly companyId: string }) {
  const card = useOwnCard<Read, Draft>({
    load: (api) => getLeatherTolerance(api, companyId),
    draftOf: (read) => ({ percent: plainNumber(read.percent) }),
    write: (api, read, draft, key) => putLeatherTolerance(api, { companyId, percent: typed(draft.percent), ...(read.company ? { version: read.company.version } : {}) }, key),
  })
  return <LeatherToleranceView card={card} />
}

export function LeatherToleranceView({ card }: { readonly card: Card<Read, Draft> }) {
  const t = useT(NS)
  const f = useT('find')
  const { draft, read } = card
  const wrong = draft !== null && !isPercent(draft.percent)
  return (
    <OwnCard id="leather" ready={draft !== null} failed={card.failed} count={card.count} wrong={wrong} busy={card.busy} saved={card.saved} problem={card.problem} onSave={card.save} onDiscard={card.discard}>
      {draft && (
        <Field label={f('setting.leatherMore')} error={wrong ? t('own.wrong.percent') : undefined}>
          <Input inputMode="decimal" suffix="%" value={draft.percent} readOnly={!read?.mayChange} onChange={(event) => card.set({ percent: event.target.value })} />
        </Field>
      )}
    </OwnCard>
  )
}
