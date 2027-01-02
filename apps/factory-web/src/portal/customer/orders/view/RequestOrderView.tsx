'use client'

import { useRef, type ReactNode } from 'react'
import { AlertCircle, Lock } from 'lucide-react'
import { Banner, EmptyState, Tabs, type TabItem } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { TabLink } from '../../../../lib/tab-link/TabLink'
import { useActiveTabInView } from '../../../shell/view/active-tab'
import { usePageWords } from '../page-words'
import { PageLoading } from './parts'
import { CLOSED_TABS, type RequestFrame, type RequestTab } from '../request-record'
import type { PortalOrderPageModel } from '../use-order-page' // owner round 2026-12-17 (Session 3 PR 2)
import { FilesToasts } from '../../../../lib/record-thread/files-view/view/FilesView' // s3-files: the tab's short messages
import { RequestFiles, RequestMoney, RequestOverview, RequestShipments, type RequestLook, type RequestTabActions } from './RequestTabs'
import { DesignWindow, type DesignWindowActions, type DesignWindowModel } from './DesignWindow' // owr-s1-r5-4: the confirmed order's ONE window
import '../orders.css'

/**
 * owb-po5.2 (lead settle 2) — a Draft or Sent order (a request) in the order's frame: the band is the frame's (the page fills it), this
 * view draws the SAME tab row as an order — Overview · Lines · Money (price grain only) · Shipments · Files.
 * owr-portal-fb (PORTAL.md H7 · H8 · L31; P/rec.js:83-138 `orderBody('portal', o)` — the design draws ONE body for every state of an
 * order): each tab is the confirmed order's own body, built from its parts (view/RequestTabs.tsx) on the request's reads —
 *   Overview   Where your order is · Asks & changes (its rows; "All changes" opens the four-part window) · Next dates · What you pay ·
 *              Order facts · Linked records · The order as it was written · Need help with the graphics?
 *   Lines      the lines grid (a Draft changes here; a sent order reads: "take it back to change it")
 *   Money      before the factory's price: its answer line, Totals, Payments, Invoices & credit notes, Price check
 *   Shipments  Not shipped yet · Where every garment is · Shipments · Complaints & returns
 *   Files      Waiting for files · Files (a file opens in the ONE viewer) · The picture of the order… · Add a file… · Ask the factory…
 * Never an office series (no RQ-; owr-s2-22: a Sent order says its own "Your order 7" in the band), never a worker, never a price without the grain.
 */

export interface RequestOrderViewModel {
  /** Next round 2026-12-18 (B12, Owner D5 = A): `noAccess` — a Draft or Sent order this person may not open (no drafts right). */
  state: 'loading' | 'error' | 'noAccess' | 'ready'
  frame: RequestFrame | null
  tab: RequestTab
  /** `/p/<party>/orders/requests/<id>` — the tabs' address. */
  href: string
  /** `/p/<party>` — the portal's own pages (the brand book's customers). */
  prefix: string
  /** A just-done act or a refusal, in our words. */
  notice: { tone: 'success' | 'warning' | 'danger'; text: string } | null
  /** The Lines tab (the page builds it: lines/RequestLines). */
  lines?: ReactNode
  /** N32 (owner round 2026-12-17, Session 3): the order as a message, right under "Where your order is"; null or absent: no card. */
  page?: (Pick<PortalOrderPageModel, 'message'> & Partial<Pick<PortalOrderPageModel, 'waits'>>) | null
  /** owr-portal-fb (H7 · H8 · L31): the order body's facts of the request (request-look.ts); null: not read yet. */
  look: RequestLook | null
  /** owr-s1-r5-4 (no-stops row 5): the design window, open on the request's waiting artwork; null / absent: closed. */
  design?: DesignWindowModel | null
  /** Next round B12: who to ask for access (the organisation's admins' names; absent or empty: "the admin of your organisation"). */
  admins?: readonly string[]
}

export interface RequestOrderActions extends RequestTabActions {
  onRetry?: () => void
  onDismissNotice?: () => void
  /** owr-s1-r5-4: the design window's answers (the confirmed order's). */
  design?: DesignWindowActions
}

