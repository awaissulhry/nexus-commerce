'use client'

import type { ReactNode } from 'react'
import { Lock } from 'lucide-react'
import { Banner, EmptyState } from '@nexus/ui/components'
import { Button, Pill, SegmentedControl, Select, Skeleton } from '@nexus/ui/primitives'
import { openPointWords, type OpenPoint } from '@nexus/factory-domain/accounting/guest/open-points'
import type { GuestPeriodKind } from '@nexus/factory-domain/accounting/guest/periods'
import { Countdown } from '../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { dayWords, NS, type PeriodOption } from '../model'
import { ExportsList, InvoicesList, RegistersList, type ListsActions, type ListsModel } from './Lists'
// ---- B-TH-276 (P-ACC.thread [P2]): Ask finance is the page's docked conversation (the portal record frame), one place per page.
import type { PortalFrameMode } from '../../../shell/record/model'
import { PortalRecordFrame } from '../../../shell/record/PortalRecordFrame'
import { FootWaits } from '../../../shell/FootWaits'
import { SlowLine } from '../../../shared/SlowLine'
// ---- end B-TH-276
import '../accountant.css'

/**
 * SCR-268 — the accountant's room (design portal.guest.accountant; FIN-158, PLT-022): Your access said at rest (whose books,
 * who gave it, until when, every download recorded; the time left once it ends soon), the Period (month, quarter or year;
 * the months not handed over yet and the locked ones marked), the Accounting exports, the E-invoices, VAT and registers
 * (what the exports hold besides the journals: the VAT registers, Intrastat, the year-end stock pack), and Ask finance — B-TH-276
 * (P-ACC.thread [P2]): the firm's account conversation (`thread`) DOCKED beside the room like every portal record page (the portal
 * record frame: ~40 % from 1280 px, sticky, "Messages (2 new)" below; no inline copy at the foot). Read-only: the band's primary is
 * "Download period (zip)". No amount on screen.
 */

export interface AccessModel {
  firm: string
  company: string
  givenBy: string | null
  /** ISO instant; null for an office preview. */
  accessUntil: string | null
  endsSoon: boolean
  preview: boolean
  /** The read's clock (the Countdown's first render). */
  now: number
}

export interface PeriodPanelModel {
  kind: GuestPeriodKind
  value: string
  options: readonly PeriodOption[]
  /** Kinds with at least one choice. */
  kinds: readonly GuestPeriodKind[]
  months: readonly { month: string; label: string; shared: boolean; lock: { level: 'SOFT' | 'HARD'; lockedAt: string } | null; /** What is still open in it, in the office's words. */ open: readonly OpenPoint[] }[] | null
}

export interface AccountantViewModel {
  /** The overview's read. */
  state: 'loading' | 'error' | 'ready'
  slow: boolean
  access: AccessModel | null
  /** null: nothing handed over yet. */
  period: PeriodPanelModel | null
  /** The period's read: refused = not handed over (or another refusal, by key). */
  read: { state: 'loading' | 'error' | 'ready' | 'refused'; refusal: string | null }
  lists: ListsModel
  /** The month a notice opened is not this company's: nothing is chosen. */
  elsewhere: boolean
  notice: { key: string; params?: Readonly<Record<string, string | number>>; tone: 'info' | 'success' | 'warning' | 'danger' } | null
}

export interface AccountantActions extends ListsActions {
  onRetryOverview?: () => void
  onKind?: (kind: GuestPeriodKind) => void
  onPeriod?: (value: string) => void
  onDismissNotice?: () => void
  /** From another company's month to the months of this one. */
  onOwnMonths?: () => void
}

export function AccountantView({ model, actions, thread = null, frame }: { model: AccountantViewModel; actions?: AccountantActions; /** B-TH-276: Ask finance, docked (PortalThread live; the design's ThreadView); null: none yet. */ thread?: ReactNode | null; /** B-TH-276: the design review's width (docked at 1440, the narrow page, its view open). */ frame?: { mode: PortalFrameMode; viewOpen?: boolean; newCount?: number } }) {
  const t = useT(NS)
  if (model.state === 'error') {
    return (
      <div className="fw-gacc">
        <EmptyState title={t('state.failed')} description={t('state.failedBody')} action={<Button size="sm" onClick={() => actions?.onRetryOverview?.()}>{t('state.retry')}</Button>} />
      </div>
    )
  }
  if (model.state === 'loading') {
    return (
      <div className="fw-gacc" aria-busy="true">
        <FootWaits />
        <Skeleton height={72} />
        <Skeleton height={56} />
        <Skeleton height={220} />
        <p className="fw-gacc-sub">
          <SlowLine slow={model.slow}>{t('state.slow')}</SlowLine>
        </p>
      </div>
    )
  }
  return (
    <PortalRecordFrame thread={thread} threadLabel={t('ask.title')} design={frame}>
      <div className="fw-gacc">
        {model.notice ? (
          <Banner tone={model.notice.tone} title={t(model.notice.key, model.notice.params)} action={<Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>{t('notice.hide')}</Button>} />
        ) : null}
        {model.access ? <AccessPanel access={model.access} /> : null}
        {model.period ? <PeriodPanel period={model.period} company={model.access?.company ?? ''} actions={actions} /> : model.elsewhere ? (
          <EmptyState
            title={t('period.elsewhere')}
            description={t('period.elsewhereBody', { company: model.access?.company ?? '' })}
            action={<Button size="sm" onClick={() => actions?.onOwnMonths?.()}>{t('period.ownMonths', { company: model.access?.company ?? '' })}</Button>}
          />
        ) : <EmptyState title={t('period.noneYet')} description={t('period.noneYetBody')} />}
        {model.period ? <PeriodBody model={model} actions={actions} /> : null}
      </div>
    </PortalRecordFrame>
  )
}

