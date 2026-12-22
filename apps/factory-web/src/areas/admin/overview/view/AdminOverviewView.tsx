'use client'

import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { AdminMessages } from '../../shared/view/parts'
import { AttentionSection } from '../../security/view/AttentionSection'
import { madeCallsWords, type DepartmentTick } from '../fill'
import { doneCount, type OverviewViewModel, type PackagesOf, type Point, type SetupNotice } from '../model'
import { DepartmentsCard } from './DepartmentsCard'
import { LoginsDoor } from '../../../sales/customers/new-brand/view/LoginsDoor'
import { ReadyCard } from './ReadyCard'
import '../setup.css'

export type { OverviewViewModel } from '../model'

export interface OverviewActions {
  onRetry?: (point: Point) => void
  onFill?: () => void
  /** The customers of a company can ask for a package: on, and back. */
  onPackages?: (company: PackagesOf, on: boolean) => void
  onTick?: (tick: DepartmentTick, on: boolean) => void
  /** "What happens here?" of a department, and "Another one…". */
  onSay?: (tick: DepartmentTick) => void
  onAnother?: () => void
  onDismissNotice?: () => void
  /** B-W2a-36: Needs attention read again; Enter on a row opens its page. */
  onAttentionRetry?: () => void
  onOpen?: (href: string) => void
}

/** The words of this page: Admin's, its own (`factory-setup`), the departments window's (`products-route`) and the papers' (`admin-documents`). */
export const SETUP_NAMESPACES = ['factory-setup', 'products-route', 'admin-documents'] as const

/**
 * SCR-165 — Admin › All settings: "Get the factory ready" for a non-technical owner, two short lists with their real state and
 * "Fill in the usual things", beside it "Which departments do you have?", and under them what needs attention. It draws ONE view model
 * and fetches nothing (AdminOverview.tsx reads the API and holds the windows).
 */
export function AdminOverviewView({ model, actions, children }: { model: OverviewViewModel; actions?: OverviewActions; children?: ReactNode }) {
  return (
    <AdminMessages>
      <WithMessages namespaces={SETUP_NAMESPACES}>
        <Overview model={model} actions={actions} />
        {children}
      </WithMessages>
    </AdminMessages>
  )
}

function Overview({ model, actions }: { model: OverviewViewModel; actions?: OverviewActions }) {
  const t = useT('admin')
  const { done, total } = doneCount(model.lists)
  const allDone = done === total
  const [open, setOpen] = useState(model.showAll || !allDone)
  useEffect(() => setOpen(model.showAll || !allDone), [model.showAll, allDone])

  return (
    <div className="fw-adm">
      {model.notice && <NoticeLine notice={model.notice} onDismiss={actions?.onDismissNotice} onPackages={actions?.onPackages} />}
      <div className="fw-setup" data-one={model.departments === null || undefined}>
        <ReadyCard lists={model.lists} plan={model.plan} open={open} onShow={setOpen} onFill={actions?.onFill} onRetry={actions?.onRetry} onPackages={actions?.onPackages} />
        {model.departments && <DepartmentsCard rows={model.departments.rows} may={model.departments.may} busy={model.departments.busy} onTick={actions?.onTick} onSay={actions?.onSay} onAnother={actions?.onAnother} />}
      </div>
      {model.logins && <LoginsDoor prefix={model.prefix} mayMake={model.logins.mayMake} maySee={model.logins.maySee} />}
      {model.attention && <AttentionSection attention={model.attention} prefix={model.prefix} onRetry={actions?.onAttentionRetry} onOpen={actions?.onOpen} />}
      <p className="fw-adm-hint">{t('overview.later')}</p>
    </div>
  )
}

/** What a press did: what "Fill in" made in counts, the help buttons of each site by name, and what it left for somebody with the right, or a department act in words. */
function NoticeLine({ notice, onDismiss, onPackages }: { notice: SetupNotice; onDismiss?: () => void; onPackages?: OverviewActions['onPackages'] }) {
  const t = useT('factory-setup')
  const ta = useT('admin')
  const tr = useT('products-route')
  const locale = useLocale()
  if (notice.kind === 'problem') return <Banner tone="danger" title={ta(notice.key)} onDismiss={onDismiss} />
  if (notice.kind === 'said') return <Banner tone={notice.tone} title={tr(notice.key, notice.params)} onDismiss={onDismiss} />
  if (notice.kind === 'packages') {
    const undo = notice.on ? (
      <Button size="sm" variant="quiet" onClick={() => onPackages?.(notice, false)}>
        {t('packages.undo')}
      </Button>
    ) : undefined
    return <Banner tone="success" title={t(notice.on ? 'packages.on' : 'packages.off', { name: notice.name })} action={undo} onDismiss={onDismiss} />
  }
  const { made, helpCalls, left } = notice.answer
  const words = (Object.keys(made) as (keyof typeof made)[]).filter((part) => made[part] > 0).map((part) => t(`made.${part}`, { count: made[part] }))
  return (
    <Banner tone={left.length > 0 ? 'warning' : 'success'} title={words.length > 0 ? t('made.title', { list: words.join(' · ') }) : t('made.nothing')} onDismiss={onDismiss}>
      {helpCalls.length + left.length > 0 && (
        <div className="fw-setup-said">
          {helpCalls.map((site) => (
            <Fragment key={site.siteId}>
              {site.added.length > 0 && <p>{t('made.helpCallsAt', { name: site.name, calls: madeCallsWords(site.added, locale, t) })}</p>}
              {site.safetyOn && <p>{t('made.safetyOn', { name: site.name })}</p>}
            </Fragment>
          ))}
          {left.length > 0 && <p>{t('made.left', { list: left.map((part) => t(`fill.part.${part}`)).join(' · ') })}</p>}
        </div>
      )}
    </Banner>
  )
}
