'use client'

import Link from 'next/link'
import { Eye, KeyRound, MoreHorizontal, Plus, UserPlus } from 'lucide-react'
import { Banner, Card, EmptyState, Menu, SummaryTable } from '@nexus/ui/components'
import { Button, Pill, SegmentedControl, Skeleton, Toggle, type Tone } from '@nexus/ui/primitives'
import { firstName } from '@nexus/factory-domain/auth/partners/welcome-message'
import type { LoginState } from '@nexus/factory-domain/auth/partners/logins'
import { formatDate, formatTime } from '../../../../../lib/i18n/format'
import type { Translate } from '../../../../../lib/i18n/messages'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { ListSearch } from '../../../../admin/shared/view/parts'
import type { RulesMissing } from '../../new-brand/model'
import { RulesBanner } from '../../new-brand/view/RulesBanner'
import type { Login, LoginBrand, Logins } from '../api'
import { daysUntil, NS, rowActs, type Act, type Filter, type LoginWindow } from '../model'
import '../logins.css'
import { MailNowConnect } from '../../../../../lib/mail-now/view/MailNowLine'
import { pageDayOf } from '../../../../../lib/i18n/clock'
import { FirstRead } from '../../../../../lib/stand-still/FirstRead'

/**
 * Who can sign in, as rows: the list of every brand (Customers › Logins) and the card of one organisation (a customer's People, a
 * supplier's portal). Each person has ONE state in words and the act that comes next as a button; the rest stands behind ⋯. A brand
 * where nobody can sign in stands here too, with the person to invite. Fetches nothing.
 */

export interface LoginsActions {
  readonly onOpen?: (window: LoginWindow) => void
  readonly onPreview?: (brand: LoginBrand) => void
  /** "Ask <name>" of a company's missing portal rules. */
  readonly onAskRules?: (companyId: string) => void
  readonly onRetry?: () => void
}

const TONE: Readonly<Record<LoginState, Tone>> = { ASKS: 'danger', LINK_WAITS: 'info', NO_LINK: 'neutral', ENDED: 'neutral', ENDS_SOON: 'warning', NEVER_IN: 'neutral', SIGNS_IN: 'success', DOOR_CLOSED: 'neutral', PAUSED: 'warning' }

/** Today, yesterday, else the day; with the time while it is near. */
function when(t: Translate, locale: 'it' | 'en', at: string, now: Date): string {
  const day = pageDayOf(at)
  const time = formatTime(at, { locale })
  if (day === pageDayOf(now)) return t('when.today', { time })
  if (day === pageDayOf(now.getTime() - 86_400_000)) return t('when.yesterday', { time })
  return formatDate(at, { locale })
}

/** The device and the place of the last visit. */
const fromWhere = (person: Login): string => [person.last?.device, person.last?.place].filter(Boolean).join(', ')

/** The line under the state: since when, by whom, until when, from where. The list has a column for the last visit: there the state does not say it again. */
function stateLine(t: Translate, locale: 'it' | 'en', person: Login, now: Date, closed: boolean, inList: boolean): string | null {
  const day = (at: string) => formatDate(at, { locale })
  switch (person.state) {
    case 'ASKS':
      // With mail they help themselves: the office only has to say how.
      return person.askedAt ? t(person.way !== null ? 'line.asked' : person.kind === 'CUSTOMER' ? 'line.askedMail' : 'line.askedMailCode', { when: when(t, locale, person.askedAt, now) }) : null
    case 'LINK_WAITS':
      return person.link ? (person.link.by ? t('line.sentBy', { when: when(t, locale, person.link.sentAt, now), by: firstName(person.link.by), date: day(person.link.expiresAt) }) : t('line.sent', { when: when(t, locale, person.link.sentAt, now), date: day(person.link.expiresAt) })) : null
    case 'NO_LINK':
      return person.heldBy ? t(`heldBy.${person.heldBy}`) : t(inList ? 'line.oldLink' : 'line.neverIn')
    case 'DOOR_CLOSED':
      return t(closed ? 'line.blocked' : 'line.doorOff')
    case 'PAUSED':
      return person.paused?.since ? (person.paused.by ? t('line.pausedBy', { date: day(person.paused.since), by: person.paused.by }) : t('line.paused', { date: day(person.paused.since) })) : null
    case 'ENDED':
      return person.accessUntil ? t('line.ended', { date: day(person.accessUntil) }) : null
    case 'NEVER_IN':
      return null
    case 'ENDS_SOON':
    case 'SIGNS_IN': {
      if (!person.last || inList) return null
      const place = fromWhere(person)
      return place ? t('line.lastFrom', { when: when(t, locale, person.last.at, now), place }) : when(t, locale, person.last.at, now)
    }
  }
}

