'use client'

/**
 * Channels — signing in at a channel, connecting a new account, choosing what Google and Meta may read. One flow for every
 * button that starts it: "Sign in again" of the page, of the red bar, the bell and the e-mail (`?reconnect=<account>`),
 * "Add this right" and "Connect a channel" (`?connect=1`).
 *
 * The windows, the pop-up and its answer are the ones the old Connections page used (`settings/channels/`): the return address
 * at the channels must not change. Here they only stand around the new page.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Banner, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useProfileScope } from '@/app/_shared/ProfileScope'
import { ConnectAccountDialog } from '@/app/settings/channels/ConnectAccountDialog'
import { ConnectTab } from '@/app/settings/channels/ConnectTab'
import { GoogleAccountsDialog } from '@/app/settings/channels/GoogleAccountsDialog'
import { MetaAccountsDialog } from '@/app/settings/channels/MetaAccountsDialog'
import { MetaCredentialsDialog } from '@/app/settings/channels/MetaCredentialsDialog'
import { useAccounts, useAdsConnections, useCatalogue, useGoogleAccounts, useMetaConnections, type CatalogueChannel } from '@/app/settings/channels/channels-data'
import { GOOGLE_KEY, savedNotice } from '@/app/settings/channels/google-selection'
import { metaConnectedNotice, metaSavedNotice } from '@/app/settings/channels/meta-selection'
import { reconnectPlan } from '@/app/settings/channels/reconnectPlan'
import { useConnectPopup, type StartOptions } from '@/app/settings/channels/useConnectPopup'
import type { GoogleAccount } from '@/lib/google-ads/contract'
import type { MetaConnection } from '@/lib/meta-ads/contract'
import { WORKSPACES_ENABLED } from '@/lib/workspaces/paths'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import '@/app/settings/channels/channels.css'
import s from './signInFlow.module.css'

type Notice = { tone: 'success' | 'info' | 'danger'; title: string; text?: string; workspaceId?: string }
interface Flow {
  /** Sign in again at one account. */
  again: (accountId: string) => void
  /** The window with every channel. */
  connect: () => void
  chooseGoogle: (account: GoogleAccount) => void
  chooseMeta: (connection: MetaConnection) => void
  replaceMetaKeys: (connectionId: string, appId: string | null) => void
  /** The channel whose window is open now. */
  busy: string | null
  google: GoogleAccount[]
  meta: MetaConnection[]
  catalogue: CatalogueChannel[]
  notice: Notice | null
  closeNotice: () => void
}
const FlowContext = createContext<Flow | null>(null)
export function useSignInFlow(): Flow {
  const flow = useContext(FlowContext)
  if (!flow) throw new Error('This page stands inside SignInFlow (channels/_connect).')
  return flow
}

