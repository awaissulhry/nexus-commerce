'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Banknote, Mail, MoreHorizontal, Package, Pause, Play, RefreshCw, Truck, type LucideIcon } from 'lucide-react'
import { Banner, Card, Menu, SummaryTable, Tabs } from '@nexus/ui/components'
import { Button, Pill, Skeleton, Tag } from '@nexus/ui/primitives'
import { formatDateTime, formatTime } from '../../../../../lib/i18n/format'
import type { Translate } from '../../../../../lib/i18n/messages'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { TabLink } from '../../../../../lib/tab-link/TabLink'
import type { WindowTone } from '../../../../../lib/window-shell/model'
import '../../../../../lib/department/department.css'
import '../../../../../lib/dept-solid/dept-solid.css'
import '../../../../../lib/window-shell/window-tile.css'
import type { MailboxState } from '../api'
import { NS, serviceWord, type Line, type LineAct, type View } from '../model'
import { pageDayOf } from '../../../../../lib/i18n/clock'
import '../home.css'

/**
 * Connections: one line for each thing the factory needs from outside. Each says in words what does not work now, what to do until
 * then, and stands beside the button that repairs it. The technician's words (mode, calls, region, history) are one quiet link away.
 * Fetches nothing.
 */

export interface HomeModel {
  readonly view: View
  readonly now: string
  /** Null while they are read. */
  readonly lines: readonly Line[] | null
  readonly mail: MailboxState | null
  readonly problem: string | null
  /** Mails that did not go (30 days); null: not for this reader. */
  readonly notSent: number | null
  /** The number is known; before that no "0" is claimed. */
  readonly notSentRead?: boolean
  readonly checking: boolean
  readonly busy: boolean
  readonly hrefOf: (view: View) => string
}

export interface HomeActions {
  readonly onAct?: (act: LineAct, line: Line) => void
  readonly onDisconnect?: () => void
  /** A new password for the same mailbox: what waits goes on. */
  readonly onNewKey?: () => void
  readonly onOther?: () => void
  readonly onTest?: () => void
  readonly onCheckAll?: () => void
  readonly onRetry?: () => void
}

const LOOK: Readonly<Record<Line['kind'], { readonly icon: LucideIcon; readonly tone: WindowTone }>> = {
  mail: { icon: Mail, tone: 'blue' },
  tax: { icon: Banknote, tone: 'orange' },
  carrier: { icon: Truck, tone: 'violet' },
  own: { icon: Package, tone: 'emerald' },
}

/** The time alone for today, else the day with it. */
export function timeOf(at: string, now: string, locale: 'it' | 'en'): string {
  return pageDayOf(at) === pageDayOf(now) ? formatTime(at, { locale }) : formatDateTime(at, { locale })
}

/** What a line says, in the reader's words. */
export function useLineWords(now: string, mail: MailboxState | null) {
  const t = useT(NS)
  const locale = useLocale()
  return (line: Line) => {
    const said = {
      count: line.count ?? 0,
      at: line.at ? timeOf(line.at, now, locale) : '',
      address: line.address ?? '',
      names: (line.names ?? []).map((name) => t(`own.${name}`)).join(' · '),
      service: mail?.mailbox ? t(`service.${serviceWord(mail.mailbox.service)}`) : '',
      why: line.problem ? t(`problem.${line.problem}.short`) : '',
    }
    return {
      title: t(`line.${line.kind}.title`),
      whose: line.companies ?? t(line.kind === 'own' ? 'line.own.whose' : 'line.everyCompany'),
      state: t(`line.${line.kind}.state.${line.state}`, said),
      what: t(`line.${line.kind}.what.${line.what}`, said),
      until: line.until === null ? '–' : t(`line.${line.kind}.until.${line.until}${line.until === 'byItself' && !line.at ? 'Soon' : ''}`, said),
    }
  }
}

function Service({ line, title, whose, mode }: { readonly line: Line; readonly title: string; readonly whose: string; /** The mailbox's, once it is connected. */ readonly mode: MailboxState['mode'] | null }) {
  const t = useT(NS)
  const look = LOOK[line.kind]
  return (
    <span className="fw-cnx-service">
      <span className={`fw-wtile fw-dept-tone-${look.tone}`} aria-hidden="true">
        <look.icon />
      </span>
      <span className="fw-cnx-cell">
        <b>{title}</b>
        <span className="fw-cnx-sub">{whose}</span>
        {mode && mode !== 'LIVE' && line.kind === 'mail' && (
          <span>
            <Tag>{t(`practice.${mode}`)}</Tag>
          </span>
        )}
      </span>
    </span>
  )
}

const ICON: Partial<Record<LineAct, LucideIcon>> = { pause: Pause, goOn: Play }

