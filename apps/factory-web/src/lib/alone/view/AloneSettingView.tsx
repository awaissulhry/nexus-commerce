'use client'

import type { ReactNode } from 'react'
import { Card } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../i18n/provider'
import '../alone.css'

export interface AloneSettingModel {
  readonly on: { readonly since: string; readonly by: string | null } | null
  readonly offSince: string | null
  /** A second person could say yes now: it does nothing at the moment. */
  readonly others: boolean
  readonly busy: boolean
  readonly problem: boolean
}

/** One card on the company's page. View only. */
export function AloneSettingView({ model, onOff, offer = null }: { readonly model: AloneSettingModel; readonly onOff?: (() => void) | undefined; readonly offer?: ReactNode }) {
  const t = useT('alone')
  const { on } = model
  return (
    <Card header={t('company.title')} headingLevel={2} padded>
      <div className="fw-aln-card">
        {offer}
        {offer && !on ? null : <p>{t('rule')}</p>}
        <p>
          {on ? (on.by ? t('company.onSince', { date: on.since, name: on.by }) : t('company.onSinceNobody', { date: on.since })) : model.offSince ? t('company.offSince', { date: model.offSince }) : t('company.off')}
          {on && model.others ? ` ${t('company.others')}` : null}
        </p>
        {on && onOff ? (
          <Button size="sm" onClick={onOff} disabled={model.busy} aria-busy={model.busy || undefined}>
            {t('company.switchOff')}
          </Button>
        ) : null}
        {model.problem ? <p role="alert">{t('problem.lost')}</p> : null}
      </div>
    </Card>
  )
}
