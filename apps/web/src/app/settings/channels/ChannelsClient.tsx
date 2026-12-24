'use client'

/**
 * CX.2 — /settings/channels on the design system.
 *
 * One route, five tabs (URL-synced `?tab=`): Accounts (the honest rows),
 * Connect (catalogue-driven), Health (P3.6 — the four numbers against a target),
 * Ingress (P2.8), Diagnostics (live checks + ledger). The popup bridge is one hook
 * shared by Accounts' Reconnect and Connect's buttons.
 * Spec: docs/2026-08-29-cx2-channels-ui.md.
 */

import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { Tabs, Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useProfileScope } from '@/app/_shared/ProfileScope'
import { WORKSPACES_ENABLED } from '@/lib/workspaces/paths'
import { useAccounts, useAdsConnections, useCatalogue, useGoogleAccounts, useMetaConnections, type CatalogueChannel } from './channels-data'
import type { GoogleAccount } from '@/lib/google-ads/contract'
import type { MetaConnection } from '@/lib/meta-ads/contract'
import { GoogleAccountsDialog } from './GoogleAccountsDialog'
import { GOOGLE_KEY, savedNotice } from './google-selection'
import { MetaAccountsDialog } from './MetaAccountsDialog'
import { MetaCredentialsDialog } from './MetaCredentialsDialog'
import { metaConnectedNotice, metaSavedNotice } from './meta-selection'
import { useConnectPopup, type StartOptions } from './useConnectPopup'
import { ConnectAccountDialog } from './ConnectAccountDialog'
import { AccountsTab } from './AccountsTab'
import { reconnectPlan } from './reconnectPlan'
import { ConnectTab } from './ConnectTab'
import { DiagnosticsTab } from './DiagnosticsTab'
import { IngressTab } from './IngressTab'
import { HealthTab } from './HealthTab'
import './channels.css'

type Tab = 'accounts' | 'connect' | 'health' | 'ingress' | 'diagnostics'
const TAB_IDS: Tab[] = ['accounts', 'connect', 'health', 'ingress', 'diagnostics']