function Acts({ line, mail, busy, actions, t }: { readonly line: Line; readonly mail: MailboxState | null; readonly busy: boolean; readonly actions: HomeActions | undefined; readonly t: Translate }) {
  const mine = line.kind !== 'mail' || mail?.canManage === true
  if (!line.act) return null
  // Who may not connect it reads who can: no button that does nothing.
  if (!mine) return <span className="fw-cnx-sub">{t('line.mail.askOwner')}</span>
  const main = line.act === 'connect' || line.act === 'reconnect' || line.act === 'goOn'
  const Icon = ICON[line.act]
  return (
    <span className="fw-cnx-acts">
      <Button size="sm" variant={main && !(line.act === 'connect' && line.tone === 'success') ? 'primary' : 'secondary'} disabled={busy} onClick={() => actions?.onAct?.(line.act!, line)}>
        {Icon && <Icon size={14} aria-hidden />} {t(`act.${line.act}`)}
      </Button>
      {line.kind === 'mail' && mail?.mailbox && (
        <Menu
          align="right"
          label={<MoreHorizontal size={15} aria-hidden />}
          triggerProps={{ className: 'nds-btn sm', 'aria-label': t('act.more') }}
          items={[
            ...(mail.status === 'PAUSED' ? [] : [{ id: 'test', label: t('act.test'), onSelect: () => actions?.onTest?.() }]),
            { id: 'key', label: t('act.newKey'), description: t('act.newKeyHint'), onSelect: () => actions?.onNewKey?.() },
            { id: 'other', label: t('act.other'), description: t('act.otherHint'), onSelect: () => actions?.onOther?.() },
            { id: 'disconnect', label: t('act.disconnect'), tone: 'danger' as const, description: t('act.disconnectHint'), onSelect: () => actions?.onDisconnect?.() },
          ].filter((item) => !(mail.status === 'PAUSED' && (item.id === 'other' || item.id === 'key')))}
        />
      )}
    </span>
  )
}

export const Reading = () => (
  <div className="fw-cnx-reading" aria-busy="true">
    <Skeleton height={48} />
    <Skeleton height={48} />
    <Skeleton height={48} />
  </div>
)

export function Failed({ problem, onRetry }: { readonly problem: string; readonly onRetry?: (() => void) | undefined }) {
  const t = useT(NS)
  return (
    <Banner
      tone="danger"
      title={problem}
      action={
        <Button size="sm" onClick={() => onRetry?.()}>
          {t('again')}
        </Button>
      }
    />
  )
}

export function ConnectionsHomeView({ model, actions, children, below }: { readonly model: HomeModel; readonly actions?: HomeActions; /** The body of the other tabs. */ readonly children?: ReactNode; /** Under the list: the mail card. */ readonly below?: ReactNode }) {
  const t = useT(NS)
  const words = useLineWords(model.now, model.mail)
  const { view, lines } = model
  const tabs = [
    { id: 'connections', label: t('tab.connections'), count: lines?.length ?? null, href: model.hrefOf('connections') },
    ...(model.notSent === null ? [] : [{ id: 'not-sent', label: t('tab.notSent'), ...(model.notSentRead === false ? {} : { count: model.notSent }), href: model.hrefOf('not-sent') }, { id: 'blocked', label: t('tab.blocked'), href: model.hrefOf('blocked') }]),
  ]
  return (
    <div className="fw-cnx">
      <div className="fw-cnx-head">
        <p className="fw-cnx-intro">{t('intro')}</p>
        <Button size="sm" disabled={model.checking || !lines} onClick={() => actions?.onCheckAll?.()}>
          <RefreshCw size={14} aria-hidden /> {t(model.checking ? 'checking' : 'checkAll')}
        </Button>
      </div>
      <Card>
        <Tabs ariaLabel={t('tab.label')} tabs={tabs} active={view} onChange={() => undefined} linkAs={TabLink} overflow="scroll" />
        <div className="fw-cnx-panel">
          {view !== 'connections' ? (
            children
          ) : model.problem ? (
            <Failed problem={model.problem} onRetry={actions?.onRetry} />
          ) : !lines ? (
            <Reading />
          ) : (
            <SummaryTable
              label={t('tab.connections')}
              density="roomy"
              stackOnPhone
              columns={[t('col.service'), t('col.state'), t('col.what'), t('col.until'), t('col.act')]}
              widths={['22%', '14%', '29%', '19%', '16%']}
              rows={lines.map((line) => {
                const said = words(line)
                return {
                  id: line.id,
                  cells: [
                    <Service key="service" line={line} title={said.title} whose={said.whose} mode={model.mail?.mailbox ? model.mail.mode : null} />,
                    // In a cell of its own: the phone's stacked row would stretch it.
                    <span key="state" className="fw-cnx-cell">
                      <Pill tone={line.tone}>{said.state}</Pill>
                    </span>,
                    <span key="what" className="fw-cnx-cell">
                      {said.what}
                    </span>,
                    <span key="until" className="fw-cnx-cell">
                      {said.until}
                    </span>,
                    <Acts key="acts" line={line} mail={model.mail} busy={model.busy} actions={actions} t={t} />,
                  ],
                }
              })}
            />
          )}
        </div>
      </Card>
      {view === 'connections' && below}
      <p className="fw-cnx-foot">
        <Link href={model.hrefOf('technician')}>{t('technician.open')}</Link>
        <span className="fw-cnx-sub">{t('technician.hint')}</span>
      </p>
    </div>
  )
}
