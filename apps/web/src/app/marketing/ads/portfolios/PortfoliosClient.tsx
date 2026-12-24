'use client'

/**
 * Portfolios P1 — see + create. The dedicated cockpit surface for Amazon Ads portfolios:
 * a synced, enriched list (campaign membership + spend/sales rollup) plus a minimal create.
 * Reads GET /advertising/portfolios/overview, POST /advertising/portfolios/sync; creates via
 * the existing POST /advertising/portfolios (gated live write — a portfolio is an organizational
 * container, no direct spend). Assign / rename / archive / budgets land in P2–P3.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from '@/lib/workspaces/Link'
import { RefreshCw, Plus, Pencil, Archive, Wallet, Search, X } from 'lucide-react'
import { AdsPageHeader } from '../_shell/AdsPageHeader'
import { useAdsMarketplace, useSharedAdsMarket } from '../_shell/MarketplaceContext'
import { WriteBlockedTip } from '../_shell/WriteBlocked'
import { orderMarketCodes, preferredMarket } from '../_shell/adsMarkets'
import { Button } from '@/design-system/primitives/Button'
import { ToolbarButton } from '@/design-system/primitives/ToolbarButton'
import { SegmentedControl } from '@/design-system/primitives/SegmentedControl'
import { Select } from '@/design-system/primitives/Select'
import { Input } from '@/design-system/primitives/Input'
import { DataGrid } from '@/design-system/grid/datagrid'
import { Modal } from '@/design-system/components/Modal'
import { ToastProvider, useToast } from '@/design-system/components/Toast'
import { getBackendUrl } from '@/lib/backend-url'
import { AutomationDock, ruleDropProps, setRuleScope } from '../_shared/AutomationDock'
import { searchOptions } from '@/lib/option-search'
import { eur, pct, intl } from '../_canvas/format'
import { StatusCell } from '../_shared/CampaignRowCells'
import { defaultPortfolioRange, portfolioWindowNote, ymd, type OverviewWindow } from './portfolioWindow'
import '@/design-system/styles/tokens.css'
import '@/design-system/styles/primitives.css'
import '@/design-system/styles/components.css'
import './portfolios.css'

interface PortfolioRow {
  portfolioId: string; name: string; state: string | null; marketplaces: string[]
  /** Enabled + paused members; `archivedCampaignCount` is apart and not in spend/sales (AM-35). */
  campaignCount: number; activeCampaignCount: number; archivedCampaignCount?: number
  /** CENTS over the overview's `range` (AM-6). */
  spendCents: number; salesCents: number
  /** FRACTION (0.38 = 38 %); null when nothing sold. */
  acos: number | null; source: 'amazon' | 'local'; lastSyncedAt: string | null
  budgetAmountCents: number | null; budgetCurrencyCode: string | null; budgetPolicy: string | null; inBudget: boolean | null
}

