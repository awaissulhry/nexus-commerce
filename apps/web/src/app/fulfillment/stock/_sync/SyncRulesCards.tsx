'use client'

/**
 * ISR v2 ST-13 — the three cards of the old Sync Control page that the "Routes & policies" tab holds until ST-14 rebuilds
 * it (board S16): Location routing, Channel policies and "Your upload vs pool (last 24h)". Moved out of the old
 * `SyncControlClient` unchanged in behaviour and words (the old page imports them back); drawn with DS parts.
 *
 *   usePolicySave   the policy write with its confirm words (the held banner's Release… and a channel's Hold… use it too)
 */
import { useCallback, useMemo, useState } from 'react'
import { Banner } from '@/design-system/components'
import { Listbox } from '@/design-system/components/Listbox'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, Input, Pill } from '@/design-system/primitives'
import { useConfirm } from '@/components/ui/ConfirmProvider'
import { Tip } from '../sync-control/SyncTip'
import { CONTROL_HELP, QUANTITY_CHANNELS, policyMarketFor, policyMarketOptions } from '../sync-control/sync-control-shared'
import { postLocationRoutes, postSyncPolicy } from './syncApi'
import type { SyncLocation, SyncOverview, SyncPolicy } from './syncModel'
import s from './sync.module.css'

export interface PolicyPatch { pushesPaused?: boolean; newListingDefaultMode?: 'FOLLOW' | 'PAUSED' }

/** The confirm of a policy change (the old page's words). */
export function policyConfirmWords(channel: string, marketplace: string, patch: PolicyPatch): { title: string; description: string; scope: string } {
  const scope = `${channel}:${marketplace === '*' ? 'all markets' : marketplace}`
  const description =
    patch.pushesPaused === true
      ? `KILL-SWITCH: the stock sync of ${scope} is held — nothing pushes there until you release it. Current marketplace quantities freeze as they are.`
      : patch.pushesPaused === false
        ? `The stock sync of ${scope} is released — every product in scope recascades to pool truth now.`
        : patch.newListingDefaultMode === 'PAUSED'
          ? `New listings on ${scope} created from now on start with their stock sync held (dark) instead of following the pool. Existing listings are untouched.`
          : `New listings on ${scope} follow the pool from birth again.`
  return { title: `Policy — ${scope}`, description, scope }
}