function AccessPanel({ access }: { access: AccessModel }) {
  const t = useT(NS)
  const locale = useLocale()
  const until = access.accessUntil ? dayWords(access.accessUntil, locale) : null
  const body = access.preview
    ? t('access.preview', { firm: access.firm, company: access.company })
    : access.givenBy
      ? t('access.body', { firm: access.firm, name: access.givenBy, date: until ?? '—', company: access.company })
      : t('access.bodyNoName', { firm: access.firm, date: until ?? '—', company: access.company })
  return (
    <section className="fw-gacc-section" aria-labelledby="fw-pacc-access">
      <Banner tone={access.preview ? 'warning' : access.endsSoon ? 'warning' : 'info'} title={<span id="fw-pacc-access">{t('access.title')}</span>}>
        <p className="fw-gacc-text">{body}</p>
        {access.endsSoon && access.accessUntil ? (
          <p className="fw-gacc-text">
            {t('access.endsSoon')} <Countdown to={access.accessUntil} now={access.now} announce={false} />
          </p>
        ) : null}
      </Banner>
    </section>
  )
}

function PeriodPanel({ period, company, actions }: { period: PeriodPanelModel; company: string; actions?: AccountantActions }) {
  const t = useT(NS)
  const locale = useLocale()
  const missing = period.months?.filter((month) => !month.shared).length ?? 0
  return (
    <section className="fw-gacc-section fw-pacc-period" aria-labelledby="fw-pacc-period">
      <div className="fw-gacc-head">
        <h2 id="fw-pacc-period" className="fw-gacc-h2">
          {t('period.title')}
        </h2>
        <p className="fw-gacc-sub">{t('period.hint')}</p>
      </div>
      <div className="fw-gacc-picker">
        <SegmentedControl
          size="sm"
          ariaLabel={t('period.kindLabel')}
          value={period.kind}
          onChange={(value) => actions?.onKind?.(value as GuestPeriodKind)}
          options={(['MONTH', 'QUARTER', 'YEAR'] as const).map((kind) => ({ value: kind, label: t(`period.kind.${kind}`), disabled: !period.kinds.includes(kind) }))}
        />
        <label className="fw-gacc-select">
          <span className="fw-gacc-sub">{t('period.choose')}</span>
          <Select size="sm" value={period.value} onChange={(event) => actions?.onPeriod?.(event.target.value)} aria-label={t('period.choose')}>
            {period.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {period.months ? (
        <ul className="fw-gacc-months" aria-label={t('period.months')}>
          {period.months.map((month) => (
            <li key={month.month} className="fw-gacc-month">
              <span className="fw-gacc-monthname">{month.label}</span>
              {month.shared ? <Pill tone="success">{t('period.shared')}</Pill> : <Pill tone="neutral">{t('period.notShared')}</Pill>}
              {month.lock ? (
                <Pill tone={month.lock.level === 'HARD' ? 'info' : 'warning'}>
                  <Lock size={12} aria-hidden /> {t(`period.locked.${month.lock.level}`, { date: dayWords(month.lock.lockedAt, locale) })}
                </Pill>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {missing > 0 ? <p className="fw-gacc-sub">{t('period.someMissing', { count: missing })}</p> : null}
      {period.months?.map((month) => (month.open.length > 0 ? <OpenMonth key={month.month} label={month.label} company={company} points={month.open} /> : null))}
    </section>
  )
}

/** What is still open in a month: what each check found, and the words the office wrote for the accountant about it. */
function OpenMonth({ label, company, points }: { label: string; company: string; points: readonly OpenPoint[] }) {
  const t = useT(NS)
  const locale = useLocale()
  const language = locale === 'it' ? 'it' : 'en'
  return (
    <Banner tone="warning" title={t('period.open', { month: label })}>
      <dl className="fw-gacc-open">
        {points.map((point) => (
          <div key={point.code}>
            <dt>{openPointWords(point, language)}</dt>
            <dd dir="auto">
              {t('period.openOn', { date: dayWords(point.writtenAt, locale) })} {point.explanation}
            </dd>
          </div>
        ))}
      </dl>
      <p className="fw-gacc-text">{t('period.openWords', { company })}</p>
    </Banner>
  )
}

function PeriodBody({ model, actions }: { model: AccountantViewModel; actions?: AccountantActions }) {
  const t = useT(NS)
  if (model.read.state === 'refused') {
    return (
      <section className="fw-gacc-section">
        <EmptyState title={t('period.refusedTitle')} description={t(model.read.refusal ?? 'refusal.generic')} />
      </section>
    )
  }
  return (
    <>
      <ExportsList model={model.lists} actions={actions} />
      <InvoicesList model={model.lists} actions={actions} />
      <RegistersList model={model.lists} actions={actions} />
    </>
  )
}

/** The page a person who is not an accountant reaches by a typed address. */
export function AccountantClosedView({ model }: { model: { homeHref: string } }) {
  const t = useT(NS)
  return (
    <div className="fw-gacc">
      <EmptyState title={t('noAccess.title')} description={t('noAccess.body')} action={<Button asChild size="sm"><a href={model.homeHref}>{t('noAccess.home')}</a></Button>} />
    </div>
  )
}
