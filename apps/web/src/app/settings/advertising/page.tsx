'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  BarChart3, CheckCircle2, AlertCircle, Loader2,
  Trash2, RefreshCw, Zap, Lock, Rocket, Undo2, ListChecks,
} from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { Banner, useActionConfirm } from '@/design-system/components'
import { Button, Pill } from '@/design-system/primitives'
import { accountDisplayName } from '@/design-system/lib'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import {
  ADS_ACCOUNT_STATE_LABEL, adsAccountStateOf, adsAccountStateTone, canOfferPromote, nextStepText, readActionFor, readConfirmImpact,
} from './adsReadState'
import '@/design-system/styles/tokens.css'
import '@/design-system/styles/components.css'
import styles from './advertising.module.css'

interface AdsConnection {
  id: string
  profileId: string
  marketplace: string
  region: string
  accountLabel: string | null
  mode: string
  writesEnabledAt: string | null
  lastWriteAt: string | null
  isActive: boolean
  lastVerifiedAt: string | null
  lastErrorAt: string | null
  lastError: string | null
}

/**
 * Ads wave 4a — one state per account, from the fields every ads job reads (adsReadState.ts): "Live · writes on",
 * "Reading only" or "Not read". It replaced a badge that called a reading account "Sandbox" and a production account
 * without writes "Live (read-only)"; a row's mode is shown beside it as a plain fact.
 */
function AccountStatePill({ conn }: { conn: AdsConnection }) {
  const state = adsAccountStateOf(conn)
  return <Pill tone={adsAccountStateTone(state)} size="sm">{ADS_ACCOUNT_STATE_LABEL[state]}</Pill>
}

