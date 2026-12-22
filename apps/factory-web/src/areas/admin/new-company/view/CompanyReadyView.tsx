'use client'

import Link from 'next/link'
import { ArrowRight, Check, Factory, TriangleAlert, Undo2, Users } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Pill, Skeleton } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { CompanyStart, MadeCompany } from '../api'
import { NS, type StartRow } from '../model'
import '../../settings/settings.css'
import '../new-company.css'

/** The window after the press: what was made, and what the company still needs, each with the button that repairs it. */
export interface CompanyReadyModel {
  readonly open: boolean
  readonly made: MadeCompany
  /** Null: being read. */
  readonly start: CompanyStart | null
  readonly rows: readonly StartRow[]
  readonly failed: boolean
  readonly undoing: boolean
  readonly problem: string | null
  /** The person may give a task: "Put it on Otto’s Today". */
  readonly mayAsk?: boolean
  /** What was put on somebody's Today from this window. */
  readonly asked?: ReadonlySet<StartRow['id']>
  /** Of these: put there by somebody else, so this person cannot take it back. */
  readonly notMine?: ReadonlySet<StartRow['id']>
  readonly asking?: boolean
}
export interface CompanyReadyActions {
  readonly onAsk?: (row: StartRow) => void
  readonly onTakeBack?: (row: StartRow) => void
  readonly onClose?: () => void
  readonly onGo?: () => void
  readonly onUndo?: () => void
  readonly onBank?: () => void
}

const ICON = { ok: Check, warn: TriangleAlert, people: Users } as const

export function CompanyReadyView({ model, actions }: { readonly model: CompanyReadyModel; readonly actions?: CompanyReadyActions }) {
  const t = useT(NS)
  const locale = useLocale()
  const { made, start, rows } = model
  const { name } = made.company
  const list = [
    t('made.site'),
    ...(made.made.numbers > 0 ? [t('made.numbers', { count: made.made.numbers })] : []),
    ...(made.made.departments > 0 ? [t('made.departments', { count: made.made.departments })] : []),
    ...(made.made.places > 0 ? [t('made.places', { count: made.made.places })] : []),
    ...(made.made.helpCalls > 0 ? [t('made.helpCalls', { count: made.made.helpCalls })] : []),
    ...(made.looksOf ? [t('made.looks', { name: made.looksOf })] : []),
  ]
  const unseen = start?.unseen ?? []
  const listOf = (names: readonly string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names)
  const takes = start?.takesOrders ?? !made.left.includes('numbers')
  return (
    <WindowShell
      open={model.open}
      onClose={() => actions?.onClose?.()}
      icon={Factory}
      tone={takes ? 'emerald' : 'orange'}
      title={t(takes ? 'ready.title' : 'ready.titleNot', { name })}
      subtitle={start === null || model.failed ? undefined : t(rows.length > 0 ? 'ready.sub' : unseen.length > 0 ? 'ready.subSeen' : 'ready.subAll')}
      width={760}
      more={
        <Button size="sm" variant="quiet" onClick={() => actions?.onUndo?.()} heldReason={model.undoing ? t('ready.reading') : null}>
          <Undo2 size={14} aria-hidden /> {t('ready.undo')}
        </Button>
      }
      // The company is made: the way out says Close, never Cancel.
      act={null}
      beside={
        <Button variant="primary" onClick={() => actions?.onGo?.()}>
          {t('ready.go', { name })} <ArrowRight size={14} aria-hidden />
        </Button>
      }
    >
      <div className="fw-nc">
        {model.problem && <Banner tone="danger" title={t(model.problem)} />}
        <div>
          <Pill tone={takes ? 'success' : 'warning'}>{t(takes ? 'ready.orders' : 'ready.noOrders')}</Pill>
        </div>
        <ul className="fw-nc-ready">
          <li className="fw-set-row is-ok">
            <Check size={18} aria-hidden className="fw-set-row-icon" />
            <span className="fw-set-row-body">
              <span className="fw-set-row-name">{t('ready.made')}</span>
              <span className="fw-set-row-detail">{list.join(' · ')}</span>
            </span>
          </li>
          {rows.map((row) => {
            const Icon = ICON[row.state]
            const title = t(`row.${row.id}.title`)
            const asked = model.asked?.has(row.id) ?? false
            const label = row.action ? (
              <>
                {t(row.action.key)}
                <span className="nds-vh"> {title}</span>
              </>
            ) : null
            return (
              <li key={row.id} className={`fw-set-row is-${row.state === 'people' ? 'plain' : row.state}`}>
                <Icon size={18} aria-hidden className="fw-set-row-icon" />
                <span className="fw-set-row-body">
                  <span className="fw-set-row-name">{title}</span>
                  <span className="fw-set-row-detail">{t(row.detail, { name, names: listOf(row.names ?? []), fields: (row.fields ?? []).map((field) => t(`missing.${field}`)).join(', ') })}</span>
                  {row.who && <span className="fw-set-row-detail">{t(asked ? 'who.asked' : 'who.can', { name: row.who[0]!.name, names: new Intl.ListFormat(locale, { type: 'disjunction' }).format(row.who.map((person) => person.name)) })}</span>}
                </span>
                {row.who && model.mayAsk && !model.notMine?.has(row.id) && (
                  <Button size="sm" variant={asked ? 'quiet' : undefined} heldReason={model.asking ? t('ready.reading') : null} onClick={() => (asked ? actions?.onTakeBack?.(row) : actions?.onAsk?.(row))}>
                    {t(asked ? 'act.takeBack' : 'act.ask', { name: row.who[0]!.name })}
                    <span className="nds-vh"> {title}</span>
                  </Button>
                )}
                {row.action &&
                  ('href' in row.action ? (
                    <Button size="sm" asChild>
                      <Link href={row.action.href}>{label}</Link>
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => actions?.onBank?.()}>
                      {label}
                    </Button>
                  ))}
              </li>
            )
          })}
        </ul>
        {unseen.length > 0 && <p className="fw-nc-unseen">{t('unseen.line', { count: unseen.length, things: listOf(unseen.map((thing) => t(`unseen.thing.${thing}`))) })}</p>}
        {start === null && !model.failed && (
          <div aria-busy="true" aria-label={t('ready.reading')}>
            <Skeleton height={120} />
          </div>
        )}
        {model.failed && <Banner tone="warning" title={t('ready.failed')} />}
      </div>
    </WindowShell>
  )
}