export function SignInFlow({ onChanged, allowed, children }: { onChanged: () => void; /** This person may connect accounts. */ allowed: boolean; children: ReactNode }) {
  const router = useRouter(), pathname = usePathname(), params = useSearchParams()
  const { profiles, activeProfile } = useProfileScope()
  const [reload, setReload] = useState(0)
  const changed = useCallback(() => { setReload((n) => n + 1); onChanged() }, [onChanged])
  // Without the right the lists answer 403: nothing is read, and every button says who can do it.
  const accounts = useAccounts(reload, true, allowed ? activeProfile?.id : null)
  const catalogue = useCatalogue(allowed)
  const ads = useAdsConnections(reload, allowed ? activeProfile?.id : null), google = useGoogleAccounts(reload, allowed ? activeProfile?.id : null), meta = useMetaConnections(reload, allowed ? activeProfile?.id : null)

  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [pending, setPending] = useState<{ channel: CatalogueChannel; options: StartOptions; accountLabel?: string } | null>(null)
  const [placed, setPlaced] = useState<{ id: string; name: string } | null>(null)
  const [googleChoice, setGoogleChoice] = useState<{ connectionId: string; current: GoogleAccount | null } | null>(null)
  const [metaKeys, setMetaKeys] = useState<{ connectionId: string | null; appId: string | null } | null>(null)
  const [metaChoice, setMetaChoice] = useState<{ connectionId: string; current: MetaConnection | null } | null>(null)

  const popup = useConnectPopup((m) => {
    const there = placed?.id === m.workspaceId ? placed : profiles.find((p) => p.id === m.workspaceId)
    const here = !WORKSPACES_ENABLED || m.workspaceId === activeProfile?.id
    if (here) changed()
    const missing = m.scopeDrift?.length ?? 0
    const name = catalogue.data?.find((c) => c.channelType === m.channel)?.displayName ?? (m.channel === 'EBAY' ? 'eBay' : m.channel)
    const rights = missing ? `${missing} ${missing === 1 ? 'right was' : 'rights were'} not given. Sign in again to give ${missing === 1 ? 'it' : 'them'}.` : ''
    if ((m.channelKey === GOOGLE_KEY || m.channel === GOOGLE_KEY) && m.connectionId && here) {
      setGoogleChoice({ connectionId: m.connectionId, current: google.data?.items.find((i) => i.connectionId === m.connectionId) ?? null })
      setNotice({ tone: missing ? 'info' : 'success', title: 'Google is signed in.', text: ['Choose which Google Ads account Nexus reads.', rights].filter(Boolean).join(' ') })
      return
    }
    setNotice({
      tone: missing ? 'info' : 'success', title: `${name}${m.sellerName ? ` · ${m.sellerName}` : ''} is ${m.placement === 'reconsent' ? 'signed in again' : 'connected'}.`,
      text: [m.placement === 'reconsent' ? 'Waiting changes go out by themselves now.' : '', there && !here ? `It stands in ${there.name}.` : '', rights].filter(Boolean).join(' ') || undefined,
      workspaceId: WORKSPACES_ENABLED && there && !here ? there.id : undefined,
    })
  }, (attempt) => {
    changed()
    if (attempt.channelKey !== 'AMAZON_ADS') setNotice({ tone: 'info', title: 'The sign-in was not finished.', text: 'Nothing changed. Start again when you are ready.' })
  })

  const start = useCallback((key: string, options: StartOptions) => {
    if (popup.connecting) return
    popup.clearError()
    const channel = catalogue.data?.find((c) => c.key === key && c.available)
    if (!channel) return
    setOpen(false)
    if (channel.connectMode === 'token_entry') {
      const target = options.intent === 'reconnect' ? options.targetConnectionId ?? null : null
      setMetaKeys({ connectionId: target, appId: meta.data?.items.find((i) => i.connectionId === target)?.appId ?? null })
      return
    }
    if (!WORKSPACES_ENABLED && !['SHOPIFY', 'ETSY', GOOGLE_KEY].includes(channel.key)) { void popup.start(key, options); return }
    const account = accounts.data?.accounts.find((a) => a.id === options.targetConnectionId)
    setPending({ channel, options: { ...options, workspaceId: activeProfile?.id, region: options.region ?? account?.region }, accountLabel: account?.label })
  }, [popup, catalogue.data, meta.data, accounts.data, activeProfile?.id])

  const again = useCallback((accountId: string) => {
    const account = accounts.data?.accounts.find((a) => a.id === accountId), channel = catalogue.data?.find((c) => c.channelType === account?.channel && c.available)
    if (channel) start(channel.key, { intent: 'reconnect', targetConnectionId: accountId, region: account?.region })
    else setNotice({ tone: 'info', title: account ? `${account.label} cannot be signed in from here.` : 'The account could not be read.', text: account ? 'Its channel is not set up on this server.' : 'Reload the page, then try again.' })
  }, [accounts.data, catalogue.data, start])

  // The words of the address open their window once and leave the address, so a reload does not open it again.
  const reconnect = params.get('reconnect'), wantsConnect = params.get('connect')
  useEffect(() => {
    if ((!reconnect && !wantsConnect) || (reconnect && (!accounts.data || !catalogue.data) && allowed)) return
    const next = new URLSearchParams(params.toString())
    next.delete('reconnect'); next.delete('connect')
    if (reconnect) next.set('account', reconnect)
    router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false })
    if (!allowed) return
    if (wantsConnect) { setOpen(true); return }
    const plan = reconnectPlan(accounts.data!.accounts, catalogue.data!, reconnect!)
    if (plan.start) start(plan.start.key, { intent: 'reconnect', targetConnectionId: reconnect!, region: plan.start.region })
    else setNotice(plan.notice)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per word in the address; the rest is read as it stands
  }, [reconnect, wantsConnect, accounts.data, catalogue.data, allowed])

  const flow = useMemo<Flow>(() => ({
    again, connect: () => setOpen(true), chooseGoogle: (account) => setGoogleChoice({ connectionId: account.connectionId, current: account }), chooseMeta: (connection) => setMetaChoice({ connectionId: connection.connectionId, current: connection }),
    replaceMetaKeys: (connectionId, appId) => setMetaKeys({ connectionId, appId }), busy: popup.connecting, google: google.data?.items ?? [], meta: meta.data?.items ?? [], catalogue: catalogue.data ?? [], notice, closeNotice: () => setNotice(null),
  }), [again, popup.connecting, google.data, meta.data, catalogue.data, notice])

  const connected = accounts.data?.accounts.filter((a) => a.isActive !== false) ?? []
  return (
    <FlowContext.Provider value={flow}>
      {children}
      <Modal open={open} onClose={() => setOpen(false)} size="xl" title="Connect a channel" subtitle="Press a channel. Its own window opens and you sign in there. Nexus never sees your password." footer={<Button onClick={() => setOpen(false)}>Close</Button>}>
        <div className={`nds-channels ${s.connect}`}>
          <ConnectTab catalogue={catalogue.data} catalogueError={catalogue.error} accounts={connected} ads={ads.data} connecting={popup.connecting} onStart={start}
            google={google.data} onChooseGoogle={(a) => { setOpen(false); flow.chooseGoogle(a) }} meta={meta.data} onChooseMeta={(c) => { setOpen(false); flow.chooseMeta(c) }} />
        </div>
      </Modal>
      {googleChoice && <GoogleAccountsDialog connectionId={googleChoice.connectionId} current={googleChoice.current} onClose={() => setGoogleChoice(null)}
        onSaved={(account) => { setGoogleChoice(null); setNotice({ tone: 'success', ...savedNotice(account) }); changed() }}
        onReconnect={() => { const target = googleChoice.connectionId; setGoogleChoice(null); start(GOOGLE_KEY, { intent: 'reconnect', targetConnectionId: target }) }} />}
      {metaKeys && <MetaCredentialsDialog connectionId={metaKeys.connectionId} appId={metaKeys.appId} onClose={() => setMetaKeys(null)}
        onSaved={(answer) => {
          setMetaKeys(null)
          setNotice({ tone: 'success', ...metaConnectedNotice(answer) })
          if (answer.placement !== 'reconsent' && answer.adAccountsSeen > 0) setMetaChoice({ connectionId: answer.connectionId, current: null })
          changed()
        }} />}
      {metaChoice && <MetaAccountsDialog connectionId={metaChoice.connectionId} current={metaChoice.current} onClose={() => setMetaChoice(null)} onSaved={(c) => { setMetaChoice(null); setNotice({ tone: 'success', ...metaSavedNotice(c) }); changed() }} />}
      {pending && <ConnectAccountDialog channel={pending.channel} options={pending.options} accountLabel={pending.accountLabel} busy={!!popup.connecting} error={popup.error}
        onStart={(options, profile) => { setPlaced(profile ?? null); return popup.start(pending.channel.key, options) }} onClose={() => setPending(null)} />}
      {popup.error && !pending && <div className={s.error}><Banner tone="danger" title="The sign-in did not start" onDismiss={popup.clearError}>{popup.error}</Banner></div>}
    </FlowContext.Provider>
  )
}

/** The answer of a finished sign-in, above the open account. */
export function SignInNotice() {
  const { notice, closeNotice } = useSignInFlow()
  if (!notice) return null
  return (
    <Banner tone={notice.tone} title={notice.title} onDismiss={closeNotice} action={notice.workspaceId ? <Button asChild size="sm"><a href={`/w/${notice.workspaceId}/channels`}>Open that business</a></Button> : undefined}>{notice.text}</Banner>
  )
}