export default function AdvertisingSettingsPage() {
  const [connections, setConnections] = useState<AdsConnection[]>([])
  // `null` until the server has told us. Defaulting to 'sandbox' made the page assert
  // "Sandbox mode active — API calls return fixture data" before it had asked, and it
  // would have kept saying so if the request failed. An unknown is not a sandbox.
  const [adsMode, setAdsMode] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [testing, setTesting] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null) // MM — profileId being promoted/allowlisted
  // Ads wave 4a — the reading switch: one confirmation, then one keyed command per press.
  const readConfirm = useActionConfirm()
  const [readNotice, setReadNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)

  const fetchConnections = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`${getBackendUrl()}/api/advertising/connections`)
      if (res.ok) {
        const data = await res.json()
        setConnections(data.items ?? [])
        setAdsMode(data.adsMode ?? 'sandbox')
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchConnections() }, [fetchConnections])

  const handleTest = async (profileId: string) => {
    setTesting(profileId)
    setTestResult(null)
    try {
      const res = await fetch(`${getBackendUrl()}/api/advertising/ads-connection/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId }),
      })
      const data = await res.json()
      setTestResult({
        ok: data.ok,
        message: data.ok
          ? `Connected — ${data.profileCount} profile(s) visible`
          : (data.error ?? 'Test failed'),
      })
    } finally {
      setTesting(null)
    }
  }

  const handleDelete = async (profileId: string) => {
    const connection = connections.find((c) => c.profileId === profileId)
    const name = accountDisplayName({ channel: 'AMAZON_ADS', label: connection?.accountLabel ?? '' })
    if (!confirm(`Remove connection for ${name}?`)) return
    await fetch(`${getBackendUrl()}/api/advertising/connections/${profileId}`, { method: 'DELETE' })
    fetchConnections()
  }

  const handleEnableWrites = async (profileId: string) => {
    if (!confirm('Enable live writes? This will allow the system to change bids and budgets on Amazon.')) return
    // Two-step: preview-writes (REQUIRES the connection already be production — promote it
    // first via "Promote to production") issues a token, then enable-writes commits it.
    const previewRes = await fetch(`${getBackendUrl()}/api/advertising/connection/preview-writes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId }),
    })
    const previewData = await previewRes.json().catch(() => ({}))
    if (!previewRes.ok) {
      alert(`Preview failed: ${previewData.error ?? 'unknown error'}`)
      return
    }
    // enable-writes requires the one-time token preview issued (NOT profileId) — that's
    // the two-step safety handshake. Thread it through (the bug was sending profileId).
    const writeRes = await fetch(`${getBackendUrl()}/api/advertising/connection/enable-writes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmationToken: previewData.confirmationToken }),
    })
    if (writeRes.ok) {
      fetchConnections()
    } else {
      const d = await writeRes.json()
      alert(`Enable writes failed: ${d.error ?? 'unknown error'}`)
    }
  }

  const handleDisableWrites = async (profileId: string) => {
    await fetch(`${getBackendUrl()}/api/advertising/connection/disable-writes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileId }),
    })
    fetchConnections()
  }

  // MM.1 — promote a sandbox connection to production (or demote back). Production is the
  // precondition for "Enable writes" — without it, that flow 409s. Demoting clears writes.
  const handleSetMode = async (profileId: string, marketplace: string, mode: 'production' | 'sandbox') => {
    const msg = mode === 'production'
      ? `Promote ${marketplace} to PRODUCTION? Real API calls will be possible for this market (you still must Enable writes + allowlist campaigns before any bid changes go live).`
      : `Switch ${marketplace} back to SANDBOX? This also disables live writes immediately.`
    if (!confirm(msg)) return
    setBusyAction(profileId)
    try {
      const res = await fetch(`${getBackendUrl()}/api/advertising/connection/set-mode`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId, mode }),
      })
      if (!res.ok) { const d = await res.json().catch(() => ({})); alert(`Set mode failed: ${d.error ?? res.status}`) }
      await fetchConnections()
    } finally { setBusyAction(null) }
  }

  // Ads wave 4a — "Read this market's data" / "Stop reading": sets only whether Nexus reads the account. Mode, writes
  // and the campaign allowlist stay as they are, so reading never turns into spending (the confirmation says so).
  const handleSetReading = async (conn: AdsConnection, action: 'read' | 'stop') => {
    if (!(await readConfirm.ask(readConfirmImpact(conn, action)))) return
    setBusyAction(conn.profileId)
    setReadNotice(null)
    try {
      const { response, body } = await sendCommand<{ message?: string; error?: string }>(
        commandKeyFor(`ads-read:${conn.profileId}`),
        `${getBackendUrl()}/api/advertising/connection/set-active`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileId: conn.profileId, isActive: action === 'read' }) },
      )
      if (!response.ok) {
        setReadNotice({ tone: 'danger', text: body?.message ?? body?.error ?? `Could not change reading (${response.status}).` })
      } else {
        setReadNotice({
          tone: 'success',
          text: action === 'read'
            ? `Nexus now reads ${conn.marketplace}. Its data arrives with the next sync runs. Writes stay off.`
            : `Nexus stopped reading ${conn.marketplace}. Writes stay off.`,
        })
      }
      await fetchConnections()
    } catch {
      setReadNotice({ tone: 'danger', text: 'No answer from the server. Press again: the same press is never applied twice.' })
    } finally { setBusyAction(null) }
  }

  // MM.2 — allowlist every campaign in a marketplace in one shot (vs per-campaign).
  const handleBulkAllowlist = async (profileId: string, marketplace: string, enabled: boolean) => {
    if (enabled && !confirm(`Allowlist ALL ${marketplace} campaigns for live writes? Combined with the connection being live, the rank engine + manual edits can then change their bids/budgets on Amazon.`)) return
    setBusyAction(profileId)
    try {
      const res = await fetch(`${getBackendUrl()}/api/advertising/campaigns/live-writes/bulk`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ marketplace, enabled }),
      })
      const d = await res.json().catch(() => ({}))
      if (res.ok) alert(`${enabled ? 'Allowlisted' : 'Removed from allowlist'} ${d.count ?? 0} ${marketplace} campaign(s).`)
      else alert(`Bulk allowlist failed: ${d.error ?? res.status}`)
    } finally { setBusyAction(null) }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <BarChart3 className="h-5 w-5 text-link" />
            <h1 className="text-xl font-semibold text-primary">Amazon Advertising API</h1>
          </div>
          <p className="text-sm text-tertiary">
            Connect your Amazon Advertising account to sync campaigns, pull metrics, and enable
            automated bid management. Profiles are connected through Amazon’s own sign-in on Settings → Channels; credentials live on the connection, never on this page.
          </p>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs">
          <span className={`h-1.5 w-1.5 rounded-full ${adsMode === 'live' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
          <span className="text-secondary">Server mode: <strong>{adsMode ?? 'checking…'}</strong></span>
        </div>
      </div>

      {adsMode === 'sandbox' && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <strong>Sandbox mode active</strong> — credentials are saved but API calls return fixture data.
          Set <code className="font-mono bg-amber-100 px-1 rounded">NEXUS_AMAZON_ADS_MODE=live</code> in
          Railway env vars to activate real API calls.
        </div>
      )}

      {readNotice && (
        <Banner tone={readNotice.tone} onDismiss={() => setReadNotice(null)}>{readNotice.text}</Banner>
      )}
      {readConfirm.element}

      {/* Existing connections */}
      {loading ? (
        <Card><div className="py-8 text-center text-tertiary text-sm flex items-center justify-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div></Card>
      ) : connections.length > 0 ? (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-secondary uppercase tracking-wider">Amazon Ads accounts</h2>
          {connections.map((conn) => (
            <Card key={conn.id}>
              <div className={`flex items-start justify-between gap-4 ${styles.account}`}>
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-primary text-sm truncate">
                      {accountDisplayName({ channel: 'AMAZON_ADS', label: conn.accountLabel ?? '' })}
                    </span>
                    <AccountStatePill conn={conn} />
                  </div>
                  <div className="text-xs text-tertiary space-x-3">
                    <span>Region: {conn.region}</span>
                    <span>Marketplace: {conn.marketplace}</span>
                    <span>Mode: {conn.mode}</span>
                  </div>
                  {conn.lastError && (
                    <div className="flex items-center gap-1 text-xs text-danger-strong">
                      <AlertCircle className="h-3 w-3 flex-shrink-0" />
                      {conn.lastError}
                    </div>
                  )}
                  {testResult && testing === null && (
                    <div className={`flex items-center gap-1 text-xs ${testResult.ok ? 'text-success-strong' : 'text-danger-strong'}`}>
                      {testResult.ok ? <CheckCircle2 className="h-3 w-3" /> : <AlertCircle className="h-3 w-3" />}
                      {testResult.message}
                    </div>
                  )}
                  {/* MM.1 + ads wave 4a — what is true now and the next step: read, then (only to spend) promote, enable writes */}
                  <div className="text-xs text-tertiary">{nextStepText(conn)}</div>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0 flex-wrap justify-end">
                  <button
                    onClick={() => handleTest(conn.profileId)}
                    disabled={testing === conn.profileId}
                    className="inline-flex items-center gap-1 rounded border border-default bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {testing === conn.profileId ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                    Test
                  </button>
                  {/* Ads wave 4a — read this account's data, or stop (never while writes are on) */}
                  {readActionFor(conn) === 'read' && (
                    <Button variant="primary" size="xs" disabled={busyAction === conn.profileId} onClick={() => handleSetReading(conn, 'read')}>
                      Read this market’s data
                    </Button>
                  )}
                  {readActionFor(conn) === 'stop' && (
                    <Button variant="secondary" size="xs" disabled={busyAction === conn.profileId} onClick={() => handleSetReading(conn, 'stop')}>
                      Stop reading
                    </Button>
                  )}
                  {/* MM.1 — promote sandbox → production (precondition for Enable writes), or demote back.
                      Ads wave 4a: offered once the account is read — read first, then (only to spend) promote. */}
                  {conn.mode !== 'production' ? (canOfferPromote(conn) && (
                    <button
                      onClick={() => handleSetMode(conn.profileId, conn.marketplace, 'production')}
                      disabled={busyAction === conn.profileId}
                      className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                    >
                      {busyAction === conn.profileId ? <Loader2 className="h-3 w-3 animate-spin" /> : <Rocket className="h-3 w-3" />} Promote to production
                    </button>
                  )) : (
                    <button
                      onClick={() => handleSetMode(conn.profileId, conn.marketplace, 'sandbox')}
                      disabled={busyAction === conn.profileId}
                      className="inline-flex items-center gap-1 rounded border border-default bg-white px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Undo2 className="h-3 w-3" /> Back to sandbox
                    </button>
                  )}
                  {/* writes enable/disable — only meaningful once production */}
                  {conn.mode === 'production' && (conn.writesEnabledAt ? (
                    <button
                      onClick={() => handleDisableWrites(conn.profileId)}
                      className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-xs text-rose-700 hover:bg-rose-100"
                    >
                      <Lock className="h-3 w-3" /> Disable writes
                    </button>
                  ) : (
                    <button
                      onClick={() => handleEnableWrites(conn.profileId)}
                      className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs text-emerald-700 hover:bg-emerald-100"
                    >
                      <Zap className="h-3 w-3" /> Enable writes
                    </button>
                  ))}
                  {/* MM.2 — bulk allowlist this market's campaigns (only once writes are live) */}
                  {conn.writesEnabledAt && (
                    <button
                      onClick={() => handleBulkAllowlist(conn.profileId, conn.marketplace, true)}
                      disabled={busyAction === conn.profileId}
                      className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      {busyAction === conn.profileId ? <Loader2 className="h-3 w-3 animate-spin" /> : <ListChecks className="h-3 w-3" />} Allowlist {conn.marketplace} campaigns
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(conn.profileId)}
                    className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-xs text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : null}

      {/* CX.2 — the manual paste form is retired. Its fields were shaped enough
          like a login that browser autofill filled Profile ID with an email and
          Client ID with a saved password (audit A0). Connecting is now the LWA
          sign-in on Settings → Channels → Connect; nothing here asks for a secret. */}
      <Banner
        tone="info"
        title="Connect Amazon Ads with a sign-in, not a paste"
        action={
          <Button asChild variant="primary" size="sm">
            <Link href="/settings/channels?tab=connect">Open Channels → Connect</Link>
          </Button>
        }
      >
        Amazon Ads profiles are connected through Amazon’s own sign-in (Login with Amazon). The credential form that used to live here is gone; the mode, writes and allowlist controls above are unchanged.
      </Banner>

      {/* Setup guide */}
      <Card>
        <h2 className="text-sm font-semibold text-primary mb-3">Setup Guide</h2>
        <ol className="space-y-2 text-sm text-secondary list-decimal list-inside">
          <li>Go to <strong>advertising.amazon.com → Partner Network → Developer Console</strong></li>
          <li>Register an app with scope <code className="font-mono bg-slate-100 px-1 rounded">advertising::campaign_management</code></li>
          <li>
            Open <strong>Settings → Channels → Connect</strong> and use <strong>Connect with Amazon Ads</strong>.
            You sign in at Amazon; the profiles and their credential arrive on the connection.
          </li>
          <li>Click <strong>Test</strong> to verify the connection works</li>
          <li>Set <code className="font-mono bg-slate-100 px-1 rounded">NEXUS_AMAZON_ADS_MODE=live</code> in Railway env vars</li>
          <li>Once metrics are flowing, use <strong>Enable writes</strong> to allow bid automation</li>
        </ol>
      </Card>
    </div>
  )
}