export function ChannelsClient() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const tabParam = searchParams.get('tab')
  const tab: Tab = TAB_IDS.includes(tabParam as Tab) ? (tabParam as Tab) : 'accounts'
  const setTab = useCallback(
    (t: string) => {
      const next = new URLSearchParams(searchParams.toString())
      if (t === 'accounts') next.delete('tab')
      else next.set('tab', t)
      const qs = next.toString()
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
    },
    [router, pathname, searchParams],
  )

  const [reload, setReload] = useState(0)
  const bump = useCallback(() => setReload((n) => n + 1), [])
  const { profiles, activeProfile } = useProfileScope()
  const [connectionProfile, setConnectionProfile] = useState<{ id: string; name: string } | null>(null)
  const [pending, setPending] = useState<{ channel: CatalogueChannel; options: StartOptions; accountLabel?: string } | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'danger'; title: string; text?: string; workspaceId?: string } | null>(null)
  // Google Ads step 1a — "Choose Google accounts" for one Google sign-in (after it connects, or from its card).
  const [googleChoice, setGoogleChoice] = useState<{ connectionId: string; current: GoogleAccount | null } | null>(null)
  // Meta ads step 1 — Meta has no sign-in popup: "Connect Meta" / "Replace credentials" take the business's app id, app
  // secret and system-user token (connectionId null = a new connection), then "Choose Meta assets".
  const [metaCredentials, setMetaCredentials] = useState<{ connectionId: string | null; appId: string | null } | null>(null)
  const [metaChoice, setMetaChoice] = useState<{ connectionId: string; current: MetaConnection | null } | null>(null)

  const accounts = useAccounts(reload, true, activeProfile?.id)
  const catalogue = useCatalogue()
  const ads = useAdsConnections(reload, activeProfile?.id)
  const google = useGoogleAccounts(reload, activeProfile?.id)
  const meta = useMetaConnections(reload, activeProfile?.id)

  const popup = useConnectPopup(
    (m) => {
      const destination = connectionProfile?.id === m.workspaceId ? connectionProfile : profiles.find(profile => profile.id === m.workspaceId)
      if (!WORKSPACES_ENABLED || m.workspaceId === activeProfile?.id) bump()
      const drift = m.scopeDrift?.length ?? 0
      const displayName = catalogue.data?.find((entry) => entry.channelType === m.channel)?.displayName
        ?? (m.channel === 'EBAY' ? 'eBay' : m.channel)
      // Google: the sign-in alone reads nothing. Ask at once which Google Ads account Nexus reads — in THIS business
      // only (a sign-in placed in another business is chosen from that business's page).
      const isGoogle = m.channelKey === GOOGLE_KEY || m.channel === GOOGLE_KEY
      const here = !WORKSPACES_ENABLED || m.workspaceId === activeProfile?.id
      if (isGoogle && m.connectionId && here) {
        setGoogleChoice({ connectionId: m.connectionId, current: google.data?.items.find((item) => item.connectionId === m.connectionId) ?? null })
        setNotice({
          tone: drift ? 'info' : 'success',
          title: `Google account ${m.placement === 'reconsent' ? 'reconnected' : 'connected'}.`,
          text: ['Choose which Google Ads account Nexus reads.', drift ? `${drift} permission${drift === 1 ? ' was' : 's were'} not granted — use Reconnect to grant ${drift === 1 ? 'it' : 'them'}.` : ''].filter(Boolean).join(' '),
        })
        return
      }
      setNotice({
        tone: drift ? 'info' : 'success',
        title: `${displayName} account ${m.placement === 'verified' ? 'verified' : m.placement === 'reconsent' ? 'reconnected' : 'connected'}${m.sellerName ? `: ${m.sellerName}` : ''}.`,
        text: [destination ? `Connected to ${destination.name}.` : '', drift ? `${drift} permission${drift === 1 ? ' was' : 's were'} not granted — use Reconnect to grant ${drift === 1 ? 'it' : 'them'}.` : ''].filter(Boolean).join(' ') || undefined,
        workspaceId: WORKSPACES_ENABLED && destination && destination.id !== activeProfile?.id ? destination.id : undefined,
      })
    },
    // A legacy popup (Amazon Ads) closes without a message; refetch so whatever it
    // wrote shows, and say only what we know.
    (attempt) => {
      bump()
      if (attempt.channelKey !== 'AMAZON_ADS') {
        setNotice({ tone: 'info', title: 'Sign-in was not completed.', text: 'No account access was changed. You can start again when you are ready.' })
      }
    },
  )

  const requestConnection = (key: string, options: StartOptions) => {
    if (popup.connecting) return
    popup.clearError()
    const channel = catalogue.data?.find(item => item.key === key && item.available)
    if (!channel) return
    if (channel.connectMode === 'token_entry') {
      const target = options.intent === 'reconnect' ? options.targetConnectionId ?? null : null
      setMetaCredentials({ connectionId: target, appId: meta.data?.items.find((item) => item.connectionId === target)?.appId ?? null })
      return
    }
    // Shopify, Etsy and Google check server setup before sign-in, including single-profile mode.
    // Shopify also collects the permanent domain used to choose its provider host.
    if (!WORKSPACES_ENABLED && channel.key !== 'SHOPIFY' && channel.key !== 'ETSY' && channel.key !== GOOGLE_KEY) { void popup.start(key, options); return }
    const account = accounts.data?.accounts.find(item => item.id === options.targetConnectionId)
    setPending({ channel, options: { ...options, workspaceId: activeProfile?.id, region: options.region ?? account?.region }, accountLabel: account?.label })
  }

  // "Sign in again" of the red bar, the bell and the e-mail: `?reconnect=<account>` opens that account's sign-in at once.
  // The word leaves the address, so a reload does not open it again. An account that works again needs nobody.
  const reconnectId = searchParams.get('reconnect')
  useEffect(() => {
    if (!reconnectId || !accounts.data || !catalogue.data) return
    const next = new URLSearchParams(searchParams.toString())
    next.delete('reconnect')
    router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false })
    const plan = reconnectPlan(accounts.data.accounts, catalogue.data, reconnectId)
    if (plan.start) requestConnection(plan.start.key, { intent: 'reconnect', targetConnectionId: reconnectId, region: plan.start.region })
    else setNotice(plan.notice)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per word in the address; the rest is read as it stands
  }, [reconnectId, accounts.data, catalogue.data])

  const tabs = [
    { id: 'accounts', label: 'Accounts', count: accounts.data ? accounts.data.accounts.length : null },
    { id: 'connect', label: 'Connect', count: catalogue.data ? catalogue.data.filter((c) => c.available).length : null },
    // P2.8 — Ingress sits before Diagnostics: it answers "did anything arrive, and what
    // became of it", which is the question asked first when a channel goes quiet.
    { id: 'health', label: 'Health' },
    { id: 'ingress', label: 'Ingress' },
    { id: 'diagnostics', label: 'Diagnostics' },
  ]

  return (
    <div className="nds-channels">
      {/* No PageHeader: the settings shell already renders the title and the
          nav's description above every settings page — a second copy was the
          same two lines twice on screen (measured on prod 2026-08-29). */}
      <Tabs ariaLabel="Channels sections" tabs={tabs} active={tab} onChange={setTab} overflow="scroll" />

      {((popup.error && !pending) || accounts.error) && (
        <Banner tone="danger" title={popup.error && !pending ? 'Connection failed' : 'Accounts could not be loaded'} onDismiss={popup.error && !pending ? popup.clearError : undefined}>
          {(!pending && popup.error) || accounts.error}
        </Banner>
      )}
      {notice && (
        <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}
          action={notice.workspaceId ? <Button asChild><a href={`/w/${notice.workspaceId}/settings/channels`}>View connected account</a></Button> : undefined}>
          {notice.text}
        </Banner>
      )}

      <section className="nds-channels-panel" role="tabpanel" aria-label={tabs.find((t) => t.id === tab)?.label as string}>
        {tab === 'accounts' && (
          <AccountsTab catalogue={catalogue.data} reloadSignal={reload} onStart={requestConnection} onChanged={bump} />
        )}
        {tab === 'connect' && (
          <ConnectTab
            catalogue={catalogue.data}
            catalogueError={catalogue.error}
            accounts={accounts.data?.accounts.filter(account => account.isActive !== false) ?? []}
            ads={ads.data}
            connecting={popup.connecting}
            onStart={requestConnection}
            google={google.data}
            onChooseGoogle={(account) => setGoogleChoice({ connectionId: account.connectionId, current: account })}
            meta={meta.data}
            onChooseMeta={(connection) => setMetaChoice({ connectionId: connection.connectionId, current: connection })}
          />
        )}
        {tab === 'health' && <HealthTab />}
        {tab === 'ingress' && <IngressTab key={activeProfile?.id ?? 'legacy'} accounts={accounts.data?.accounts ?? []} accountsLoading={accounts.loading} accountsError={accounts.error}
          workspaceId={activeProfile?.id} workspaceName={activeProfile?.name} />}
        {tab === 'diagnostics' && (
          <DiagnosticsTab key={activeProfile?.id ?? 'legacy'} workspaceId={activeProfile?.id} accounts={accounts.data?.accounts.filter(account => account.isActive !== false) ?? []} loading={accounts.loading} onChanged={bump} />
        )}
      </section>
      {googleChoice && <GoogleAccountsDialog connectionId={googleChoice.connectionId} current={googleChoice.current}
        onClose={() => setGoogleChoice(null)}
        onSaved={(account) => { setGoogleChoice(null); setNotice({ tone: 'success', ...savedNotice(account) }); bump() }}
        onReconnect={() => { const target = googleChoice.connectionId; setGoogleChoice(null); requestConnection(GOOGLE_KEY, { intent: 'reconnect', targetConnectionId: target }) }} />}
      {metaCredentials && <MetaCredentialsDialog connectionId={metaCredentials.connectionId} appId={metaCredentials.appId}
        onClose={() => setMetaCredentials(null)}
        onSaved={(answer) => {
          setMetaCredentials(null)
          setNotice({ tone: 'success', ...metaConnectedNotice(answer) })
          if (answer.placement !== 'reconsent' && answer.adAccountsSeen > 0) setMetaChoice({ connectionId: answer.connectionId, current: null })
          bump()
        }} />}
      {metaChoice && <MetaAccountsDialog connectionId={metaChoice.connectionId} current={metaChoice.current}
        onClose={() => setMetaChoice(null)}
        onSaved={(connection) => { setMetaChoice(null); setNotice({ tone: 'success', ...metaSavedNotice(connection) }); bump() }} />}
      {pending && <ConnectAccountDialog channel={pending.channel} options={pending.options} accountLabel={pending.accountLabel}
        busy={!!popup.connecting} error={popup.error} onStart={(options, profile) => { setConnectionProfile(profile ?? null); return popup.start(pending.channel.key, options) }} onClose={() => setPending(null)} />}
    </div>
  )
}