function State({ person, now, closed, inList = false }: { readonly person: Login; readonly now: Date; /** The organisation is blocked or archived. */ readonly closed: boolean; readonly inList?: boolean }) {
  const t = useT(NS)
  const locale = useLocale()
  const words = person.state === 'ENDS_SOON' && person.accessUntil ? t('state.endsIn', { count: daysUntil(person.accessUntil, now) }) : t(`state.${person.state}`)
  const line = stateLine(t, locale, person, now, closed, inList)
  return (
    <span className="fw-cll-cell">
      <span>
        <Pill tone={TONE[person.state]} className="fw-cll-state">{words}</Pill>
      </span>
      {line && <span className="fw-cll-sub">{line}</span>}
    </span>
  )
}

function Who({ person }: { readonly person: Login }) {
  return (
    <span className="fw-cll-cell">
      <b>{person.displayName}</b>
      <span className="fw-cll-sub">{person.email}</span>
    </span>
  )
}

/** The brand is shut out and the reader may let it in again. */
const mayOpenDoor = (brand: LoginBrand): boolean => brand.people.length > 0 && !brand.portalOn && brand.may.manage && !brand.closed

/** The buttons of a person's row: the next act first, the rest behind ⋯. */
function RowActs({ brand, person, ofBrand = null, actions }: { readonly brand: LoginBrand; readonly person: Login; /** The row stands for the brand too (its only person): its acts are here. */ readonly ofBrand?: { readonly preview: () => void } | null; readonly actions?: LoginsActions | undefined }) {
  const t = useT(NS)
  const opens = ofBrand !== null && mayOpenDoor(brand)
  const { buttons, urgent, menu } = rowActs(person, brand.may)
  const open = (kind: Act) => actions?.onOpen?.({ kind, brand, person })
  const brandItems = ofBrand
    ? [
        ...(brand.may.preview ? [{ id: 'preview', label: t('act.preview'), onSelect: ofBrand.preview }] : []),
        ...(brand.may.invite && !brand.closed ? [{ id: 'invite', label: t('act.add'), onSelect: () => actions?.onOpen?.({ kind: 'invite', brand, person: null }) }] : []),
      ]
    : []
  const words = (kind: Act) => (kind === 'newLink' && person.way === 'PASSWORD' && !buttons.includes('newLink') ? t('act.passwordLink') : t(`act.${kind}`))
  return (
    <span className="fw-cll-acts">
      {opens ? (
        <Button size="sm" onClick={() => actions?.onOpen?.({ kind: 'openDoor', brand, person: null })}>
          {t('act.openDoor')}
        </Button>
      ) : null}
      {buttons.map((kind, index) => (
        <Button key={kind} size="sm" variant={urgent && index === 0 ? 'primary' : 'secondary'} onClick={() => open(kind)}>
          {words(kind)}
        </Button>
      ))}
      {menu.length + brandItems.length > 0 && (
        <Menu
          align="right"
          label={<MoreHorizontal size={15} aria-hidden />}
          triggerProps={{ className: 'nds-btn sm', 'aria-label': t('act.more', { name: person.displayName }) }}
          items={[
            ...brandItems,
            ...menu.map((kind) => ({
              id: kind,
              label: words(kind),
              ...(kind === 'takeAway' ? { tone: 'danger' as const, description: t('act.takeAwayHint') } : {}),
              ...(kind === 'newLink' && person.way === 'PASSWORD' ? { description: t('act.passwordLinkHint') } : {}),
              onSelect: () => open(kind),
            })),
          ]}
        />
      )}
    </span>
  )
}

/** "Orders, with prices"; the capabilities stay in the window that changes them. */
function mayDo(t: Translate, roles: Translate, person: Login, prices: boolean): string {
  const role = person.roleKey ? roles(`role.${person.roleKey}`) : t('noRole')
  return prices ? t(person.seesPrices ? 'withPrices' : 'noPrices', { role }) : role
}

