'use client'

/**
 * ISR v2 ST-14 — Stock sync › Routes & policies (`?tab=routes`, board S16). Replaces ST-13's three old cards:
 *
 *   How chosen        "Where a Follow number comes from — first match wins": 1 the listing's own Sells from · 2 the
 *                     market's Sells from · 3 location routes · 4 none: Uncounted
 *   Channel policies  one row per channel (its default) + every policy: Stock sync switch (Sending / Sync held), New
 *                     listings Follow | Held, Last change (from History); Add policy… (channel, market, account, Hold stock
 *                     sync, New listings start held). Every change asks once (usePolicyDialog, the KILL-SWITCH words).
 *   Location routes   which warehouses feed which channel and market: Edit inline (tokens, empty = everywhere), Save… →
 *                     the inline confirm (the old words) → Save and recascade; "Some markets choose their own warehouses"
 *   Sells from        per market (Amazon EU one row for the group): the ordered list, Edit… / Set a list… (dry run first)
 *   Shopify mirror    Shopify's own number at its locations: read only, never added
 *   Shared pool       this business's pool grants (lent by / lent to, warehouses, products linked)
 *
 * "Your upload vs pool" moved to the Drift tab (board S19b).
 */
import { useCallback, useMemo, useState } from 'react'
import { ArrowRight, Info, Lock, Pencil, Plus } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Listbox } from '@/design-system/components/Listbox'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, Checkbox, Input, Pill, SegmentedControl, Toggle } from '@/design-system/primitives'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { dayWords } from '../../_lib/whenWords'
import { Tip, TipText } from '../sync-control/SyncTip'
import { CONTROL_HELP, QUANTITY_CHANNELS } from '../sync-control/sync-control-shared'
import { CONNECTIONS_URL, OLD_PAGES, POOL_GRANTS_URL, SHOPIFY_LOCATIONS_URL, postLocationRoutes } from './syncApi'
import { MarketSourcesDialog } from './SyncRulesDialogs'
import {
  FOLLOW_STEPS, accountChoices, listingsInScope, locationTypeWords, notSourceWords, ownListWords, policyAccountWords,
  policyLastChange, policyMarketChoices, policyMarketWords, policyRowKey, policyTableRows, routeSaveWords, routeTokens,
  sellsFromRows, sortLocations, type PolicyAsk, type PolicyRow, type SellsFromRow, type SyncConnection,
} from './syncRulesModel'
import { channelWord, type Row, type SyncLocation, type SyncOverview } from './syncModel'
import s from './sync.module.css'

interface ShopifyLocation { id: string; code: string; name: string; isActive: boolean; skuCount: number; totalQuantity: number }
interface PoolGrant {
  id: string; side: 'lender' | 'borrower'; ownerWorkspaceName: string; workspaceName: string; status: string
  locations: Array<{ code?: string; name?: string }>; linkedProducts: number
}

export interface SyncRoutesProps {
  overview: SyncOverview | null
  rows: readonly Row[] | null
  notify: (msg: string) => void
  onChanged: () => void
  /** The person may not change stock sync (or a write is running): every switch is held with this reason. */
  heldReason: string | null
  /** The page's one policy dialog. */
  savePolicy: (ask: PolicyAsk) => void
  /** History, narrowed to policies. */
  policyHistoryHref: string
  phone?: boolean
}

const LOC_KEY = (l: SyncLocation) => l.code
const SELLS_KEY = (r: SellsFromRow) => r.key
const SHOP_KEY = (l: ShopifyLocation) => l.id
const POOL_KEY = (g: PoolGrant) => g.id