function RequestTabs({ label, tabs, active }: { label: string; tabs: TabItem[]; active: string }) {
  const root = useRef<HTMLDivElement>(null)
  useActiveTabInView(root, `${active}:${tabs.length}`)
  return (
    <div ref={root} className="fw-pord-tabs">
      <Tabs ariaLabel={label} tabs={tabs} active={active} size="lg" overflow="scroll" linkAs={TabLink} />
    </div>
  )
}

export function RequestOrderView({ model, actions }: { model: RequestOrderViewModel; actions?: RequestOrderActions }) {
  const t = usePageWords()
  if (model.state === 'loading') return <PageLoading rows={4} height={80} />
  // Next round 2026-12-18 (B12, Owner D5 = A): honest words — this order is not part of the person's access, who to ask, the way back to the
  // orders; no "Try again" (trying again never helps).
  if (model.state === 'noAccess') {
    const admins = model.admins ?? []
    return (
      <div className="fw-pord">
        <EmptyState
          icon={<Lock size={24} aria-hidden />}
          title={t('request.noAccess')}
          description={admins.length > 0 ? t('request.noAccessAsk', { names: admins.join(', ') }) : t('request.noAccessAskAdmin')}
          action={
            <Button asChild>
              <a href={`${model.prefix}/orders`}>{t('request.toOrders')}</a>
            </Button>
          }
        />
      </div>
    )
  }
  if (model.state === 'error' || !model.frame) {
    return (
      <div className="fw-pord">
        <EmptyState icon={<AlertCircle size={24} aria-hidden />} title={t('request.failed')} description={t('request.failedBody')} action={<Button onClick={() => actions?.onRetry?.()}>{t('request.retry')}</Button>} />
      </div>
    )
  }
  const frame = model.frame
  const look = model.look
  const tabHref = (tab: RequestTab) => `${model.href}?tab=${tab}`
  // As the confirmed order's tab row (band.ts orderTabsOf; P/rec.js recTabs): a zero is no count.
  const all: TabItem[] = [
    { id: 'overview', label: t('tabs.overview'), href: tabHref('overview') },
    { id: 'lines', label: t('tabs.lines'), count: frame.lines || null, href: tabHref('lines') },
    ...(frame.seesPrices ? [{ id: 'money', label: t('tabs.money'), href: tabHref('money') }] : []),
    { id: 'shipments', label: t('tabs.shipments'), href: tabHref('shipments') },
    { id: 'files', label: t('tabs.files'), count: look?.files.read.total || null, href: tabHref('files') },
  ]
  const tabs = frame.closed ? all.filter((tab) => (CLOSED_TABS as readonly string[]).includes(tab.id)) : all
  return (
    <div className="fw-pord">
      <RequestTabs label={t('tabs.label')} tabs={tabs} active={model.tab} />
      {model.notice ? (
        <Banner
          tone={model.notice.tone}
          title={model.notice.text}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
              {t('notice.hide')}
            </Button>
          }
        />
      ) : null}
      {model.tab === 'overview' && look ? <RequestOverview frame={frame} look={look} href={model.href} prefix={model.prefix} page={model.page ?? null} actions={actions} /> : null}
      {model.tab === 'lines' ? model.lines : null}
      {model.tab === 'money' && frame.seesPrices ? <RequestMoney offer={frame.offer?.state ?? null} agreed={look?.agreed ?? null} {...(look ? { currency: look.currency } : {})} pricesHref={look?.pricesHref ?? null} /> : null}
      {model.tab === 'shipments' && look ? <RequestShipments lines={look.lines} moneyHref={frame.seesPrices ? tabHref('money') : null} /> : null}
      {model.tab === 'files' && look ? (
        <FilesToasts>
          <RequestFiles title={frame.title} lines={look.lines} files={look.files} waiting={look.waitingLines ?? []} actions={actions} />
        </FilesToasts>
      ) : null}
      {model.design ? <DesignWindow model={model.design} actions={actions?.design} /> : null}
    </div>
  )
}