function Failed({ problem, onRetry }: { readonly problem: string; readonly onRetry?: (() => void) | undefined }) {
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

const Reading = () => (
  <div className="fw-cll-reading" aria-busy="true">
    <Skeleton height={44} />
    <Skeleton height={44} />
    <Skeleton height={44} />
    <FirstRead />
  </div>
)

// ---- every brand -----------------------------------------------------------------------------------------------------------------------

export interface LoginsListModel {
  readonly answer: Logins | null
  /** Why it could not be read, in words. */
  readonly problem: string | null
  readonly now: string
  readonly filter: Filter
  readonly filters: ReadonlyArray<{ readonly filter: Filter; readonly count: number }>
  readonly query: string
  /** The brands the filter and the search show. */
  readonly brands: readonly LoginBrand[]
  /** How many of them are drawn. */
  readonly shown: number
  readonly hrefOf: (brand: LoginBrand) => string
  /** The button "New brand…" (absent: not for this reader). */
  readonly newBrand: boolean
  /** The companies whose portal rules are missing: nobody can be invited there yet. */
  readonly rules: readonly RulesMissing[]
}

export interface LoginsListActions extends LoginsActions {
  readonly onFilter?: (filter: Filter) => void
  readonly onQuery?: (query: string) => void
  readonly onMore?: () => void
  readonly onNewBrand?: () => void
}

export function LoginsListView({ model, actions }: { readonly model: LoginsListModel; readonly actions?: LoginsListActions }) {
  const t = useT(NS)
  const roles = useT('portal-access')
  const locale = useLocale()
  const now = new Date(model.now)
  const day = (at: string | null) => (at ? formatDate(at, { locale }) : '—')
  const newBrand = model.newBrand ? (
    <Button size="sm" variant="primary" onClick={() => actions?.onNewBrand?.()}>
      <Plus size={13} aria-hidden /> {t('newBrand')}
    </Button>
  ) : undefined
  /** `alone`: the brand's only person. One row for the two: the brand's name above, its acts behind the person's. */
  const cellsOf = (brand: LoginBrand, person: Login, alone: boolean) => [
    alone ? (
      <span key="who" className="fw-cll-cell">
        <Link href={model.hrefOf(brand)}>{brand.party.name}</Link>
        <Who person={person} />
      </span>
    ) : (
      <Who key="who" person={person} />
    ),
    mayDo(t, roles, person, false),
    t(person.seesPrices ? 'yes' : 'no'),
    person.since ? day(person.since) : person.invitedAt ? t('invitedOn', { date: day(person.invitedAt) }) : '—',
    person.last ? (
      <span key="last" className="fw-cll-cell">
        <span>{when(t, locale, person.last.at, now)}</span>
        {fromWhere(person) && <span className="fw-cll-sub">{fromWhere(person)}</span>}
      </span>
    ) : (
      t('never')
    ),
    <State key="state" person={person} now={now} closed={brand.closed} inList />,
    <RowActs key="acts" brand={brand} person={person} ofBrand={alone ? { preview: () => actions?.onPreview?.(brand) } : null} actions={actions} />,
  ]
  const rows = model.brands.slice(0, model.shown).flatMap((brand) => {
    if (brand.people.length === 1) return [{ id: brand.party.id, cells: cellsOf(brand, brand.people[0]!, true) }]
    const inviteWords = brand.people.length === 0 && brand.contact ? t('act.inviteName', { name: brand.contact.name }) : t('act.invite')
    return [
      {
        id: brand.party.id,
        tone: 'total' as const,
        cells: [
          <span key="brand" className="fw-cll-cell">
            <Link href={model.hrefOf(brand)}>{brand.party.name}</Link>
            <span className="fw-cll-sub">{brand.people.length === 0 ? t('brand.nobody') : brand.closed ? t('brand.blocked') : t(brand.portalOn ? 'brand.on' : 'brand.off', { count: brand.people.length })}</span>
          </span>,
          '',
          '',
          '',
          '',
          '',
          <span key="acts" className="fw-cll-acts is-brand">
            {mayOpenDoor(brand) && (
              <Button size="sm" onClick={() => actions?.onOpen?.({ kind: 'openDoor', brand, person: null })}>
                {t('act.openDoor')}
              </Button>
            )}
            {brand.people.length > 0 && brand.may.preview && (
              <Button size="sm" onClick={() => actions?.onPreview?.(brand)}>
                <Eye size={14} aria-hidden /> {t('act.preview')}
              </Button>
            )}
            {brand.may.invite && !brand.closed && (
              <Button size="sm" wrap variant={brand.people.length === 0 ? 'primary' : 'secondary'} onClick={() => actions?.onOpen?.({ kind: 'invite', brand, person: null })}>
                <UserPlus size={14} aria-hidden /> {inviteWords}
              </Button>
            )}
          </span>,
        ],
      },
      ...brand.people.map((person) => ({ id: person.id, cells: cellsOf(brand, person, false) })),
    ]
  })
  return (
    <Card padded>
      <div className="fw-cll-tools">
        <SegmentedControl ariaLabel={t('filter.label')} size="sm" wrap value={model.filter} onChange={(value) => actions?.onFilter?.(value as Filter)} options={model.filters.map(({ filter, count }) => ({ value: filter, label: t(`filter.${filter}`, { count }) }))} />
        <span className="fw-cll-tools-end">
          <ListSearch label={t('search')} value={model.query} onChange={actions?.onQuery} />
          {newBrand}
        </span>
      </div>
      {model.rules.map((rules) => (
        <RulesBanner key={rules.companyId} rules={rules} onAsk={() => actions?.onAskRules?.(rules.companyId)} />
      ))}
      {model.answer && !model.answer.mailReady && <Banner tone="warning" title={t('mailOff.title')}>{t('mailOff.body')} <MailNowConnect /></Banner>}
      {model.problem && <Failed problem={model.problem} onRetry={actions?.onRetry} />}
      {!model.answer ? (
        model.problem ? null : <Reading />
      ) : model.answer.brands.length === 0 ? (
        <EmptyState icon={<KeyRound size={22} aria-hidden />} title={t('empty.title')} description={t('empty.body')} action={newBrand} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<KeyRound size={22} aria-hidden />} title={t('empty.filter')} />
      ) : (
        <SummaryTable label={t('title')} density="roomy" stackOnPhone columns={[t('col.person'), t('col.mayDo'), t('col.prices'), t('col.since'), t('col.last'), t('col.state'), t('col.next')]} widths={['20%', '14%', '7%', '11%', '12%', '16%', undefined]} align={['left', 'left', 'left', 'left', 'left', 'left', 'right']} rows={rows} />
      )}
      {model.brands.length > model.shown && (
        <p className="fw-cll-more">
          <Button onClick={() => actions?.onMore?.()}>{t('more', { count: model.brands.length - model.shown })}</Button>
        </p>
      )}
    </Card>
  )
}

