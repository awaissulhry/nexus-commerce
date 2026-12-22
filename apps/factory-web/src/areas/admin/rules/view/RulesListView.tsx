'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, History, Lock, Search } from 'lucide-react'
import { Banner, Card, Disclosure, Tabs } from '@nexus/ui/components'
import { Button, FilterChip, Input, Pill, Select, Skeleton } from '@nexus/ui/primitives'
import type { RuleTab } from '@nexus/factory-domain/org/rules'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { PageBand } from '../../../people/structure/parts/PageBand'
import { ALWAYS, answersOf, dayOf, NS, shownOf, tabsOf, type RuleRow, type Show } from '../model'
import '../rules.css'

/**
 * Settings › Rules: every rule as a question with its answer now, the usual one, and who changed it. Five tabs, "Changed by us" and
 * "Find a rule…" over all of them. "Change…" opens the card the rule is changed on today. It draws one model and fetches nothing.
 */
export interface RulesListModel {
  readonly state: 'loading' | 'ready' | 'failed'
  readonly prefix: string
  readonly rows: readonly RuleRow[]
  readonly tab: RuleTab
  readonly show: Show
  readonly query: string
  /** The sites of the company, when there is more than one to choose from. */
  readonly sites: readonly { readonly id: string; readonly name: string }[]
  readonly siteId: string | null
  readonly mayAudit: boolean
  /** The page Settings is in this person's menu: the way back to it. */
  readonly maySettings: boolean
  /** The technician's rules unfolded (else folded until pressed). */
  readonly technical?: boolean
}

export interface RulesListActions {
  readonly onTab?: (tab: RuleTab) => void
  readonly onShow?: (show: Show) => void
  readonly onQuery?: (query: string) => void
  readonly onSite?: (siteId: string) => void
  readonly onChange?: (row: RuleRow) => void
  readonly onRetry?: () => void
}

export function RulesListView({ model, actions }: { model: RulesListModel; actions?: RulesListActions }) {
  return (
    <WithMessages namespaces={[NS, 'find']}>
      <Rules model={model} actions={actions} />
    </WithMessages>
  )
}