/** SC.5 — kill-switch + new-listing default, with its confirm. The server deletes an all-default rule. */
export function usePolicySave({ notify, onSaved, setBusy }: { notify: (msg: string) => void; onSaved: () => void; setBusy: (busy: boolean) => void }) {
  const confirm = useConfirm()
  return useCallback(async (channel: string, marketplace: string, patch: PolicyPatch, channelConnectionId?: string | null) => {
    const words = policyConfirmWords(channel, marketplace, patch)
    const ok = await confirm({ title: words.title, description: words.description, confirmLabel: 'Apply policy' })
    if (!ok) return
    setBusy(true)
    try {
      const { status, body } = await postSyncPolicy({ channel, marketplace, ...(channelConnectionId ? { channelConnectionId } : {}), ...patch })
      const data = (body ?? {}) as { error?: string; recascadeQueued?: number }
      if (status < 200 || status >= 300) throw new Error(data.error ?? `HTTP ${status}`)
      notify(`Policy saved for ${words.scope}${data.recascadeQueued ? ` — recascading ${data.recascadeQueued} product(s)` : ''}.`)
      onSaved()
    } catch (e) {
      notify(`Policy save failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }, [confirm, notify, onSaved, setBusy])
}

const LOCATION_KEY = (l: SyncLocation) => l.code
const POLICY_KEY = (p: SyncPolicy) => `${p.channel}-${p.marketplace}-${p.channelConnectionId ?? ''}`
type Upload = NonNullable<SyncOverview['uploadVsPool']>[number]
const UPLOAD_KEY = (u: Upload) => u.id

export interface SyncRulesCardsProps {
  overview: SyncOverview | null
  notify: (msg: string) => void
  /** Read the page again after a write. */
  onChanged: () => void
  /** The person may not change stock sync: every write is held with this reason. */
  heldReason?: string | null
}

export function SyncRulesCards({ overview, notify, onChanged, heldReason }: SyncRulesCardsProps) {
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const [editingLoc, setEditingLoc] = useState<string | null>(null)
  const [locDraft, setLocDraft] = useState('')
  const [polChannel, setPolChannel] = useState('AMAZON')
  const [polMarket, setPolMarket] = useState('*')
  const [showAllUploads, setShowAllUploads] = useState(false)
  const savePolicy = usePolicySave({ notify, onSaved: onChanged, setBusy })
  const held = heldReason ?? (busy ? 'Saving…' : null)

  const saveLocRoutes = useCallback(async (code: string) => {
    const tokens = locDraft.split(',').map((t) => t.trim()).filter(Boolean)
    const ok = await confirm({
      title: `Route ${code}`,
      description: tokens.length
        ? `${code} will sync ONLY to: ${tokens.join(', ')} — every product stocked here recascades now.`
        : `${code} returns to the default (routes everywhere) — every product stocked here recascades now.`,
      confirmLabel: 'Save routing',
    })
    if (!ok) return
    setBusy(true)
    try {
      const { status, body } = await postLocationRoutes({ code, syncRoutes: tokens })
      const data = (body ?? {}) as { error?: string; problems?: Array<{ token: string; problem: string }>; recascadeQueued?: number }
      if (status < 200 || status >= 300) throw new Error(data.problems ? data.problems.map((p) => `${p.token}: ${p.problem}`).join('; ') : data.error ?? `HTTP ${status}`)
      notify(`Routing saved for ${code} — recascading ${data.recascadeQueued} product(s).`)
      setEditingLoc(null)
      onChanged()
    } catch (e) {
      notify(`Routing save failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }, [confirm, locDraft, notify, onChanged])

  /* Step 2 "Sells from": the markets that sell from a warehouse list of their own (chosen in the Matrix, From). */
  const ownListMarkets = useMemo(() => {
    const by = new Map<string, Set<string>>()
    for (const p of overview?.policies ?? []) {
      if (p.channelConnectionId || !(p.sourceLocationCodes?.length)) continue
      by.set(p.channel, (by.get(p.channel) ?? new Set<string>()).add(p.marketplace))
    }
    const word: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' }
    return [...by].map(([channel, markets]) => `${word[channel] ?? channel} ${[...markets].sort().join(' ')}`).join(' · ')
  }, [overview])

  const locColumns = useMemo<Array<Column<SyncLocation>>>(() => [
    { key: 'code', label: 'Location', width: 130, render: (l) => <span className={s.mono}>{l.code}</span> },
    { key: 'type', label: 'Type', width: 110, render: (l) => <span className={s.small}>{l.type}</span> },
    { key: 'units', label: 'Units', align: 'right', width: 80, render: (l) => <span className={s.num}>{l.stockUnits}</span> },
    {
      key: 'routes', label: 'Sync routes',
      render: (l) => l.type !== 'WAREHOUSE' ? <span className={s.muted}>not a sync source</span>
        : editingLoc === l.code ? (
          <span className={s.inlineEdit}>
            <Tip help={CONTROL_HELP.routeInput}>
              <Input size="sm" className={s.routeInput} value={locDraft} onChange={(e) => setLocDraft(e.target.value)} placeholder="e.g. AMAZON:IT, EBAY — empty = everywhere" aria-label={`Sync routes of ${l.code}`} />
            </Tip>
            <Tip help={CONTROL_HELP.routeSave}><Button size="xs" variant="success" heldReason={held} onClick={() => void saveLocRoutes(l.code)}>Save</Button></Tip>
            <Tip help={CONTROL_HELP.routeCancel}><Button size="xs" onClick={() => setEditingLoc(null)}>Cancel</Button></Tip>
          </span>
        ) : (
          <span className={s.inlineEdit}>
            {l.syncRoutes.length
              ? l.syncRoutes.map((t) => <Pill key={t} tone="info">{t}</Pill>)
              : <span className={s.goodText}>routes everywhere (default)</span>}
            <Tip help={CONTROL_HELP.routeEdit}>
              <Button size="xs" heldReason={heldReason ?? null} onClick={() => { setEditingLoc(l.code); setLocDraft(l.syncRoutes.join(', ')) }}>Edit</Button>
            </Tip>
          </span>
        ),
    },
  ], [editingLoc, locDraft, held, heldReason, saveLocRoutes])

  const policies = overview?.policies ?? []
  const policyColumns = useMemo<Array<Column<SyncPolicy>>>(() => [
    { key: 'scope', label: 'Policy', width: 140, render: (p) => <b>{p.channel}:{p.marketplace === '*' ? 'ALL' : p.marketplace}</b> },
    { key: 'state', label: 'State', width: 100, render: (p) => p.pushesPaused ? <span className={s.warnText}>Sync held</span> : <span className={s.goodText}>active</span> },
    { key: 'new', label: 'New listings', width: 130, render: (p) => <span className={s.small}>new: {p.newListingDefaultMode === 'PAUSED' ? 'sync held' : 'follow'}</span> },
    {
      key: 'do', label: '', align: 'right',
      render: (p) => (
        <span className={s.inlineEdit}>
          <Tip help={p.pushesPaused ? CONTROL_HELP.policyResume : CONTROL_HELP.policyPause}>
            <Button size="xs" heldReason={held} onClick={() => void savePolicy(p.channel, p.marketplace, { pushesPaused: !p.pushesPaused }, p.channelConnectionId)}>
              {p.pushesPaused ? 'Release stock sync' : 'Hold stock sync'}
            </Button>
          </Tip>
          <Tip help={CONTROL_HELP.policyNewDefault}>
            <Button size="xs" heldReason={held} onClick={() => void savePolicy(p.channel, p.marketplace, { newListingDefaultMode: p.newListingDefaultMode === 'PAUSED' ? 'FOLLOW' : 'PAUSED' }, p.channelConnectionId)}>
              {p.newListingDefaultMode === 'PAUSED' ? 'New: follow' : 'New: sync held'}
            </Button>
          </Tip>
        </span>
      ),
    },
  ], [held, savePolicy])

  const uploads = overview?.uploadVsPool ?? []
  const shownUploads = showAllUploads ? uploads : uploads.slice(0, 5)
  const uploadColumns = useMemo<Array<Column<Upload>>>(() => [
    { key: 'at', label: 'When', width: 110, render: (u) => <span className={s.muted}>{new Date(u.createdAt).toLocaleTimeString()}</span> },
    { key: 'channel', label: 'Channel', width: 100, render: (u) => u.channel },
    { key: 'what', label: 'Difference', render: (u) => <span className={s.small}>{u.errorMessage}</span> },
  ], [])

  return (
    <div className={s.rulesGrid}>
      <section className={s.card} aria-label="Location routing">
        <h2 className={s.cardTitle}>Location routing</h2>
        {ownListMarkets && (
          <Banner tone="info" title="Some markets choose their own warehouses">
            {ownListMarkets}: set in the Matrix (From). These routes apply to the other markets.
          </Banner>
        )}
        <DataGrid<SyncLocation> size="sm" headerMenus={false} columns={locColumns} rows={overview?.locations ?? []} rowKey={LOCATION_KEY}
          emptyState={<span className={s.muted}>{overview ? 'No locations.' : 'Reading…'}</span>} />
      </section>

      <div className={s.rulesSide}>
        <section className={s.card} aria-label="Channel policies">
          <h2 className={s.cardTitle}>Channel policies</h2>
          {policies.length === 0
            ? <p className={s.muted}>No policies — every channel-market pushes normally, new listings are born Following.</p>
            : <DataGrid<SyncPolicy> size="sm" headerMenus={false} columns={policyColumns} rows={policies} rowKey={POLICY_KEY} />}
          <div className={s.policyAdd}>
            <Tip help={CONTROL_HELP.policyChannelSelect} width={130}>
              <Listbox ariaLabel="Policy channel" value={polChannel}
                onChange={(channel) => { setPolChannel(channel); setPolMarket((market) => policyMarketFor(channel, market)) }}
                options={[...QUANTITY_CHANNELS]} />
            </Tip>
            <Tip help={CONTROL_HELP.policyMarketSelect} width={130}>
              <Listbox ariaLabel="Policy market" value={polMarket} onChange={setPolMarket} options={policyMarketOptions(polChannel)} />
            </Tip>
            <Tip help={CONTROL_HELP.policyAddPause}>
              <Button size="sm" variant="warning" heldReason={held} onClick={() => void savePolicy(polChannel, polMarket, { pushesPaused: true })}>Hold stock sync</Button>
            </Tip>
            <Tip help={CONTROL_HELP.policyAddBornPaused}>
              <Button size="sm" heldReason={held} onClick={() => void savePolicy(polChannel, polMarket, { newListingDefaultMode: 'PAUSED' })}>New listings start held</Button>
            </Tip>
          </div>
          <p className={s.cardFoot}>
            Hold stock sync = channel-market kill-switch: quantities freeze on the marketplace until Release stock sync (which recascades pool truth). It never stops selling. FBA stays Amazon-managed regardless.
          </p>
        </section>

        <section className={s.card} aria-label="Your upload vs pool (last 24h)">
          <h2 className={s.cardTitle}>Your upload vs pool (last 24h)</h2>
          {uploads.length === 0
            ? <p className={s.muted}>No divergence detected — marketplace quantities match the pool everywhere the read-backs looked.</p>
            : <DataGrid<Upload> size="sm" headerMenus={false} columns={uploadColumns} rows={shownUploads} rowKey={UPLOAD_KEY} />}
          {uploads.length > 5 && (
            <Tip help={showAllUploads ? CONTROL_HELP.showFewerRows : CONTROL_HELP.showAllRows}>
              <Button size="xs" variant="link" onClick={() => setShowAllUploads((v) => !v)}>{showAllUploads ? 'Show fewer' : `Show all ${uploads.length}`}</Button>
            </Tip>
          )}
          <p className={s.cardFoot}>
            Your own marketplace uploads never overwrite the pool — the sync restores pool truth and logs the difference here.
          </p>
        </section>
      </div>
    </div>
  )
}
