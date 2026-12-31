'use client'

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, CircleDashed, Flag } from 'lucide-react'
import { Banner, Card } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { StandStill } from '../../../../lib/stand-still/FirstRead'
import { Place } from '../../../../lib/stand-still/Place'
import { WithMessages } from '../../../../record-panels/i18n'
import { AdminMessages } from '../../shared/view/parts'
import { PageBand } from '../../../people/structure/parts/PageBand'
import { FindSetting } from '../../settings/view/FindSetting'
import { NewBrandButton, OtherSettings, SettingsCard, type CardsActions } from '../../settings/view/SettingsCards'
import type { EmergencySite } from '../../shared/emergency/emergency'
import { madeCallsWords, type DepartmentTick } from '../fill'
import { doneCount, roadOpen, type OverviewViewModel, type PackagesOf, type Point, type SetupNotice } from '../model'
import { DepartmentsCard } from './DepartmentsCard'
import { ReadyCard } from './ReadyCard'
import { RoadCard } from './RoadCard'
import '../setup.css'
import '../../settings/settings.css'

export type { OverviewViewModel } from '../model'

export interface OverviewActions {
  onRetry?: (point: Point) => void
  onFill?: () => void
  /** "Is this number right?": yes (as it stands), or another one (its window). */
  onNumberRight?: (site: EmergencySite) => void
  /** A point put on Later, or back; absent: the person keeps no such choice. */
  onLater?: (point: Point, on: boolean) => void
  onNumberChange?: (site: EmergencySite) => void
  /** The customers of a company can ask for a package: on, and back. */
  onPackages?: (company: PackagesOf, on: boolean) => void
  /** The button of a point was pressed: its page leads on when the point is done (../next). */
  onGo?: (point: Point) => void
  onTick?: (tick: DepartmentTick, on: boolean) => void
  /** "What happens here?" of a department, and "Another one…". */
  onSay?: (tick: DepartmentTick) => void
  onAnother?: () => void
  onDismissNotice?: () => void
  /** The points shown or folded away. */
  onPoints?: (open: boolean) => void
  /** The buttons of the cards that do something here. */
  cards?: CardsActions
  /** "New brand…": its window over this page. */
  onNewBrand?: () => void
  /** A move to a page found with "Find a setting…". */
  onOpen?: (href: string) => void
}

/** The words of this page: Admin's, its own (`factory-setup`), the departments window's (`products-route`) and the papers' (`admin-documents`). */
export const SETUP_NAMESPACES = ['factory-setup', 'settings-page', 'find', 'products-route', 'admin-documents'] as const

/**
 * SCR-165 — Admin › Settings: one place for everything a factory sets up. On top "Find a setting…" and "New brand…"; then the points to
 * get ready, folded to one line once they are done; six cards, each one question with its true state and the button that repairs it; and
 * every other setting in one list. It draws ONE view model and fetches nothing (AdminOverview.tsx reads the API and holds the windows).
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
  const t = useT('settings-page')
  return (
    <div className="fw-adm fw-set-page">
      <PageBand
        title={t('title')}
        inPage
        actions={
          <>
            <FindSetting entries={model.find} prefix={model.prefix} onOpen={actions?.onOpen} startWith={model.findStart} />
            {model.newBrand && <NewBrandButton href={`${model.prefix}/sales/customers?new=1`} quiet={model.points && roadOpen(model.lists)} onOpen={actions?.onNewBrand} />}
          </>
        }
      />
      {model.notice && <NoticeLine notice={model.notice} onDismiss={actions?.onDismissNotice} onPackages={actions?.onPackages} />}
      {model.points && <Points model={model} actions={actions} />}
      {/* The lists of what is missing open over the cards, and each card grows with what is read: all of it comes when it has its size. */}
      <StandStill reading={model.readsFirst === true}>
      {model.cards.length > 0 && (
        <div className="fw-set-cards">
          {model.cards.map((card) => (
            <SettingsCard key={card.id} card={card} now={model.now} actions={actions?.cards} />
          ))}
        </div>
      )}
      {model.attention && model.attention.count > 0 && (
        <Banner
          tone={model.attention.critical ? 'danger' : 'warning'}
          title={t('attention.title', { count: model.attention.count, first: model.attention.first })}
          action={
            <Button size="sm" asChild>
              <Link href={model.attention.href}>{t('attention.go')}</Link>
            </Button>
          }
        />
      )}
      <OtherSettings groups={model.others} prefix={model.prefix} rules={model.rules} />
      </StandStill>
    </div>
  )
}