function Rules({ model, actions }: { model: RulesListModel; actions?: RulesListActions }) {
  const t = useT(NS)
  const f = useT('find')
  const { rows, query, show, prefix } = model
  const searching = query.trim() !== ''
  const everywhere = searching || show === 'changed'
  const tabs = tabsOf(rows)
  const tab = tabs.some((entry) => entry.id === model.tab) ? model.tab : (tabs[0]?.id ?? model.tab)
  const shown = shownOf(rows, { tab, show, query }, f)
  const changed = rows.filter((row) => row.changed).length
  const nothing = shown.groups.length === 0 && shown.technical.length === 0
  return (
    <div className="fw-rul">
      <PageBand
        title={t('title')}
        inPage
        back={model.maySettings ? <Link href={`${prefix}/admin`}>{t('back')}</Link> : undefined}
        actions={
          model.mayAudit ? (
            <Button size="sm" asChild>
              <Link href={`${prefix}/admin/audit`}>
                <History size={14} aria-hidden /> {t('who')}
              </Link>
            </Button>
          ) : undefined
        }
      />
      <Card className="fw-rul-card">
        {tabs.length > 1 && <Tabs ariaLabel={t('tabs')} overflow="scroll" active={everywhere ? '' : tab} tabs={tabs.map((entry) => ({ id: entry.id, label: t(`tab.${entry.id}`), count: entry.count }))} onChange={(id) => actions?.onTab?.(id as RuleTab)} />}
        <div className="fw-rul-tools">
          <span className="fw-rul-show" role="group" aria-label={t('show')}>
            <FilterChip size="md" pressed={show === 'all'} count={rows.length} onClick={() => actions?.onShow?.('all')}>
              {t('all')}
            </FilterChip>
            <FilterChip size="md" pressed={show === 'changed'} count={changed} onClick={() => actions?.onShow?.('changed')}>
              {t('changed')}
            </FilterChip>
          </span>
          {model.sites.length > 1 && (
            <Select size="sm" aria-label={t('site')} value={model.siteId ?? ''} onChange={(event) => actions?.onSite?.(event.target.value)}>
              {model.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </Select>
          )}
          <span className="fw-rul-find">
            <Input type="search" size="sm" value={query} aria-label={t('findLabel')} placeholder={t('find')} prefix={<Search size={14} aria-hidden />} onChange={(event) => actions?.onQuery?.(event.target.value)} />
          </span>
        </div>
        {model.state === 'failed' && (
          <Banner tone="danger" title={t('failed')} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('retry')}</Button>} />
        )}
        {model.state === 'loading' && rows.length === 0 && (
          <div className="fw-rul-wait" role="status" aria-label={t('loading')}>
            <Skeleton height={44} />
            <Skeleton height={44} />
            <Skeleton height={44} />
          </div>
        )}
        {model.state === 'ready' && nothing && <p className="fw-rul-none">{t(rows.length === 0 ? 'nothing.yours' : searching ? 'nothing.found' : 'nothing.changed')}</p>}
        {!nothing && (
          <table className="fw-rul-table">
            <thead>
              <tr>
                <th scope="col">{t('col.question')}</th>
                <th scope="col">{t('col.now')}</th>
                <th scope="col">{t('col.usual')}</th>
                <th scope="col">{t('col.changed')}</th>
                <th scope="col">
                  <span className="nds-vh">{t('col.act')}</span>
                </th>
              </tr>
            </thead>
            {shown.groups.map((group) => (
              <Group key={group.key} name={t(group.key)} rows={group.rows} counted={show !== 'changed'} onChange={actions?.onChange} />
            ))}
          </table>
        )}
        {shown.technical.length > 0 && (
          <Disclosure
            key={tab}
            className="fw-rul-tech"
            open={model.technical}
            summary={
              <>
                <strong>{t('technician')}</strong> · {t('technicianBody', { count: shown.technical.length })}
              </>
            }
          >
            <table className="fw-rul-table is-more" aria-label={t('technician')}>
              <Group rows={shown.technical} onChange={actions?.onChange} />
            </table>
          </Disclosure>
        )}
        {!everywhere && tab === 'papers' && (
          <p className="fw-rul-also">
            <Link href={`${prefix}/compliance/settings?tab=gates`}>
              {t('also')} <ArrowRight size={14} aria-hidden />
            </Link>
          </p>
        )}
      </Card>
      {rows.length > 0 && !everywhere && (
        <Card padded className="fw-rul-always">
          <h2>
            <Lock size={14} aria-hidden /> {t('always.title')} <span>{t('always.body')}</span>
          </h2>
          <ul>
            {ALWAYS.map((id) => (
              <li key={id}>{t(`always.${id}`)}</li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

function Group({ name, rows, counted = true, onChange }: { name?: string; rows: readonly RuleRow[]; /** Say how many of them are changed (not where all are). */ counted?: boolean; onChange?: (row: RuleRow) => void }): ReactNode {
  const t = useT(NS)
  const changed = rows.filter((row) => row.changed).length
  return (
    <tbody>
      {name && (
        <tr className="fw-rul-group">
          <th scope="rowgroup" colSpan={5}>
            {name}{' '}
            <span>
              · {t('groupLine', { count: rows.length })}
              {counted && changed > 0 ? `, ${t('groupChanged', { count: changed })}` : ''}
            </span>
          </th>
        </tr>
      )}
      {rows.map((row) => (
        <Rule key={row.id} row={row} onChange={onChange} />
      ))}
    </tbody>
  )
}

function Rule({ row, onChange }: { row: RuleRow; onChange?: (row: RuleRow) => void }) {
  const t = useT(NS)
  const f = useT('find')
  const locale = useLocale()
  const question = f(`setting.${row.id}`)
  const { now, usual } = answersOf(row, t, locale)
  return (
    <tr data-changed={row.changed || undefined}>
      <th scope="row">{question}</th>
      <td data-label={t('col.now')} className="fw-rul-now">
        {now}
      </td>
      <td data-label={t('col.usual')}>{usual}</td>
      <td data-label={t('col.changed')}>
        {row.changed ? (
          <span className="fw-rul-who">
            <Pill tone="info">{t('isChanged')}</Pill>
            <span>{row.changedAt ? (row.changedBy ? t('by', { name: row.changedBy.name, day: dayOf(row.changedAt, locale) }) : dayOf(row.changedAt, locale)) : t('someone')}</span>
          </span>
        ) : (
          t('never')
        )}
      </td>
      <td className="fw-rul-act">
        <Button size="sm" onClick={() => onChange?.(row)} aria-label={t(row.mayChange ? 'changeOf' : 'lookOf', { question })}>
          {t(row.mayChange ? 'change' : 'look')}
        </Button>
      </td>
    </tr>
  )
}