// ---- one organisation ---------------------------------------------------------------------------------------------------------------------

export interface LoginsCardModel {
  /** Null: still read. */
  readonly brand: LoginBrand | null
  /** The missing portal rules of its company; null: they are there. */
  readonly rules: RulesMissing | null
  readonly problem: string | null
  readonly now: string
}

export function LoginsCardView({ model, actions }: { readonly model: LoginsCardModel; readonly actions?: LoginsActions }) {
  const t = useT(NS)
  const roles = useT('portal-access')
  const { brand } = model
  const now = new Date(model.now)
  // Only a customer's people (and an adviser's) can see prices at all: elsewhere the words would only make noise.
  const prices = brand ? brand.kinds.includes('CUSTOMER') || brand.kinds.includes('GUEST') : false
  const on = brand?.portalOn === true
  return (
    <Card padded>
      <div className="fw-cll-head">
        <h2 className="fw-cll-title">{t('card.title')}</h2>
        {brand && brand.people.length > 0 && (
          <span className="fw-cll-switch">
            {brand.may.manage && !brand.closed && <Toggle checked={on} onChange={() => actions?.onOpen?.({ kind: on ? 'closeDoor' : 'openDoor', brand, person: null })} aria-label={t('card.mayEnter', { brand: brand.party.name })} />}
            <span>{t(on ? 'card.mayEnter' : 'card.mayNotEnter', { brand: brand.party.name })}</span>
          </span>
        )}
        {brand && brand.people.length > 0 && brand.may.invite && !brand.closed && (
          <Button size="sm" variant="primary" onClick={() => actions?.onOpen?.({ kind: 'invite', brand, person: null })}>
            <UserPlus size={14} aria-hidden /> {t('act.add')}
          </Button>
        )}
      </div>
      {model.problem && <Failed problem={model.problem} onRetry={actions?.onRetry} />}
      {!brand ? (
        model.problem ? null : <Reading />
      ) : (
        <>
          {model.rules && <RulesBanner rules={model.rules} onAsk={() => actions?.onAskRules?.(model.rules!.companyId)} />}
          {brand.closed && <Banner tone="warning" title={t('card.blocked', { brand: brand.party.name })} />}
          {!brand.closed && !on && brand.people.length > 0 && <Banner tone="warning" title={t('card.shut', { brand: brand.party.name })} />}
          {brand.people.length === 0 ? (
            <EmptyState
              icon={<KeyRound size={22} aria-hidden />}
              title={t('card.nobody', { brand: brand.party.name })}
              description={t(brand.customer ? 'card.nobodyHint' : 'card.nobodyHintSupplier')}
              action={
                brand.may.invite && !brand.closed ? (
                  <Button variant="primary" onClick={() => actions?.onOpen?.({ kind: 'invite', brand, person: null })}>
                    <UserPlus size={14} aria-hidden /> {brand.contact ? t('act.giveName', { name: brand.contact.name }) : t('act.give')}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <SummaryTable
              label={t('card.title')}
              density="roomy"
              stackOnPhone
              columns={[t('col.person'), t('col.mayDo'), t('col.login'), t('col.next')]}
              widths={['28%', '18%', '26%', undefined]}
              align={['left', 'left', 'left', 'right']}
              rows={brand.people.map((person) => ({ id: person.id, cells: [<Who key="who" person={person} />, mayDo(t, roles, person, prices), <State key="state" person={person} now={now} closed={brand.closed} />, <RowActs key="acts" brand={brand} person={person} actions={actions} />] }))}
            />
          )}
        </>
      )}
    </Card>
  )
}