/** The points to get ready: their one line, and under it (until all are done, or when asked) the two lists and the departments. */
function Points({ model, actions }: { model: OverviewViewModel; actions?: OverviewActions }) {
  const t = useT('settings-page')
  const { done, total } = doneCount(model.lists)
  // The short road stands first and alone: what comes after the first basket waits behind one line.
  const road = roadOpen(model.lists)
  // What the person put on Later is not done: the line says how much of it there is.
  const later = done === total && !road ? model.lists.aside.length : 0
  const allDone = done === total && !road && later === 0
  const reading = [...model.lists.order, ...model.lists.floor].some((point) => point.state === 'checking')
  const [own, setOwn] = useState<boolean | null>(null)
  // Still read when the cards under it are seen already: the long list would push them away under the finger. It stays folded, one press away.
  const [late, setLate] = useState(false)
  const wasRead = useRef(false)
  useEffect(() => {
    if (!reading) wasRead.current = true
    else if (!wasRead.current && model.readsFirst === false) setLate(true)
  }, [reading, model.readsFirst])
  // Folded while the points are read (no list that opens and shuts by itself), open while something is missing.
  const open = model.showPoints ?? own ?? (!allDone && !reading && !road && later === 0 && !late)
  const show = (next: boolean) => {
    setOwn(next)
    actions?.onPoints?.(next)
  }
  const Icon = allDone ? Check : reading ? CircleDashed : Flag
  const button = (
    <Button size="sm" variant="quiet" aria-expanded={open} onClick={() => show(!open)}>
      {t(open ? 'ready.hide' : 'ready.show')}
    </Button>
  )
  return (
    <div id="points" className="fw-adm">
      {road && !reading && <RoadCard road={model.lists.road} needsTwo={model.lists.needsTwo} {...(actions?.onFill ? { onFill: actions.onFill } : {})} {...(actions?.onGo ? { onGo: actions.onGo } : {})} />}
      {(allDone || later > 0 || !open) && (
        <Card padded>
          <div className={`fw-set-line${allDone ? ' is-done' : ''}`}>
            <Icon size={18} aria-hidden />
            <span className="fw-set-line-text">
              <strong>{t(allDone ? 'ready.title' : reading ? 'checking' : road ? 'ready.then' : later > 0 ? 'ready.later' : 'ready.notYet', { count: later })}</strong> {reading ? null : t('ready.count', { count: done, total })}
            </span>
            {/* The short road may still come over this line, and its words get longer: the button comes where it stays. */}
            {model.readsFirst && reading ? <Place>{button}</Place> : button}
          </div>
        </Card>
      )}
      {open && (
        <div className="fw-setup">
          <ReadyCard lists={model.lists} plan={model.plan} onFill={actions?.onFill} onRetry={actions?.onRetry} onLater={actions?.onLater} onNumberRight={actions?.onNumberRight} onNumberChange={actions?.onNumberChange} onPackages={actions?.onPackages} onGo={actions?.onGo} />
          {model.departments && <DepartmentsCard rows={model.departments.rows} may={model.departments.may} busy={model.departments.busy} onTick={actions?.onTick} onSay={actions?.onSay} onAnother={actions?.onAnother} />}
        </div>
      )}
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
  if (notice.kind === 'emergency') return <Banner tone="success" title={t('emergency.saved', { name: notice.name, number: notice.number })} onDismiss={onDismiss} />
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
