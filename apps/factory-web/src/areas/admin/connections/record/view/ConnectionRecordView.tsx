'use client'

import { useMemo, type ReactNode } from 'react'
import Link from 'next/link'
import { Banner, Card, EmptyState, KeyValue, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import type { ColDef, ICellRendererParams } from '@nexus/ui/grid'
import { Button, Pill, SegmentedControl, Skeleton, Tag } from '@nexus/ui/primitives'
import { formatDateTime, formatNumber } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { useKeysHelp } from '../../../kit/list'
import { adminHref } from '../../../shared/model'
import { FrameState, RecordProblem } from '../../../shared/view/parts'
import { INBOUND_STATUSES, type InboundDelivery, type IntegrationAccount, type IntegrationCall } from '../../api'
import { CALL_TONE, CONNECTION_TABS, FAILED_CALL, INBOUND_TONE, KNOWN_REASONS, KNOWN_SETTINGS, MODE_TONE, isTestMode, labelShown, modeShown, neverPaused, nextSwitch, providerNameParts, serviceNameKey, type ConnectionRecordModel, type PauseConfirm } from '../../model'
// ---- B-TH-269: the connection on RecordFrame (the band in the shell's row, the docked thread — notes only —, one notice) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import { SwitchConfirm, useStateWords } from '../../view/ConnectionsView'
// ---- owr-b-6a (D12): the design band — the chips' outline, Test as the main, Reconnect as a ⋯ line, the answer window once ----
import { chipClassOf } from '../../../../_shared/record-frame/band-chip'
import { ConnectionTest, ConnectionTestAnswer, connectionTestLines, type ConnectionTestActions, type ConnectionTestModel } from '../../errors/view/ConnectionTest'
import { ErrorQueueMessages } from '../../errors/view/ErrorQueueSection'
import { ConnectionsMessages, ConnNotice, SecretField } from '../../view/parts'

export type { ConnectionRecordModel } from '../../model'

export interface ConnectionRecordActions {
  onConfirm?: (confirm: PauseConfirm | null) => void
  onSwitch?: (account: IntegrationAccount, pause: boolean, reason: string) => Promise<boolean>
  onFailedOnly?: (failedOnly: boolean) => void
  onMoreCalls?: () => void
  onInboundStatus?: (status: ConnectionRecordModel['inboundStatus']) => void
  onMoreInbound?: () => void
  onRetry?: () => void
  onRetryCalls?: () => void
  onRetryInbound?: () => void
  onDismissNotice?: () => void
}

/**
 * SCR-087 — a Connection record (design 02 admin.connections "Record: Connection"), on RecordFrame (B-TH-269; the rule of picture 38,
 * the tabs of 08-tabs O-ADM-CONN): the band in the shell's band row (‹ Connections & API, the service's name, ONE state pill, its mode,
 * label and company; Test and Pause / Resume, held with why; the Thread button ⌘J, the frame's; ⋯ its Keyboard line), the docked
 * thread beside every tab (notes only: an admin record has no party, W03; with threads.read and integrations.view, B-TH-005;
 * Activity's tools in its "⋯", R-ACT) and the tabs 5 → 4: Overview (is it working, and what does it do: mode, state, last OK and
 * error, calls 24 h, limits and the circuit in words), Settings & secrets (read only; secrets write-only — saved or not, never shown;
 * Replace held — no route replaces one yet), Calls (the gateway's ledger) and Received (received webhooks, never a body). Every banner
 * in the ONE notice of the body column. Fetches nothing (ConnectionRecord.tsx).
 */
// B-TH-269: `thread` the docked thread (the office's OfficeRecordThread, or a design case's).
// owr-b-6a (D12): `tester` — the connection test's model and actions (connections/errors/use-connection-test): the band draws its Test as
// the main (or a ⋯ line while Resume leads), Reconnect as a ⋯ line, and the answer window once; absent (a design case): Test held in words.
export function ConnectionRecordView({ model, actions, thread, tester, testCard }: { model: ConnectionRecordModel; actions?: ConnectionRecordActions; thread?: ReactNode; tester?: { model: ConnectionTestModel; actions?: ConnectionTestActions }; testCard?: ReactNode }) {
  return (
    <ConnectionsMessages>
      <ErrorQueueMessages>
        <ConnectionRecord model={model} actions={actions} thread={thread} tester={tester} testCard={testCard} />
      </ErrorQueueMessages>
    </ConnectionsMessages>
  )
}

function ConnectionRecord({ model, actions, thread, tester, testCard }: { model: ConnectionRecordModel; actions?: ConnectionRecordActions; thread?: ReactNode; tester?: { model: ConnectionTestModel; actions?: ConnectionTestActions }; testCard?: ReactNode }) {
  const t = useT('admin-connections')
  const tAdmin = useT('admin')
  const th = useT('admin-integration-health') // owr-b-6a: the test lines' words
  const href = (path: string) => adminHref(model.prefix, path)
  const back = { href: href('/connections'), label: t('conn.title') }
  const stateWords = useStateWords(model.now)
  const account = model.account
  const frame = { recordType: 'IntegrationAccount', personId: model.personId ?? null, threadLabel: tAdmin('record.dockLabel') }
  const backLink = <Link href={back.href}>{back.label}</Link>

  // Not found, no right, a failed read, loading: the band and its state inside the frame, no thread yet.
  if (!account) {
    return (
      // owr-b-6a (D12): the states before the read draw the same design band (no jump once the connection is read).
      <RecordFrame {...frame} thread={null} band={{ back: backLink, title: model.problem ? t('conn.title') : <Skeleton width={260} height={22} />, moreLabel: tAdmin('common.more'), design: true }}>
        {model.problem ? (
          <RecordProblem
            problem={model.problem}
            onRetry={actions?.onRetry}
            back={
              <Button size="sm" asChild>
                <Link href={back.href}>{tAdmin('record.backTo', { name: back.label })}</Link>
              </Button>
            }
          />
        ) : (
          <div className="fw-adm" aria-busy="true">
            <Skeleton height={220} />
          </div>
        )}
      </RecordFrame>
    )
  }
  const tabs: TabItem[] = CONNECTION_TABS.map((tab) => ({ id: tab, label: t(`conn.tab.${tab}`), href: `${href(`/connections/${account.id}`)}?tab=${tab}` }))
  const verb = nextSwitch(account.status)
  const state = stateWords(account)
  const named = providerNameParts(t(serviceNameKey(account))) // owr-b-22b (B4); gh-b-6: the own server's folder is not Cloudflare R2
  const mode = modeShown(account) // gh-b-6 (B14): the own server's files folder reads "This server", never "Fake"
  // owr-b-6a (plan § 3 D12, R6 / R7): ONE main — Resume while paused (the primary act), else Test (this record's first act that is not
  // danger); Reconnect and Pause (danger) — and Test while Resume leads — are lines of the band's ⋯, with the same words and held reasons.
  const lines = tester ? connectionTestLines(tester.model, tester.actions, th) : null
  const switchHeld = verb === 'pause' && neverPaused(account) ? t('conn.pause.never') : model.can.manage ? null : tAdmin('held.needs', { right: t('conn.right.manage') })
  // owr-b-28 (28.1; look B-18; prototype v2.css:97 `.band .acts .btn.primary`): Test, the ONE main, is the primary.
  const testMain = tester ? (
    <ConnectionTest model={tester.model} actions={tester.actions} place="band" />
  ) : (
    <Button size="sm" variant="primary" heldReason={t('conn.test.held')}>
      {t('conn.test.action')}
    </Button>
  )
  const more: MenuItemDef[] = [
    ...(verb === 'resume' && lines ? [lines.test] : []),
    ...(lines ? [lines.reconnect] : []),
    ...(verb === 'pause' ? [{ id: 'pause', label: t('conn.pause.action'), tone: 'danger' as const, disabled: switchHeld !== null, ...(switchHeld ? { description: switchHeld } : {}), onSelect: () => actions?.onConfirm?.({ accountId: account.id, pause: true }) }] : []),
  ]
  return (
    <>
      <RecordFrame
        {...frame}
        thread={thread ?? null}
        record={thread ? { type: 'IntegrationAccount', id: account.id } : undefined /* owr-b-6a (D12, R8): the page names its record — its conversation lives in the office chat panel, so the band draws no Chat */}
        band={{
          back: backLink,
          // owr-b-6a (plan § 3 D12; the band rule ui.js:164-168): ‹ Connections · the provider · "label · company" in plain words · ONE pill
          // (its state) · the mode chip, outlined in its tone · ONE main · ⋯ (Reconnect, Pause, the shell's Print INSIDE it, Keyboard).
          // owr-b-22b (B4; brief owr-b-22): the long service name gives its provider (the part in brackets) to the plain words: the
          // title "File storage", the ref "Cloudflare R2 · <label> · <company>". The mode stays the ONE flag (a fake │ test mode is a state).
          title: named.title,
          ref: [named.sub, labelShown(account, t), model.companyName ?? t('conn.everyCompany')].filter(Boolean).join(' · '),
          status: <Pill tone={state.tone} className={chipClassOf(state.tone)}>{state.words}</Pill>,
          meta: <Tag tone={MODE_TONE[mode]} className={chipClassOf(MODE_TONE[mode])}>{t(`conn.mode.${mode}`)}</Tag>,
          primary:
            verb === 'resume' ? (
              <Button size="sm" variant="primary" onClick={() => actions?.onConfirm?.({ accountId: account.id, pause: false })} heldReason={switchHeld}>
                {t('conn.resume.action')}
              </Button>
            ) : (
              testMain
            ),
          more,
          moreLabel: tAdmin('common.moreFor', { name: labelShown(account, t) }),
          design: true,
        }}
      >
        <div className="fw-adm">
          <Tabs ariaLabel={tAdmin('record.tabsLabel')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" />
          {/* B-TH-269: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
          <RecordNotices>
            {model.notice && <ConnNotice notice={model.notice} onDismiss={actions?.onDismissNotice} />}
            {account.status === 'PAUSED' && <Banner tone="warning" title={t('conn.pausedBanner')} />}
            {account.status === 'DISABLED' && <Banner tone="neutral" title={t('conn.disabledBanner')} />}
            {isTestMode(mode) && account.status !== 'DISABLED' && <Banner tone="info" title={t(`conn.modeBanner.${mode}`)} />}
          </RecordNotices>
          {model.tab === 'overview' && <OverviewTab model={model} account={account} testCard={testCard} />}
          {model.tab === 'settings' && <SettingsTab model={model} account={account} />}
          {model.tab === 'calls' && <CallsTab model={model} actions={actions} />}
          {model.tab === 'inbound' && <InboundTab model={model} account={account} actions={actions} />}
        </div>
      </RecordFrame>
      {tester && <ConnectionTestAnswer model={tester.model} actions={tester.actions} /> /* owr-b-6a: the test's answer, once (Test is the band's main or a ⋯ line) */}
      <SwitchConfirm confirm={model.confirm ?? null} account={model.confirm ? account : null} busy={!!model.busy} problem={model.dialogProblem ?? null} onClose={() => actions?.onConfirm?.(null)} onSwitch={actions?.onSwitch} />
    </>
  )
}

function OverviewTab({ model, account, testCard }: { model: ConnectionRecordModel; account: IntegrationAccount; testCard?: ReactNode }) {
  const t = useT('admin-connections')
  const locale = useLocale()
  const limits = account.limits
  return (
    <div className="fw-adm-stack">
      <Card header={t('conn.overview.title')} headingLevel={2} padded>
        <div className="fw-adm-stack">
          <p className="fw-adm-intro">{t(`conn.provider.${account.provider}.for`)}</p>
          <KeyValue
            columns={2}
            labelCase="sentence"
            items={[
              { label: t('conn.col.mode'), value: t(`conn.mode.${modeShown(account)}`), hint: t(`conn.modeHint.${modeShown(account)}`) },
              { label: t('conn.overview.lastOk'), value: account.lastOkAt ? formatDateTime(account.lastOkAt, { locale }) : t('conn.overview.never') },
              { label: t('conn.overview.lastError'), value: account.lastErrorAt ? formatDateTime(account.lastErrorAt, { locale }) : t('conn.overview.noError') },
              {
                label: t('conn.col.calls'),
                value: t('conn.callCount', { count: account.calls24h.total }),
                hint: account.calls24h.failed > 0 ? t('conn.callsFailed', { count: account.calls24h.failed }) : t('conn.overview.noFailures'),
              },
              { label: t('conn.overview.waiting'), value: account.inboundWaiting > 0 ? t('conn.waiting', { count: account.inboundWaiting }) : t('conn.overview.noneWaiting') },
            ]}
          />
          {account.lastError && (
            <div className="fw-adm-cell">
              <span className="fw-adm-hint">{t('conn.lastErrorSaid')}</span>
              <q className="fw-adm-conn-error">{account.lastError}</q>
            </div>
          )}
        </div>
      </Card>
      <Card header={t('conn.limits.title')} description={t('conn.limits.intro')} headingLevel={2} padded>
        <KeyValue
          columns={2}
          labelCase="sentence"
          items={[
            { label: t('conn.limits.rate'), value: t('conn.limits.rateValue', { perMinute: formatNumber(limits.ratePerMinute, locale), burst: formatNumber(limits.burst, locale) }) },
            { label: t('conn.limits.timeout'), value: t('conn.limits.seconds', { seconds: formatNumber(limits.timeoutMs / 1000, locale, { maximumFractionDigits: 1 }) }) },
            { label: t('conn.limits.circuit'), value: t('conn.limits.circuitValue', { seconds: formatNumber(limits.circuitCooldownSeconds, locale), failures: formatNumber(limits.circuitFailureThreshold, locale) }) },
          ]}
        />
      </Card>
      <Card header={t('conn.test.title')} headingLevel={2} padded>
        <div className="fw-adm-danger-row">
          <div>
            <span className="fw-adm-hint">{t('conn.test.body')}</span>
          </div>
          {testCard ?? (
            <Button size="sm" heldReason={t('conn.test.held')}>
              {t('conn.test.action')}
            </Button>
          )}
        </div>
      </Card>
      {!model.can.manage && <p className="fw-adm-hint">{t('conn.readOnly')}</p>}
    </div>
  )
}

function SettingsTab({ model, account }: { model: ConnectionRecordModel; account: IntegrationAccount }) {
  const t = useT('admin-connections')
  const locale = useLocale()
  const settings = Object.entries(account.settings)
  const known = (key: string) => (KNOWN_SETTINGS as readonly string[]).includes(key)
  return (
    <div className="fw-adm-stack">
      <Card header={t('conn.settings.title')} description={t('conn.settings.intro')} headingLevel={2} padded>
        <KeyValue
          columns={2}
          labelCase="sentence"
          items={[
            { label: t('conn.settings.label'), value: labelShown(account, t) },
            { label: t('conn.settings.code'), value: <span className="fw-adm-code">{account.code}</span> },
            { label: t('conn.col.company'), value: model.companyName ?? t('conn.everyCompany') },
            { label: t('conn.col.mode'), value: t(`conn.mode.${modeShown(account)}`) },
            { label: t('conn.settings.created'), value: formatDateTime(account.createdAt, { locale }) },
            { label: t('conn.settings.changed'), value: formatDateTime(account.updatedAt, { locale }) },
            ...settings.map(([key, value]) => ({
              label: known(key) ? t(`conn.setting.${key}`) : <span className="fw-adm-code">{key}</span>,
              value: value === null || value === '' ? '—' : <span className="fw-adm-code">{String(value)}</span>,
            })),
          ]}
        />
        {settings.length === 0 && <p className="fw-adm-hint">{t('conn.settings.none')}</p>}
        {account.inboundPath && (
          <div className="fw-adm-cell">
            <span className="fw-adm-hint">{t('conn.settings.inboundPath')}</span>
            <span className="fw-adm-code">{account.inboundPath}</span>
          </div>
        )}
      </Card>
      <Card header={t('conn.secrets.title')} description={t('conn.secrets.intro')} headingLevel={2} padded>
        <div className="fw-adm-stack">
          <SecretField label={t('conn.secrets.credentials')} state={account.credentials} replaceHeld={t('conn.secret.replaceHeld')} />
          <SecretField label={t('conn.secrets.webhook')} state={account.webhookSecret} replaceHeld={t('conn.secret.replaceHeld')} />
        </div>
      </Card>
    </div>
  )
}

/** The call ledger's columns (one call per row, newest first). */
export function useCallColumns(): ColDef<IntegrationCall>[] {
  const t = useT('admin-connections')
  const locale = useLocale()
  return useMemo<ColDef<IntegrationCall>[]>(() => {
    const reason = (code: string | null) => (code ? ((KNOWN_REASONS as readonly string[]).includes(code) ? t(`conn.reason.${code}`) : code) : null)
    return [
      { colId: 'time', headerName: t('conn.calls.col.time'), flex: 1.1, minWidth: 160, valueGetter: ({ data }) => (data ? formatDateTime(data.startedAt, { locale }) : '') },
      { colId: 'operation', headerName: t('conn.calls.col.operation'), flex: 1.2, minWidth: 170, cellClass: 'fw-adm-code', valueGetter: ({ data }) => data?.operation ?? '' },
      {
        colId: 'state',
        headerName: t('conn.calls.col.state'),
        flex: 0.9,
        minWidth: 130,
        cellRenderer: ({ data }: ICellRendererParams<IntegrationCall>) => (data ? <Pill tone={CALL_TONE[data.status] ?? 'neutral'}>{t(`conn.callState.${data.status}`)}</Pill> : null),
      },
      { colId: 'http', headerName: t('conn.calls.col.http'), flex: 0.5, minWidth: 80, valueGetter: ({ data }) => (data ? (data.httpStatus === null ? '—' : String(data.httpStatus)) : '') },
      { colId: 'duration', headerName: t('conn.calls.col.duration'), flex: 0.7, minWidth: 100, valueGetter: ({ data }) => (data ? t('conn.calls.ms', { ms: formatNumber(data.durationMs, locale) }) : '') },
      { colId: 'tries', headerName: t('conn.calls.col.tries'), flex: 0.5, minWidth: 80, valueGetter: ({ data }) => (data ? String(data.attempts) : '') },
      {
        colId: 'summary',
        headerName: t('conn.calls.col.summary'),
        flex: 2,
        minWidth: 240,
        cellRenderer: ({ data }: ICellRendererParams<IntegrationCall>) => {
          if (!data) return null
          if (!FAILED_CALL.has(data.status)) return '—'
          const why = reason(data.reason)
          return (
            <span className="fw-adm-two">
              {why && <span>{why}</span>}
              {data.error && (
                <q className="fw-adm-conn-error" title={data.error}>
                  {data.error}
                </q>
              )}
            </span>
          )
        },
      },
    ]
  }, [t, locale])
}

function CallsTab({ model, actions }: { model: ConnectionRecordModel; actions?: ConnectionRecordActions }) {
  const t = useT('admin-connections')
  const tAdmin = useT('admin')
  const columns = useCallColumns()
  const { onHelp, help } = useKeysHelp([], false)
  const items = model.calls.items
  const state: ReactNode = model.calls.problem ? (
    <FrameState problem={model.calls.problem} onRetry={actions?.onRetryCalls} />
  ) : items && items.length === 0 ? (
    <EmptyState title={t(model.failedOnly ? 'conn.calls.noFailures' : 'conn.calls.empty')} description={t('conn.calls.emptyBody')} />
  ) : undefined
  return (
    <div className="fw-adm-stack">
      <ListFrame<IntegrationCall>
        label={t('conn.calls.tableLabel')}
        rows={model.calls.problem ? [] : items}
        rowId={(call) => call.id}
        columns={columns}
        count={items ? t('conn.calls.count', { count: items.length }) : '—'}
        tools={
          <SegmentedControl
            ariaLabel={t('conn.calls.filter')}
            size="sm"
            value={model.failedOnly ? 'failed' : 'all'}
            onChange={(value) => actions?.onFailedOnly?.(value === 'failed')}
            options={[
              { value: 'all', label: t('conn.calls.all') },
              { value: 'failed', label: t('conn.calls.failedOnly') },
            ]}
          />
        }
        more={items && items.length > 0 && model.calls.more ? { label: t('conn.showOlder'), onMore: () => actions?.onMoreCalls?.(), held: model.calls.loadingMore ? tAdmin('list.loading') : null } : null}
        onHelp={onHelp}
        state={state}
      />
      {help}
      <p className="fw-adm-hint">{t('conn.calls.privacy')}</p>
    </div>
  )
}

/** The received messages' columns (one webhook delivery per row, newest first; never its content). */
export function useInboundColumns(): ColDef<InboundDelivery>[] {
  const t = useT('admin-connections')
  const locale = useLocale()
  return useMemo<ColDef<InboundDelivery>[]>(
    () => [
      { colId: 'time', headerName: t('conn.calls.col.time'), flex: 1.1, minWidth: 160, valueGetter: ({ data }) => (data ? formatDateTime(data.receivedAt, { locale }) : '') },
      { colId: 'event', headerName: t('conn.inbound.col.event'), flex: 1.2, minWidth: 170, cellClass: 'fw-adm-code', valueGetter: ({ data }) => (data ? (data.eventType ?? '—') : '') },
      {
        colId: 'verified',
        headerName: t('conn.inbound.col.verified'),
        flex: 0.9,
        minWidth: 150,
        cellRenderer: ({ data }: ICellRendererParams<InboundDelivery>) =>
          data ? data.verified ? <Tag tone="success">{t('conn.inbound.verified')}</Tag> : <Tag tone="danger">{t('conn.inbound.notVerified')}</Tag> : null,
      },
      {
        colId: 'state',
        headerName: t('conn.calls.col.state'),
        flex: 0.9,
        minWidth: 120,
        cellRenderer: ({ data }: ICellRendererParams<InboundDelivery>) => (data ? <Pill tone={INBOUND_TONE[data.status] ?? 'neutral'}>{t(`conn.inboundState.${data.status}`)}</Pill> : null),
      },
      { colId: 'tries', headerName: t('conn.calls.col.tries'), flex: 0.5, minWidth: 80, valueGetter: ({ data }) => (data ? String(data.attempts) : '') },
      { colId: 'processed', headerName: t('conn.inbound.col.processed'), flex: 1.1, minWidth: 160, valueGetter: ({ data }) => (data ? (data.processedAt ? formatDateTime(data.processedAt, { locale }) : '—') : '') },
      {
        colId: 'error',
        headerName: t('conn.inbound.col.error'),
        flex: 1.6,
        minWidth: 220,
        cellRenderer: ({ data }: ICellRendererParams<InboundDelivery>) =>
          data ? data.error ? (
            <q className="fw-adm-conn-error fw-adm-ellipsis" title={data.error}>
              {data.error}
            </q>
          ) : '—' : null,
      },
    ],
    [t, locale],
  )
}

function InboundTab({ model, account, actions }: { model: ConnectionRecordModel; account: IntegrationAccount; actions?: ConnectionRecordActions }) {
  const t = useT('admin-connections')
  const tAdmin = useT('admin')
  const columns = useInboundColumns()
  const { onHelp, help } = useKeysHelp([], false)
  const items = model.inbound.items
  const state: ReactNode = model.inbound.problem ? (
    <FrameState problem={model.inbound.problem} onRetry={actions?.onRetryInbound} />
  ) : items && items.length === 0 ? (
    <EmptyState title={t('conn.inbound.empty')} description={t('conn.inbound.emptyBody')} />
  ) : undefined
  return (
    <div className="fw-adm-stack">
      {!account.inboundPath && <Banner tone="info" title={t('conn.inbound.none')} />}
      <ListFrame<InboundDelivery>
        label={t('conn.inbound.tableLabel')}
        rows={model.inbound.problem ? [] : items}
        rowId={(delivery) => delivery.id}
        columns={columns}
        count={items ? t('conn.inbound.count', { count: items.length }) : '—'}
        tools={
          <SegmentedControl
            ariaLabel={t('conn.inbound.filter')}
            size="sm"
            wrap
            value={model.inboundStatus ?? 'all'}
            onChange={(value) => actions?.onInboundStatus?.(value === 'all' ? null : (value as ConnectionRecordModel['inboundStatus']))}
            options={[{ value: 'all', label: t('conn.calls.all') }, ...INBOUND_STATUSES.map((status) => ({ value: status, label: t(`conn.inboundState.${status}`) }))]}
          />
        }
        more={items && items.length > 0 && model.inbound.more ? { label: t('conn.showOlder'), onMore: () => actions?.onMoreInbound?.(), held: model.inbound.loadingMore ? tAdmin('list.loading') : null } : null}
        onHelp={onHelp}
        state={state}
      />
      {help}
      <p className="fw-adm-hint">{t('conn.inbound.privacy')}</p>
    </div>
  )
}