const eurc = (c?: number) => eur((c ?? 0) / 100)
const budgetLabel = (r: PortfolioRow): string => {
  if (r.budgetAmountCents == null || !r.budgetPolicy) return 'No cap'
  const amt = eurc(r.budgetAmountCents)
  const suffix = r.budgetPolicy === 'MONTHLY_RECURRING' ? '/mo' : r.budgetPolicy === 'DATE_RANGE' ? ' range' : ''
  return `${amt}${suffix}`
}
const ago = (iso: string | null) => {
  if (!iso) return '—'
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`
}

function PortfoliosInner() {
  // AM-28 — the viewer's shared market (each visit used to start at "all" and forget the choice).
  const [market, setMarket] = useSharedAdsMarket()
  // Ads wave 4c — the markets Nexus reads, plus any market this account's campaigns name; writes only where allowed.
  const { readMarkets, writeMarkets, writeAccess, markets: adsMarkets } = useAdsMarketplace()
  const [dataMarkets, setMarkets] = useState<string[]>([])
  // The Owner's order: IT, DE, ES, FR first, then reading-only markets.
  const markets = orderMarketCodes([...readMarkets, ...dataMarkets], adsMarkets)
  const [rows, setRows] = useState<PortfolioRow[]>([])
  const [lastSynced, setLastSynced] = useState<string | null>(null)
  // AM-6 — the window the money covers: the header's picker, opening on the Ad Manager's default.
  const [dateRange, setDateRange] = useState(() => defaultPortfolioRange())
  const rangeRef = useRef(dateRange)
  rangeRef.current = dateRange
  const [moneyWindow, setMoneyWindow] = useState<OverviewWindow | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [mode, setMode] = useState('sandbox')
  const [q, setQ] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newMarket, setNewMarket] = useState('')
  const [creating, setCreating] = useState(false)
  const [renameRow, setRenameRow] = useState<PortfolioRow | null>(null)
  const [renameName, setRenameName] = useState('')
  const [archiveRow, setArchiveRow] = useState<PortfolioRow | null>(null)
  const [budgetRow, setBudgetRow] = useState<PortfolioRow | null>(null)
  const [budgetPolicy, setBudgetPolicy] = useState<'monthlyRecurring' | 'dateRange'>('monthlyRecurring')
  const [budgetAmount, setBudgetAmount] = useState('')
  const [budgetStart, setBudgetStart] = useState('')
  const [budgetEnd, setBudgetEnd] = useState('')
  const [rowBusy, setRowBusy] = useState<string | null>(null)
  const autoSyncedRef = useRef(false)
  const { toast } = useToast()

  // markets + mode (once)
  useEffect(() => {
    const base = getBackendUrl()
    fetch(`${base}/api/advertising/campaigns?limit=500`, { cache: 'no-store' }).then((r) => r.json()).then((d) => {
      const ms = Array.from(new Set((d.items ?? []).map((c: { marketplace?: string }) => c.marketplace).filter(Boolean))) as string[]
      setMarkets(ms.sort())
    }).catch(() => {})
    fetch(`${base}/api/advertising/summary`, { cache: 'no-store' }).then((r) => r.json()).then((s) => setMode(s?.mode ?? 'sandbox')).catch(() => {})
  }, [])

  // A portfolio is created in a market where Nexus may change ads. Default: the preferred one of those.
  useEffect(() => {
    if (!newMarket || !writeMarkets.includes(newMarket)) setNewMarket(writeMarkets.length ? preferredMarket(writeMarkets) : '')
  }, [writeMarkets, newMarket])
  /** Ads wave 4c — a portfolio in a market Nexus only reads cannot be changed from here; the reason, else null. */
  const rowWriteBlock = (r: PortfolioRow): string | null => {
    for (const m of r.marketplaces) { const a = writeAccess(m); if (!a.canWrite) return a.reason }
    return null
  }

  const loadOverview = useCallback(async (mk: string): Promise<number> => {
    const qs = new URLSearchParams()
    if (mk !== 'all') qs.set('marketplace', mk)
    qs.set('startDate', ymd(rangeRef.current.start))
    qs.set('endDate', ymd(rangeRef.current.end))
    const d = await fetch(`${getBackendUrl()}/api/advertising/portfolios/overview?${qs.toString()}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null)
    const list: PortfolioRow[] = Array.isArray(d?.portfolios) ? d.portfolios : []
    setRows(list); setLastSynced(d?.lastSyncedAt ?? null); setMoneyWindow(d?.range ?? null)
    return list.length
  }, [])

  const sync = useCallback(async (mk: string, silent?: boolean): Promise<void> => {
    setSyncing(true)
    try {
      const mp = mk === 'all' ? '' : `?marketplace=${mk}`
      const r = await fetch(`${getBackendUrl()}/api/advertising/portfolios/sync${mp}`, { method: 'POST' }).then((x) => x.json()).catch(() => null)
      await loadOverview(mk)
      if (!silent) toast(r?.error ? `Sync failed: ${r.error}` : `Synced ${r?.synced ?? 0} portfolios · ${r?.campaignsLinked ?? 0} campaigns linked${r?.errors ? ` · ${r.errors} errors` : ''}`, r?.error ? 'danger' : 'success')
    } finally { setSyncing(false) }
  }, [loadOverview, toast])

  // load on market change; auto-sync once per session if nothing is stored yet
  useEffect(() => {
    let alive = true
    setLoading(true)
    loadOverview(market).then(async (n) => {
      if (!alive) return
      if (n === 0 && !autoSyncedRef.current) { autoSyncedRef.current = true; await sync(market, true) }
      if (alive) setLoading(false)
    })
    return () => { alive = false }
  }, [market, dateRange, loadOverview, sync])

  const create = async () => {
    const name = newName.trim()
    if (!name) return
    setCreating(true)
    try {
      const r = await fetch(`${getBackendUrl()}/api/advertising/portfolios`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, marketplace: newMarket }),
      }).then((x) => x.json()).catch(() => null)
      if (r?.ok) {
        toast(`Created “${name}”${r.mode === 'live' ? ' — live on Amazon' : r.mode === 'local' ? ' — local (write gate closed)' : ''}`, 'success')
        setCreateOpen(false); setNewName('')
        await loadOverview(market)
      } else { toast(r?.error ? `Create failed: ${r.error}` : 'Create failed', 'danger') }
    } finally { setCreating(false) }
  }

  const patchPortfolio = async (portfolioId: string, patch: Record<string, unknown>, label: string): Promise<boolean> => {
    setRowBusy(portfolioId)
    try {
      const r = await fetch(`${getBackendUrl()}/api/advertising/portfolios/${portfolioId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      }).then((x) => x.json()).catch(() => null)
      if (r?.ok) { toast(`${label}${r.mode === 'live' ? ' — live on Amazon' : ''}`, 'success'); await loadOverview(market); return true }
      toast(r?.error ? `${label} failed: ${r.error}` : `${label} failed`, 'danger')
      return false
    } finally { setRowBusy(null) }
  }
  const doRename = async () => {
    const n = renameName.trim()
    if (!n || !renameRow) return
    if (await patchPortfolio(renameRow.portfolioId, { name: n }, 'Renamed')) setRenameRow(null)
  }
  const doArchive = async () => {
    if (!archiveRow) return
    if (await patchPortfolio(archiveRow.portfolioId, { state: 'archived' }, 'Archived')) setArchiveRow(null)
  }
  const openBudget = (r: PortfolioRow) => {
    setBudgetRow(r)
    setBudgetPolicy(r.budgetPolicy === 'DATE_RANGE' ? 'dateRange' : 'monthlyRecurring')
    setBudgetAmount(r.budgetAmountCents != null ? String(r.budgetAmountCents / 100) : '')
    setBudgetStart(''); setBudgetEnd('')
  }
  const doSetBudget = async () => {
    if (!budgetRow) return
    const amount = Number(budgetAmount)
    if (!(amount > 0)) { toast('Enter a budget amount', 'danger'); return }
    const budget: Record<string, unknown> = { amount, currencyCode: budgetRow.budgetCurrencyCode || 'EUR', policy: budgetPolicy }
    if (budgetPolicy === 'dateRange') {
      if (!budgetStart || !budgetEnd) { toast('Pick start and end dates', 'danger'); return }
      budget.startDate = budgetStart; budget.endDate = budgetEnd
    }
    if (await patchPortfolio(budgetRow.portfolioId, { budget }, 'Budget set')) setBudgetRow(null)
  }

  // OS.6 — this page listed every portfolio with no way to find one. Tiles and totals stay on the
  // FULL set (they describe the account, not the query); only the table narrows.
  const visible = searchOptions(q, rows, (r) => r.name)
  const totals = rows.reduce((a, r) => ({ campaigns: a.campaigns + r.campaignCount, archived: a.archived + (r.archivedCampaignCount ?? 0), spend: a.spend + r.spendCents }), { campaigns: 0, archived: 0, spend: 0 })

  return (
    <>
      <AdsPageHeader
        title="Portfolios"
        subtitle="Group campaigns into portfolios and see membership + spend at a glance."
        markets={markets} market={market} onMarketChange={setMarket}
        dateRange={dateRange} onDateRange={(start, end) => setDateRange({ start, end })}
        showDataSync={false}
      />
    <div className="pf pf--with-dock">
      <div className="pf-maincol">
      {mode === 'sandbox'
        ? <div className="pf-banner">Sandbox mode — creating a portfolio is simulated; nothing is sent to Amazon.</div>
        : <div className="pf-banner pf-banner--live">Live mode — creating a portfolio is a real (gated) write to your Amazon account. Portfolios are organizational containers with no direct spend.</div>}

      <div className="pf-toolbar">
        {rows.length > 0 && (
          <Input
            fieldClassName="pf-searchfield"
            size="sm"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search portfolios…"
            aria-label="Search portfolios"
            leadingIcon={<Search size={14} />}
            suffix={q ? <ToolbarButton icon={<X size={13} />} label="Clear search" tooltip={false} size="sm" onClick={() => setQ('')} /> : undefined}
          />
        )}
        {lastSynced && <span className="pf-synced">Last synced {ago(lastSynced)}</span>}
        <div className="pf-toolbar-r">
          <Button variant="secondary" size="sm" disabled={syncing} onClick={() => void sync(market)}><RefreshCw size={13} /> {syncing ? 'Syncing…' : 'Sync from Amazon'}</Button>
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}><Plus size={14} /> Create portfolio</Button>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="pf-tiles">
          <div className="pf-tile"><div className="pf-tile-k">Portfolios</div><div className="pf-tile-v">{intl(rows.length)}</div></div>
          <div className="pf-tile"><div className="pf-tile-k">Campaigns grouped</div><div className="pf-tile-v">{intl(totals.campaigns)}</div></div>
          <div className="pf-tile"><div className="pf-tile-k">Spend (grouped)</div><div className="pf-tile-v">{eurc(totals.spend)}</div></div>
        </div>
      )}
      {rows.length > 0 && <p className="pf-window">{portfolioWindowNote(moneyWindow, totals.archived)}</p>}

      {loading ? (
        <div className="pf-empty"><div className="pf-empty-p">Loading…</div></div>
      ) : rows.length === 0 ? (
        <div className="pf-empty">
          <div className="pf-empty-h">No portfolios yet</div>
          <div className="pf-empty-p">Portfolios are optional Amazon groupings for your campaigns — by product line, strategy, or budget. You don’t have any yet. Create your first, then assign campaigns to it (assignment lands next).</div>
          <div className="pf-empty-acts">
            <Button variant="secondary" size="sm" disabled={syncing} onClick={() => void sync(market)}><RefreshCw size={13} /> Sync from Amazon</Button>
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}><Plus size={14} /> Create portfolio</Button>
          </div>
        </div>
      ) : (
        <DataGrid<PortfolioRow>
          className="pf-grid"
          rows={visible}
          rowKey={(r) => r.portfolioId}
          emptyState={`No portfolio matches “${q}”.`}
          rowProps={(r) => ruleDropProps((rule) => {
            void setRuleScope(rule.id, { scopePortfolioId: r.portfolioId }).then((ok) =>
              toast(ok
                ? `“${rule.name}” now fires only inside ${r.name}.`
                : 'Bind failed — the scope change was rejected.', ok ? 'success' : 'danger'))
          })}
          columns={[
            {
              key: 'name', label: 'Portfolio',
              render: (r) => (
                <span className="pf-name">
                  {/* ACR.6 — the name opens the Family Cockpit: campaigns, coverage,
                      contested keywords and automation posture for THIS portfolio. */}
                  <Link href={`/marketing/ads/portfolios/${r.portfolioId}`} className="pf-name-main pf-name-link">{r.name}</Link>
                  {/* AM-31 — the Ad Manager's own status pill (same word, same colour): this was a green raw-hex
                      "ENABLED" chip beside the grid's blue "Enabled". */}
                  {r.state && <StatusCell status={r.state.toUpperCase()} name={r.name} />}
                  <span className={`pf-src${r.source === 'local' ? ' pf-src--local' : ''}`}>{r.source}</span>
                </span>
              ),
            },
            { key: 'markets', label: 'Markets', render: (r) => (r.marketplaces.length ? <span className="pf-mkts">{r.marketplaces.map((m) => <span className="pf-mkt" key={m}>{m}</span>)}</span> : <span className="pf-mkt-none">—</span>) },
            {
              key: 'campaigns', label: 'Campaigns', align: 'right', numeric: true,
              // AM-35 — enabled / (enabled + paused), as the Ad Manager counts by default; archived said apart.
              render: (r) => (
                <span title={`${r.activeCampaignCount} enabled of ${r.campaignCount} enabled or paused${r.archivedCampaignCount ? `; ${r.archivedCampaignCount} archived, not counted` : ''}`}>
                  {r.activeCampaignCount}/{r.campaignCount}
                  {r.archivedCampaignCount ? <span className="pf-mkt-none"> · {r.archivedCampaignCount} archived</span> : null}
                </span>
              ),
            },
            { key: 'budget', label: 'Budget', align: 'right', numeric: true, render: (r) => <span className={r.budgetAmountCents == null ? 'pf-nocap' : undefined}>{budgetLabel(r)}</span> },
            { key: 'spend', label: 'Spend', align: 'right', numeric: true, render: (r) => eurc(r.spendCents) },
            { key: 'sales', label: 'Sales', align: 'right', numeric: true, render: (r) => eurc(r.salesCents) },
            { key: 'acos', label: 'ACoS', align: 'right', numeric: true, render: (r) => <span className="pf-acos">{r.acos == null ? '—' : pct(r.acos)}</span> },
            { key: 'synced', label: 'Synced', render: (r) => ago(r.lastSyncedAt) },
            {
              key: 'actions', label: 'Actions', align: 'right', width: 120,
              render: (r) => (
                <span className="pf-actrow">
                  <ToolbarButton variant="boxed" icon={<Wallet size={13} />} label="Set budget" description={rowWriteBlock(r) ?? undefined} disabled={rowBusy === r.portfolioId || !!rowWriteBlock(r)} onClick={() => openBudget(r)} />
                  <ToolbarButton variant="boxed" icon={<Pencil size={13} />} label="Rename" description={rowWriteBlock(r) ?? undefined} disabled={rowBusy === r.portfolioId || !!rowWriteBlock(r)} onClick={() => { setRenameRow(r); setRenameName(r.name) }} />
                  {(r.state ?? '').toUpperCase() !== 'ARCHIVED' && (
                    <ToolbarButton variant="boxed" icon={<Archive size={13} />} label="Archive" description={rowWriteBlock(r) ?? undefined} disabled={rowBusy === r.portfolioId || !!rowWriteBlock(r)} onClick={() => setArchiveRow(r)} tooltipAlign="end" />
                  )}
                  {/* A disabled button takes no focus: the reason is also on a focusable info icon. */}
                  <WriteBlockedTip reason={rowWriteBlock(r)} />
                </span>
              ),
            },
          ]}
        />
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create portfolio"
        footer={<>
          <Button variant="secondary" size="sm" onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button variant="primary" size="sm" disabled={creating || !newName.trim() || !writeAccess(newMarket).canWrite || !newMarket} onClick={() => void create()}>{creating ? 'Creating…' : 'Create'}</Button>
        </>}
      >
        <div className="pf-form">
          <label className="pf-fld"><span>Name</span><Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Brand — Core" aria-label="Portfolio name" /></label>
          <label className="pf-fld"><span>Marketplace</span>
            {/* Ads wave 4c — a portfolio is created on Amazon, so only markets where Nexus may change ads are offered;
                a market Nexus only reads is listed, off, with the reason. */}
            <Select value={newMarket} onChange={(e) => setNewMarket(e.target.value)} aria-label="Marketplace">
              {markets.map((m) => {
                const a = writeAccess(m)
                return <option key={m} value={m} disabled={!a.canWrite} title={a.reason ?? undefined}>{a.canWrite ? m : `${m} — reading only`}</option>
              })}
            </Select>
          </label>
          <div className={`pf-mode pf-mode--${mode === 'sandbox' ? 'sandbox' : 'live'}`}>
            {mode === 'sandbox' ? <><b>Sandbox.</b> Simulated — not sent to Amazon.</> : <><b>Live.</b> Created on Amazon (gated) — a container only, no spend.</>}
          </div>
        </div>
      </Modal>

      <Modal
        open={!!renameRow}
        onClose={() => setRenameRow(null)}
        title="Rename portfolio"
        footer={<>
          <Button variant="secondary" size="sm" onClick={() => setRenameRow(null)}>Cancel</Button>
          <Button variant="primary" size="sm" disabled={!renameName.trim() || rowBusy === renameRow?.portfolioId} onClick={() => void doRename()}>{rowBusy === renameRow?.portfolioId ? 'Saving…' : 'Save'}</Button>
        </>}
      >
        <div className="pf-form">
          <label className="pf-fld"><span>Name</span><Input value={renameName} onChange={(e) => setRenameName(e.target.value)} aria-label="Portfolio name" /></label>
          <div className={`pf-mode pf-mode--${mode === 'sandbox' ? 'sandbox' : 'live'}`}>
            {mode === 'sandbox' ? <><b>Sandbox.</b> Simulated.</> : <><b>Live.</b> Renames on Amazon (gated).</>}
          </div>
        </div>
      </Modal>

      <Modal
        open={!!archiveRow}
        onClose={() => setArchiveRow(null)}
        title="Archive portfolio"
        footer={<>
          <Button variant="secondary" size="sm" onClick={() => setArchiveRow(null)}>Cancel</Button>
          <Button variant={mode === 'sandbox' ? 'primary' : 'danger'} size="sm" disabled={rowBusy === archiveRow?.portfolioId} onClick={() => void doArchive()}>{rowBusy === archiveRow?.portfolioId ? 'Archiving…' : 'Archive'}</Button>
        </>}
      >
        <div className="pf-form">
          <div className="pf-confirm-name">Archive <b>{archiveRow?.name}</b>?</div>
          <div className={`pf-mode pf-mode--${mode === 'sandbox' ? 'sandbox' : 'live'}`}>
            {mode === 'sandbox'
              ? <><b>Sandbox.</b> Simulated — not sent to Amazon.</>
              : <><b>Live.</b> Archives on Amazon (gated). Campaigns aren’t deleted — they become unportfolio’d. Archiving may not be reversible on Amazon.</>}
          </div>
        </div>
      </Modal>

      <Modal
        open={!!budgetRow}
        onClose={() => setBudgetRow(null)}
        title={<>Set budget · {budgetRow?.name}</>}
        footer={<>
          <Button variant="secondary" size="sm" onClick={() => setBudgetRow(null)}>Cancel</Button>
          <Button variant={mode === 'sandbox' ? 'primary' : 'danger'} size="sm" disabled={rowBusy === budgetRow?.portfolioId || !(Number(budgetAmount) > 0)} onClick={() => void doSetBudget()}>{rowBusy === budgetRow?.portfolioId ? 'Saving…' : 'Set budget'}</Button>
        </>}
      >
        <div className="pf-form">
          <SegmentedControl
            className="pf-seg"
            size="sm"
            value={budgetPolicy}
            onChange={(v) => setBudgetPolicy(v as 'monthlyRecurring' | 'dateRange')}
            options={[
              { value: 'monthlyRecurring', label: 'Monthly recurring' },
              { value: 'dateRange', label: 'Date range' },
            ]}
          />
          <label className="pf-fld"><span>Amount ({budgetRow?.budgetCurrencyCode || 'EUR'})</span><Input inputMode="decimal" value={budgetAmount} onChange={(e) => setBudgetAmount(e.target.value)} placeholder="e.g. 500" aria-label="Budget amount" /></label>
          {budgetPolicy === 'dateRange' && (
            <div className="pf-daterow">
              <label className="pf-fld"><span>Start</span><Input type="date" value={budgetStart} onChange={(e) => setBudgetStart(e.target.value)} aria-label="Start date" /></label>
              <label className="pf-fld"><span>End</span><Input type="date" value={budgetEnd} onChange={(e) => setBudgetEnd(e.target.value)} aria-label="End date" /></label>
            </div>
          )}
          <div className={`pf-mode pf-mode--${mode === 'sandbox' ? 'sandbox' : 'live'}`}>
            {mode === 'sandbox'
              ? <><b>Sandbox.</b> Simulated — not sent to Amazon.</>
              : <><b>Live.</b> Sets a spend cap on Amazon (gated). A cap <b>can throttle delivery</b> — campaigns in this portfolio stop serving once the cap is reached. Raise or change it any time.</>}
          </div>
        </div>
      </Modal>
      </div>
      {/* ACR.7 — drag a rule onto a portfolio row to bind it to that family. */}
      <AutomationDock surface="portfolios" />
    </div>
    </>
  )
}

export function PortfoliosClient() {
  return <ToastProvider><PortfoliosInner /></ToastProvider>
}