export function SyncRoutes({ overview, rows, notify, onChanged, heldReason, savePolicy, policyHistoryHref }: SyncRoutesProps) {
  const allRows = useMemo(() => rows ?? [], [rows])
  const connections = usePolledList<{ connections?: SyncConnection[] }>({ url: CONNECTIONS_URL, intervalMs: 0 })
  const shopify = usePolledList<{ locations?: ShopifyLocation[] }>({ url: SHOPIFY_LOCATIONS_URL, intervalMs: 60_000 })
  const pool = usePolledList<{ lending?: PoolGrant[]; borrowing?: PoolGrant[] }>({ url: POOL_GRANTS_URL, intervalMs: 0 })
  const accounts = useMemo(() => connections.data?.connections ?? [], [connections.data])
  const audit = useMemo(() => overview?.audit ?? [], [overview])

  // ── Channel policies ──
  const policyRows = overview?.policyRows ?? (overview?.policies ?? []).filter((p) => p.pushesPaused || p.newListingDefaultMode !== 'FOLLOW')
  const table = useMemo(() => policyTableRows(policyRows, allRows), [policyRows, allRows])
  const askFor = useCallback((p: Pick<PolicyRow, 'channel' | 'marketplace' | 'channelConnectionId'>, patch: PolicyAsk['patch'], isNew: boolean): PolicyAsk => ({
    channel: p.channel, marketplace: p.marketplace, channelConnectionId: p.channelConnectionId ?? null, patch, isNew,
    accountName: p.channelConnectionId ? policyAccountWords(p.channelConnectionId, accounts) : null,
    listings: rows ? listingsInScope(allRows, p.channel, p.marketplace, p.channelConnectionId) : null,
  }), [accounts, rows, allRows])

  const policyColumns = useMemo<Array<Column<PolicyRow>>>(() => [
    { key: 'channel', label: 'Channel', width: 110, render: (p) => <b>{channelWord(p.channel)}</b> },
    { key: 'market', label: 'Market', width: 120, render: (p) => policyMarketWords(p.marketplace) },
    { key: 'account', label: 'Account', width: 140, render: (p) => (p.channelConnectionId ? <b>{policyAccountWords(p.channelConnectionId, accounts)}</b> : 'All accounts') },
    {
      key: 'sync', label: <TipText help={CONTROL_HELP.policyPause}>Stock sync</TipText>, width: 200,
      render: (p) => (
        <span className={s.inlineEdit}>
          <Tip help={p.pushesPaused ? CONTROL_HELP.policyResume : CONTROL_HELP.policyPause}>
            <Toggle size="sm" checked={p.pushesPaused} disabled={!!heldReason}
              aria-label={`${p.pushesPaused ? 'Release' : 'Hold'} stock sync of ${channelWord(p.channel)} ${policyMarketWords(p.marketplace)}`}
              onChange={(next) => savePolicy(askFor(p, { pushesPaused: next }, p.isDefault))} />
          </Tip>
          {p.pushesPaused ? <Pill tone="warning" dot>Sync held</Pill> : <Pill tone="info" dot>Sending</Pill>}
        </span>
      ),
    },
    {
      key: 'new', label: <TipText help={CONTROL_HELP.policyNewDefault}>New listings</TipText>, width: 150,
      render: (p) => (
        <Tip help={CONTROL_HELP.policyNewDefault}>
          <SegmentedControl size="sm" ariaLabel={`New listings on ${channelWord(p.channel)} ${policyMarketWords(p.marketplace)}`}
            options={[{ value: 'FOLLOW', label: 'Follow' }, { value: 'PAUSED', label: 'Held' }]}
            value={p.newListingDefaultMode === 'PAUSED' ? 'PAUSED' : 'FOLLOW'} disabled={!!heldReason}
            onChange={(v) => savePolicy(askFor(p, { newListingDefaultMode: v === 'PAUSED' ? 'PAUSED' : 'FOLLOW' }, p.isDefault))} />
        </Tip>
      ),
    },
    { key: 'last', label: 'Last change', render: (p) => <span className={s.small}>{policyLastChange(p, audit, (iso) => dayWords(iso))}</span> },
  ], [accounts, audit, heldReason, savePolicy, askFor])

  // Add policy…
  const [polChannel, setPolChannel] = useState('AMAZON')
  const [polMarket, setPolMarket] = useState('*')
  const [polAccount, setPolAccount] = useState('')
  const [polHold, setPolHold] = useState(true)
  const [polNewHeld, setPolNewHeld] = useState(false)
  const marketChoices = useMemo(() => policyMarketChoices(polChannel, allRows), [polChannel, allRows])
  const accountOptions = useMemo(() => accountChoices(accounts, polChannel), [accounts, polChannel])
  const addPolicy = () => {
    const patch: PolicyAsk['patch'] = {}
    if (polHold) patch.pushesPaused = true
    if (polNewHeld) patch.newListingDefaultMode = 'PAUSED'
    const exists = policyRows.some((p) => p.channel === polChannel && p.marketplace === polMarket && (p.channelConnectionId ?? '') === polAccount)
    savePolicy(askFor({ channel: polChannel, marketplace: polMarket, channelConnectionId: polAccount || null }, patch, !exists))
  }

  // ── Location routes ──
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<{ code: string; tokens: string[] } | null>(null)
  const [savingRoutes, setSavingRoutes] = useState(false)
  const routesHeld = heldReason ?? (savingRoutes ? 'Saving…' : null)
  const saveRoutes = useCallback(async () => {
    if (!pending) return
    setSavingRoutes(true)
    try {
      const { status, body } = await postLocationRoutes({ code: pending.code, syncRoutes: pending.tokens })
      const data = (body ?? {}) as { error?: string; problems?: Array<{ token: string; problem: string }>; recascadeQueued?: number }
      if (status < 200 || status >= 300) throw new Error(data.problems ? data.problems.map((p) => `${p.token}: ${p.problem}`).join('; ') : data.error ?? `HTTP ${status}`)
      notify(`Routing saved for ${pending.code} — recascading ${data.recascadeQueued} product(s).`)
      setEditing(null)
      setPending(null)
      onChanged()
    } catch (e) {
      notify(`Routing save failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setSavingRoutes(false)
    }
  }, [pending, notify, onChanged])

  const locations = useMemo(() => sortLocations(overview?.locations ?? []), [overview])
  const locColumns = useMemo<Array<Column<SyncLocation>>>(() => [
    { key: 'code', label: 'Location', width: 120, render: (l) => <span className={s.mono}>{l.code}</span> },
    { key: 'type', label: 'Type', width: 110, render: (l) => <span className={s.small}>{locationTypeWords(l.type)}</span> },
    {
      key: 'units', label: 'Units', align: 'right', width: 80,
      render: (l) => <span className={s.num}>{l.type !== 'WAREHOUSE' && <Lock size={11} aria-label="read only" />} {l.stockUnits.toLocaleString('en')}</span>,
    },
    {
      key: 'routes', label: <TipText help={CONTROL_HELP.routeInput}>Sync routes</TipText>,
      render: (l) => l.type !== 'WAREHOUSE' ? <span className={s.muted}>{notSourceWords(l.type)}</span>
        : editing === l.code ? (
          <Tip help={CONTROL_HELP.routeInput}>
            <Input size="sm" className={s.routeInput} value={draft} onChange={(e) => { setDraft(e.target.value); setPending(null) }}
              placeholder="e.g. AMAZON:IT, EBAY — empty = everywhere" aria-label={`Sync routes of ${l.code}`} autoFocus
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); setPending(null) } else if (e.key === 'Enter') setPending({ code: l.code, tokens: routeTokens(draft) }) }} />
          </Tip>
        ) : l.syncRoutes.length
          ? <span className={s.inlineEdit}>{l.syncRoutes.map((t) => <Pill key={t} tone="info">{t}</Pill>)}</span>
          : <span className={s.small}>Every market <span className={s.muted}>(no routes = everywhere)</span></span>,
    },
    {
      key: 'do', label: '', align: 'right', width: 150,
      render: (l) => l.type !== 'WAREHOUSE' ? null : editing === l.code ? (
        <span className={s.inlineEdit}>
          <Tip help={CONTROL_HELP.routeCancel}><Button size="xs" variant="ghost" onClick={() => { setEditing(null); setPending(null) }}>Cancel</Button></Tip>
          <Tip help={CONTROL_HELP.routeSave}><Button size="xs" variant="primary" heldReason={routesHeld} onClick={() => setPending({ code: l.code, tokens: routeTokens(draft) })}>Save…</Button></Tip>
        </span>
      ) : (
        <Tip help={CONTROL_HELP.routeEdit}>
          <Button size="xs" variant="ghost" heldReason={heldReason} onClick={() => { setEditing(l.code); setDraft(l.syncRoutes.join(', ')); setPending(null) }}><Pencil size={12} aria-hidden /> Edit</Button>
        </Tip>
      ),
    },
  ], [editing, draft, heldReason, routesHeld])

  // ── Sells from ──
  const sellsFrom = useMemo(() => sellsFromRows(overview?.sellsFrom ?? [], allRows), [overview, allRows])
  const ownList = useMemo(() => ownListWords(overview?.sellsFrom ?? []), [overview])
  const [sellsEdit, setSellsEdit] = useState<SellsFromRow | null>(null)
  const sellsColumns = useMemo<Array<Column<SellsFromRow>>>(() => [
    {
      key: 'market', label: 'Market', width: 170,
      render: (r) => <span className={s.twoLine}><b>{r.label}</b>{r.groupMarkets.length > 0 && <span className={s.sub}>{r.groupMarkets.join(' · ')}</span>}</span>,
    },
    {
      key: 'list', label: 'Sells from, in order',
      render: (r) => r.codes.length
        ? <span className={s.inlineEdit}>{r.codes.map((c, i) => <Pill key={c} tone="neutral">{`${i + 1} ${c}`}</Pill>)}{r.groupMarkets.length > 0 && <span className={s.muted}>one list for the group</span>}</span>
        : <span className={s.muted}>no own list → location routes</span>,
    },
    {
      key: 'do', label: '', align: 'right', width: 120,
      render: (r) => (
        <Button size="xs" variant="ghost" heldReason={heldReason} onClick={() => setSellsEdit(r)}>
          {r.codes.length ? <><Pencil size={12} aria-hidden /> Edit…</> : <><Plus size={12} aria-hidden /> Set a list…</>}
        </Button>
      ),
    },
  ], [heldReason])

  // ── Shopify mirror · Shared pool ──
  const shopLocations = shopify.data?.locations ?? []
  const shopUnits = shopLocations.filter((l) => l.isActive).reduce((n, l) => n + l.totalQuantity, 0)
  const shopColumns = useMemo<Array<Column<ShopifyLocation>>>(() => [
    { key: 'name', label: 'Shopify location', render: (l) => <b>{l.name}</b> },
    { key: 'mirror', label: 'Mirror', width: 90, render: (l) => (l.isActive ? <Pill tone="success" dot>On</Pill> : <Pill tone="neutral" dot>Off</Pill>) },
    { key: 'units', label: 'Units', align: 'right', width: 80, render: (l) => <span className={s.num}>{l.totalQuantity.toLocaleString('en')}</span> },
    { key: 'skus', label: 'SKUs', align: 'right', width: 70, render: (l) => <span className={s.num}>{l.skuCount}</span> },
  ], [])
  const grants = useMemo(() => [...(pool.data?.borrowing ?? []), ...(pool.data?.lending ?? [])].filter((g) => g.status !== 'ENDED'), [pool.data])
  const poolColumns = useMemo<Array<Column<PoolGrant>>>(() => [
    { key: 'who', label: 'Business', render: (g) => <span className={s.twoLine}><b>{g.side === 'borrower' ? g.ownerWorkspaceName : g.workspaceName}</b><span className={s.sub}>{g.side === 'borrower' ? 'lends to this business' : 'borrows from this business'}</span></span> },
    { key: 'where', label: 'Warehouses', render: (g) => <span className={s.small}>{g.locations.map((l) => l.code ?? l.name).filter(Boolean).join(', ') || '—'}</span> },
    { key: 'products', label: 'Products', align: 'right', width: 90, render: (g) => <span className={s.num}>{g.linkedProducts}</span> },
    { key: 'status', label: 'Status', width: 100, render: (g) => <span className={s.small}>{g.status.toLowerCase()}</span> },
  ], [])

  return (
    <div className={s.routes}>
      <section className={s.howChosen} aria-label="Where a Follow number comes from">
        <b className={s.small}>Where a Follow number comes from — first match wins</b>
        <ol className={s.steps}>
          {FOLLOW_STEPS.map((step, i) => (
            <li key={step.n} className={s.step}>
              <span className={s.stepBox}><b>{step.n}</b> {step.title} <span className={s.muted}>· {step.sub}</span></span>
              {i < FOLLOW_STEPS.length - 1 && <ArrowRight size={13} aria-label="else" className={s.stepArrow} />}
            </li>
          ))}
        </ol>
      </section>

      <section className={s.card} aria-label="Channel policies">
        <div className={s.cardHead}>
          <div>
            <h2 className={s.cardTitle}>Channel policies</h2>
            <p className={s.muted}>Hold switch and new-listing default per channel, market and account. Most specific row wins: account → market → channel.</p>
          </div>
          <Link href={policyHistoryHref} className="nds-cell-title-link">History of policies</Link>
        </div>
        <DataGrid<PolicyRow> headerMenus={false} size="sm" columns={policyColumns} rows={table} rowKey={policyRowKey}
          rowClassName={(p) => (p.pushesPaused ? s.heldRow : undefined)}
          emptyState={<span className={s.muted}>{overview ? 'No policies — every channel-market pushes normally, new listings are born Following.' : 'Reading…'}</span>} />
        <div className={s.policyAdd}>
          <label className={s.fieldLabel}>
            <span>Channel</span>
            <Tip help={CONTROL_HELP.policyChannelSelect} width={140}>
              <Listbox ariaLabel="Policy channel" value={polChannel} options={[...QUANTITY_CHANNELS]}
                onChange={(channel) => { setPolChannel(channel); setPolAccount(''); setPolMarket((m) => (policyMarketChoices(channel, allRows).some((o) => o.value === m) ? m : '*')) }} />
            </Tip>
          </label>
          <label className={s.fieldLabel}>
            <span>Market</span>
            <Tip help={CONTROL_HELP.policyMarketSelect} width={140}>
              <Listbox ariaLabel="Policy market" value={polMarket} onChange={setPolMarket} options={marketChoices} />
            </Tip>
          </label>
          <label className={s.fieldLabel}>
            <span>Account</span>
            <span className={s.accountSelect}><Listbox ariaLabel="Policy account" value={polAccount} onChange={setPolAccount} options={accountOptions} /></span>
          </label>
          <Tip help={CONTROL_HELP.policyAddPause}><Checkbox label="Hold stock sync" checked={polHold} onChange={(e) => setPolHold(e.target.checked)} /></Tip>
          <Tip help={CONTROL_HELP.policyAddBornPaused}><Checkbox label="New listings start held" checked={polNewHeld} onChange={(e) => setPolNewHeld(e.target.checked)} /></Tip>
          <Button size="sm" variant="primary" heldReason={heldReason ?? (!polHold && !polNewHeld ? 'Tick Hold stock sync or New listings start held' : null)} onClick={addPolicy}>
            <Plus size={13} aria-hidden /> Add policy…
          </Button>
        </div>
        <p className={s.cardFoot}>
          Market: any market a listing is on ({marketChoices.slice(1).map((o) => o.value).join(', ') || 'IT, DE, FR, ES'}) or All markets; Etsy offers All markets only. Account: All accounts, or one account — that writes the account’s own row, never the all-accounts row.
        </p>
        <p className={s.cardFoot}>
          <Info size={11} aria-hidden /> Hold stock sync = channel-market kill-switch: quantities freeze on the marketplace until Release stock sync (which recascades pool truth). It never stops selling. FBA stays Amazon-managed regardless.
        </p>
      </section>

      <div className={s.rulesGrid}>
        <div className={s.rulesSide}>
          <section className={s.card} aria-label="Location routes">
            <h2 className={s.cardTitle}>Location routes</h2>
            <p className={s.muted}>Which warehouses feed which channel and market, for every market without its own Sells from list.</p>
            {ownList && (
              <Banner tone="info" title="Some markets choose their own warehouses">
                {ownList}: set in Sells from per market (next card). These routes apply to the other markets.
              </Banner>
            )}
            <DataGrid<SyncLocation> headerMenus={false} size="sm" columns={locColumns} rows={locations} rowKey={LOC_KEY}
              rowClassName={(l) => (editing === l.code ? s.editRow : undefined)}
              emptyState={<span className={s.muted}>{overview ? 'No locations.' : 'Reading…'}</span>} />
            {pending && (
              <Banner tone="warning" title={`Save: ${routeSaveWords(pending.code, pending.tokens)}`}
                action={<span className={s.inlineEdit}>
                  <Button size="sm" onClick={() => setPending(null)}>Back</Button>
                  <Button size="sm" variant="primary" heldReason={routesHeld} onClick={() => void saveRoutes()}>Save and recascade</Button>
                </span>}>
                Every product stocked at {pending.code} is pushed again with its new number.
              </Banner>
            )}
          </section>

          <section className={s.card} aria-label="Shared pool">
            <h2 className={s.cardTitle}>Shared pool</h2>
            <p className={s.muted}>Products that sell from another business’s stock</p>
            <DataGrid<PoolGrant> headerMenus={false} size="sm" columns={poolColumns} rows={grants} rowKey={POOL_KEY}
              emptyState={<span className={s.muted}>{pool.error ? `The pool did not answer: ${pool.error}` : pool.data ? 'No shared pool: every product sells from this business’s own stock.' : 'Reading…'}</span>} />
            <p className={s.cardFoot}>
              Pool is shown beside own stock, never added. A hold kept for another business shows “Held for …” in place of Release. Switch own stock ↔ shared pool in <Link href={OLD_PAGES.sharing} className="nds-cell-title-link">Settings › Sharing</Link>.
            </p>
          </section>
        </div>

        <div className={s.rulesSide}>
          <section className={s.card} aria-label="Sells from, per market">
            <h2 className={s.cardTitle}>Sells from, per market</h2>
            <p className={s.muted}>Ordered warehouse list per market. A market with a list sells only from it, the top warehouse first.</p>
            <DataGrid<SellsFromRow> headerMenus={false} size="sm" columns={sellsColumns} rows={sellsFrom} rowKey={SELLS_KEY}
              emptyState={<span className={s.muted}>{overview ? 'No market has a list: the location routes decide everywhere.' : 'Reading…'}</span>} />
            <p className={s.cardFoot}>
              Edit opens the same Sells from picker as the product Matrix: it shows a dry run first (which listings change) and saves on your yes. A single Amazon EU market is refused: the EU list is one for the group. The same list also decides the sale location of an order. For one product: open the Matrix from its <Link href={OLD_PAGES.productSheet} className="nds-cell-title-link">product page</Link>.
            </p>
          </section>

          <section className={s.card} aria-label="Shopify mirror">
            <h2 className={s.cardTitle}>Shopify mirror{shopify.data ? ` · ${shopUnits.toLocaleString('en')} units` : ''}</h2>
            <p className={s.muted}>Read on Shopify webhooks and by the read-back job</p>
            <DataGrid<ShopifyLocation> headerMenus={false} size="sm" columns={shopColumns} rows={shopLocations} rowKey={SHOP_KEY}
              emptyState={<span className={s.muted}>{shopify.error ? `Shopify locations did not answer: ${shopify.error}` : shopify.data ? 'No Shopify location.' : 'Reading…'}</span>} />
            <p className={s.cardFoot}>
              Shopify’s own number at its locations: read only, shown apart, never added to stock. Switched on or off in <Link href={OLD_PAGES.shopifyLocations} className="nds-cell-title-link">Locations › Shopify locations</Link>.
            </p>
          </section>
        </div>
      </div>

      <p className={s.muted}><Info size={11} aria-hidden /> Every change here is written to History with before → after.</p>
      {sellsEdit && overview && (
        <MarketSourcesDialog row={sellsEdit} locations={overview.locations} onClose={() => setSellsEdit(null)} notify={notify} onSaved={onChanged} />
      )}
    </div>
  )
}

type Upload = NonNullable<SyncOverview['uploadVsPool']>[number]
const UPLOAD_KEY = (u: Upload) => u.id

/** "Your upload vs pool (last 24h)" — the old card, word for word, held on the Drift tab until ST-15 (board S19b). */
export function UploadVsPool({ overview }: { overview: SyncOverview | null }) {
  const [showAll, setShowAll] = useState(false)
  const uploads = overview?.uploadVsPool ?? []
  const shown = showAll ? uploads : uploads.slice(0, 5)
  const columns = useMemo<Array<Column<Upload>>>(() => [
    { key: 'at', label: 'When', width: 110, render: (u) => <span className={s.muted}>{new Date(u.createdAt).toLocaleTimeString()}</span> },
    { key: 'channel', label: 'Channel', width: 100, render: (u) => u.channel },
    { key: 'what', label: 'Difference', render: (u) => <span className={s.small}>{u.errorMessage}</span> },
  ], [])
  return (
    <section className={s.card} aria-label="Your upload vs pool (last 24h)">
      <h2 className={s.cardTitle}>Your upload vs pool (last 24h)</h2>
      {uploads.length === 0
        ? <p className={s.muted}>No divergence detected — marketplace quantities match the pool everywhere the read-backs looked.</p>
        : <DataGrid<Upload> headerMenus={false} size="sm" columns={columns} rows={shown} rowKey={UPLOAD_KEY} />}
      {uploads.length > 5 && (
        <Tip help={showAll ? CONTROL_HELP.showFewerRows : CONTROL_HELP.showAllRows}>
          <Button size="xs" variant="link" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer' : `Show all ${uploads.length}`}</Button>
        </Tip>
      )}
      <p className={s.cardFoot}>
        Your own marketplace uploads never overwrite the pool — the sync restores pool truth and logs the difference here.
      </p>
    </section>
  )
}
