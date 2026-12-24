'use client'

/**
 * BM.B1 — Budget Manager, the Helium 10-matched monthly-budget cockpit.
 * One row per marketplace (H10's "Profile"): Auto Pacing · Stop Over Spend ·
 * Last Month · This Month · Next Month Budget, over the shared AdsDataGrid +
 * AdsPageHeader so the whole ads console moves in lockstep. The gear opens a
 * Settings modal (monthly budget + per-day distribution), the kebab opens a
 * More drawer (per-campaign min/max limits), and the header's primary button
 * opens the FAQ drawer. Spend + sparklines + pacing come live from
 * GET /advertising/budget-manager (BM.B2). Plan writes go through POST /plans
 * (idempotent by marketplace+month); limits through POST /campaign-limit.
 *
 * Auto Pacing / Stop Over Spend are flags here; the enforcement engine (BM.B3,
 * `ad-budget-enforce`) acts on them and floors bids instead of pausing.
 *
 * AM-8 — whether that engine is LIVE is never written into this page. Every label,
 * the FAQ and the toasts read `engine` from GET /budget-manager/enforcement, which is
 * the engine's own gate (`budgetEnforceMode`): the screen used to say "dry-run, nothing
 * applied" while the engine wrote real budgets.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, Input, SegmentedControl, Toggle, ToolbarButton } from '@/design-system/primitives'
import { Field } from '@/design-system/components/Field'
import { Check, Info, Settings, MoreVertical, ChevronDown, ChevronLeft, ChevronRight, Pencil, AlertTriangle, BadgeDollarSign, Sparkles, Network, Search, Wallet } from 'lucide-react'
import { AdsPageHeader } from '../_shell/AdsPageHeader'
import { FLAG, MARKET_NAME, orderMarketCodes } from '../_shell/adsMarkets'
import { useAdsMarketplace, useSharedAdsMarket } from '../_shell/MarketplaceContext'
import { AdsDataGrid, type GridColumn, type GridPrefs, type GridSelectFilter } from '../campaigns/_grid/AdsDataGrid'
import { getBackendUrl } from '@/lib/backend-url'
import '@/design-system/styles/tokens.css'
import '@/design-system/styles/primitives.css'
import '@/design-system/styles/components.css'
import { Banner, Modal, Drawer, Menu } from '@/design-system/components'
import './budget-manager.css'
import { ControlPlane } from './ControlPlane'
import { BudgetPoolsDrawer } from './BudgetPoolsDrawer'
import { NO_MONTHLY_CAP, readMonthlyBudgetCents } from '../_shared/budgetInput'
import { budgetMonthOf } from './budgetMonth'
import { nextMonthSaved, type NextMonthPlan } from './nextMonth'
import { initialLimitEdits } from './limitEdits'
import { money } from '../campaigns/_grid/format'

// ── types (mirror ads-budget-manager.service BudgetManagerResult) ──────────
interface SpendSlice { month: string; budgetCents: number; spendCents: number | null; pct: number | null; daily: number[] }
interface Row {
  id: string | null; marketplace: string; tag: string | null; month: string
  monthlyBudgetCents: number; autoPacing: boolean; stopOverSpend: boolean
  calendar: Array<{ day: number; pct: number }>; campaignLimitCount: number
  spendCents: number | null; pct: number | null; expectedPct: number
  status: 'on-track' | 'over' | 'under' | 'no-budget'
  daily: number[]; forecastSpendCents: number | null; projectedOverspend: boolean
  lastMonth: SpendSlice; nextMonthBudgetCents: number | null
}
interface Result {
  month: string; prevMonth: string; nextMonth: string; daysInMonth: number; dayOfMonth: number
  // AM-17 — the complete budget days pace and forecast count, the last day the report covers, the day boundary.
  elapsedDays?: number; dataThrough?: string | null; dayBoundary?: string
  rows: Row[]
  totals: { budgetCents: number; spendCents: number; pct: number | null; lastMonthSpendCents: number; nextMonthBudgetCents: number }
}
// BM.B3 enforcement preview (drives the pacing banner + Allocation Map canvas).
interface EnfCampaign { id: string; name: string; currentDailyCents: number; targetDailyCents: number | null; deltaCents: number; clamp: 'min' | 'max' | 'floor' | null; suppress: boolean; restore: boolean; currentlySuppressed: boolean }
interface EnfPlan { marketplace: string; month: string; capCents: number; mtdSpendCents: number; remainingBudgetCents: number; remainingDays: number; dayOfMonth: number; daysInMonth: number; autoPacing: boolean; stopOverSpend: boolean; capReached: boolean; todayTargetCents: number | null; campaigns: EnfCampaign[] }
// AM-8 — the engine's real mode, from the server (`budgetEnforceMode`): the one source for every sentence below.
interface EngineMode { mode: string; live: boolean; label: string; sentence: string }
interface EnforcementResult { month: string; plans: EnfPlan[]; totals: { plans: number; budgetChanges: number; suppressing: number; restoring: number; netDeltaCents: number }; engine?: EngineMode }
/** What to say about the engine when its mode could not be read: never a guess. */
const ENGINE_UNKNOWN = 'The budget engine’s mode could not be read, so this page cannot say whether it is live.'

const mktName = (m: string) => MARKET_NAME[m] ?? m

const API = () => getBackendUrl()
const pctTxt = (p: number | null | undefined) => (p == null ? '—' : `${(p * 100).toFixed(p >= 1 ? 0 : 1)}%`)
const STATUS_COLOR: Record<Row['status'], string> = { 'on-track': '#1f9d5b', over: '#d9534f', under: '#1f6fde', 'no-budget': '#9aa3b0' }
const STATUS_LABEL: Record<Row['status'], string> = { 'on-track': 'On track', over: 'Over pace', under: 'Under pace', 'no-budget': 'No budget' }

// AM-36 — the month of today's budget day (UTC), not the browser's local month; see budgetMonth.ts.
const nowMonth = () => budgetMonthOf()
const shiftM = (month: string, d: number) => { const [y, m] = month.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1 + d, 1)); return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}` }
const monthLabel = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }
const daysIn = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate() }
const parseEur = (s: string) => Math.max(0, Math.round((parseFloat(s.replace(',', '.')) || 0) * 100))

async function postJson(path: string, body: Record<string, unknown>): Promise<boolean> {
  try { const r = await fetch(`${API()}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); return r.ok && j?.error == null } catch { return false }
}

/** Next month's budget: the plan as the server saved it, or null. */
async function postNextMonth(body: { marketplace: string; month: string; monthlyBudgetCents: number; switchesFromMonth: string }): Promise<NextMonthPlan | null> {
  try {
    const r = await fetch(`${API()}/api/advertising/budget-manager/plans`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => null) as (NextMonthPlan & { error?: unknown }) | null
    return r.ok && j && j.error == null ? j : null
  } catch { return null }
}

// ── tiny inline SVG sparkline ──────────────────────────────────────────────
function Sparkline({ data, color = '#1f6fde' }: { data: number[]; color?: string }) {
  const w = 92, h = 26, pad = 2
  if (!data || data.length === 0) return <svg className="bm-spark" width={w} height={h} aria-hidden="true" />
  const max = Math.max(...data, 1), n = data.length
  const hasData = data.some((v) => v > 0)
  const pts = data.map((v, i) => { const x = n === 1 ? w / 2 : pad + (i / (n - 1)) * (w - pad * 2); const y = h - pad - (v / max) * (h - pad * 2); return `${x.toFixed(1)},${y.toFixed(1)}` }).join(' ')
  return (
    <svg className="bm-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {hasData
        ? <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
        : <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#dfe3e9" strokeWidth="1.5" />}
    </svg>
  )
}

// ── inline Active / Paused control (matches H10's pill + chevron menu) ──────
function StatusControl({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Menu
      className="bm-status"
      label={<>{value ? 'Active' : 'Paused'} <ChevronDown size={12} /></>}
      triggerProps={{ className: `bm-pill ${value ? 'on' : 'off'}`, 'aria-label': `Status: ${value ? 'Active' : 'Paused'}` }}
      items={[
        // The check marks which one is current. `Menu` items carry no selected state of their
        // own, and the pill alone cannot say it once the list is covering it.
        { id: 'active', label: 'Active', icon: value ? <Check size={12} /> : <span className="bm-mi-gap" />, onSelect: () => onChange(true) },
        { id: 'paused', label: 'Paused', icon: !value ? <Check size={12} /> : <span className="bm-mi-gap" />, onSelect: () => onChange(false) },
      ]}
    />
  )
}

// ── Settings modal: monthly budget + per-day distribution ───────────────────
function SettingsModal({ row, month, onClose, onSaved, toast }: { row: Row; month: string; onClose: () => void; onSaved: () => void; toast: (m: string) => void }) {
  const dim = daysIn(month)
  const [budget, setBudget] = useState(row.monthlyBudgetCents ? (row.monthlyBudgetCents / 100).toFixed(2) : '')
  const [autoPacing, setAutoPacing] = useState(row.autoPacing)
  const [stopOverSpend, setStopOverSpend] = useState(row.stopOverSpend)
  const [custom, setCustom] = useState(row.calendar.length > 0)
  const evenPct = +(100 / dim).toFixed(2)
  const [cal, setCal] = useState<number[]>(() => { const a = Array(dim).fill(evenPct); for (const c of row.calendar) if (c.day >= 1 && c.day <= dim) a[c.day - 1] = c.pct; return a })
  const [saving, setSaving] = useState(false)
  const sum = cal.reduce((s, v) => s + (Number(v) || 0), 0)
  // PR 1c — the monthly cap is read by `_shared/budgetInput.ts`. €0 means "no cap" to the engine
  // (pacing and Stop Over Spend only act when the cap is > 0), so an empty box saves €0 and says
  // so; text or a negative amount is refused (text used to save €0 and silently remove the cap).
  const budgetRead = readMonthlyBudgetCents(budget)
  const budgetCents = budgetRead.ok ? budgetRead.cents : 0
  const perDay = budgetCents > 0 ? budgetCents / dim : 0

  const save = async () => {
    if (!budgetRead.ok) return // Save is off while the field says why
    setSaving(true)
    const calendar = custom ? cal.map((pct, i) => ({ day: i + 1, pct: Number(pct) || 0 })) : []
    const ok = await postJson('/api/advertising/budget-manager/plans', { ...(row.id ? { id: row.id } : {}), marketplace: row.marketplace, month, monthlyBudgetCents: budgetRead.cents, autoPacing, stopOverSpend, calendar })
    setSaving(false)
    if (ok) { toast('Budget saved.'); onSaved(); onClose() } else toast('Save failed.')
  }

  return (
    <Modal open onClose={onClose} title={`${FLAG[row.marketplace] ? `${FLAG[row.marketplace]} ` : ''}${mktName(row.marketplace)} — ${monthLabel(month)}`} subtitle="Set the monthly budget and how it is distributed across the month." size="lg"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={saving || !budgetRead.ok || (custom && Math.abs(sum - 100) > 0.5)} onClick={save}>{saving ? 'Saving…' : 'Save budget'}</Button></>}>
      <div className="bm-set">
        <Field
          label="Monthly budget"
          hint={budgetCents > 0 ? `≈ ${money(Math.round(perDay))}/day even across ${dim} days. ${NO_MONTHLY_CAP}` : `${NO_MONTHLY_CAP} Set one to pace this market or stop over spend.`}
          error={budgetRead.ok ? undefined : budgetRead.message}
        >
          <Input fieldClassName="bm-eurin" prefix="€" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="No cap" />
        </Field>

        <div className="bm-set-controls">
          <label className="bm-swrow"><span><b>Auto Pacing</b><em>Distribute the monthly budget across the month automatically.</em></span><Toggle checked={autoPacing} onChange={setAutoPacing} aria-label="Auto Pacing" /></label>
          <label className="bm-swrow"><span><b>Stop Over Spend</b><em>When the monthly cap is reached, suppress delivery (bid-floor, never pause).</em></span><Toggle checked={stopOverSpend} onChange={setStopOverSpend} aria-label="Stop Over Spend" /></label>
        </div>

        <div className="bm-set-dist">
          <label className="bm-swrow tight"><span><b>Custom daily distribution</b><em>Weight specific days (tentpole events) instead of an even split.</em></span><Toggle checked={custom} onChange={setCustom} aria-label="Custom daily distribution" /></label>
          {custom && <>
            <div className="bm-cal-tools">
       <Button onClick={() => setCal(Array(dim).fill(evenPct))}>Distribute evenly</Button>
              <span className={`bm-cal-sum ${Math.abs(sum - 100) > 0.5 ? 'bad' : 'ok'}`}>Total {sum.toFixed(1)}%{Math.abs(sum - 100) > 0.5 ? ' — must equal 100%' : ''}</span>
            </div>
            <div className="bm-cal-grid">
              {cal.map((v, i) => (
                <label key={i} className="bm-cal-day" title={`Day ${i + 1}`}>
                  <span className="d">{i + 1}</span>
                  <Input size="xs" fieldClassName="bm-cal-in" inputMode="decimal" value={v} onChange={(e) => setCal((c) => c.map((x, j) => (j === i ? (Number(e.target.value) || 0) : x)))} aria-label={`Day ${i + 1} percent`} />
                </label>
              ))}
            </div>
          </>}
        </div>
      </div>
    </Modal>
  )
}

// ── More drawer: per-campaign min/max budget limits ─────────────────────────
// CM-30 — each campaign's OWN Min/Max Budget, the same numbers as the Campaigns grid (see limitEdits.ts).
interface BmCampaign { id: string; name: string; status: string; dailyBudgetCents: number; minCents: number | null; maxCents: number | null; oldMonthLimit?: { minCents: number | null; maxCents: number | null } | null }
/** POST, and the server's reason when it says no. */
async function postWithReason(path: string, body: Record<string, unknown>): Promise<{ ok: boolean; reason: string | null }> {
  try {
    const r = await fetch(`${API()}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({})) as { ok?: boolean; error?: string }
    return r.ok && j?.ok !== false && j?.error == null ? { ok: true, reason: null } : { ok: false, reason: j?.error ?? `The server answered ${r.status}.` }
  } catch { return { ok: false, reason: 'No answer from the server.' } }
}
function MoreDrawer({ row, month, onClose, onSaved, toast }: { row: Row; month: string; onClose: () => void; onSaved: () => void; toast: (m: string) => void }) {
  const [camps, setCamps] = useState<BmCampaign[] | null>(null)
  const [edits, setEdits] = useState<Record<string, { min: string; max: string }>>({})
  const [oldCount, setOldCount] = useState(0)
  const [saving, setSaving] = useState(false)
  const [statusFilter, setStatusFilter] = useState<'ENABLED' | 'PAUSED' | 'ALL'>('ENABLED')
  const [search, setSearch] = useState('')

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const j = await fetch(`${API()}/api/advertising/budget-manager/campaigns?marketplace=${encodeURIComponent(row.marketplace)}&month=${month}`).then((r) => r.json())
        if (!alive) return
        const list: BmCampaign[] = Array.isArray(j?.campaigns) ? j.campaigns : []
        setCamps(list)
        const init = initialLimitEdits(list)
        setEdits(init.edits)
        setOldCount(init.oldCount)
      } catch { if (alive) setCamps([]) }
    })()
    return () => { alive = false }
  }, [row.marketplace, month])

  const dirty = useMemo(() => {
    if (!camps) return [] as BmCampaign[]
    return camps.filter((c) => { const e = edits[c.id]; if (!e) return false; const min = e.min === '' ? null : parseEur(e.min); const max = e.max === '' ? null : parseEur(e.max); return min !== c.minCents || max !== c.maxCents })
  }, [camps, edits])
  const shown = useMemo(() => (camps ?? []).filter((c) => (statusFilter === 'ALL' || c.status === statusFilter) && c.name.toLowerCase().includes(search.trim().toLowerCase())), [camps, statusFilter, search])

  const saveAll = async () => {
    setSaving(true)
    let ok = 0
    const reasons: string[] = []
    for (const c of dirty) {
      const e = edits[c.id]
      const r = await postWithReason('/api/advertising/budget-manager/campaign-limit', { marketplace: row.marketplace, month, campaignId: c.id, minCents: e.min === '' ? null : parseEur(e.min), maxCents: e.max === '' ? null : parseEur(e.max) })
      if (r.ok) ok++
      else reasons.push(`${c.name}: ${r.reason}`)
    }
    setSaving(false)
    const failed = reasons.length ? `${reasons.length} not saved — ${reasons[0]}${reasons.length > 1 ? ` (and ${reasons.length - 1} more)` : ''}` : ''
    toast(ok ? `Saved limits for ${ok} campaign${ok === 1 ? '' : 's'}.${failed ? ` ${failed}` : ''}` : (failed || 'Save failed.'))
    if (ok) { onSaved() }
  }

  return (
    <Drawer open onClose={onClose} title={`Campaign Budget Limits — ${mktName(row.marketplace)}`}
   footer={<><span className="bm-more-foot">{dirty.length ? `${dirty.length} change${dirty.length === 1 ? '' : 's'}` : 'No changes'}</span><Button variant="primary" disabled={saving || !dirty.length} onClick={saveAll}>{saving ? 'Saving…' : 'Save limits'}</Button></>}>
      <p className="bm-more-intro">Set a minimum and maximum daily budget per campaign. These are the campaign’s own Min/Max Budget — the same numbers the Campaigns grid shows, kept for every month. Auto Pacing keeps each campaign within them, and Nexus refuses a daily budget outside them.</p>
      {oldCount > 0 && (
        <Banner tone="warning" title={`${oldCount} older limit${oldCount === 1 ? '' : 's'} not in use`}>
          {oldCount === 1 ? 'One campaign has' : `${oldCount} campaigns have`} a limit saved only on {monthLabel(month)}’s plan by the earlier Budget Manager. Auto Pacing no longer reads it. It is filled in below: Save limits to keep it as the campaign’s own Min/Max Budget, or clear the boxes to drop it.
        </Banner>
      )}
      {camps == null ? <div className="bm-more-loading">Loading campaigns…</div>
        : camps.length === 0 ? <div className="bm-more-empty">No campaigns in {mktName(row.marketplace)}.</div>
        : (<>
          <div className="bm-more-filter">
            <SegmentedControl
              size="sm"
              className="bm-seg"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as 'ENABLED' | 'PAUSED' | 'ALL')}
              options={[{ value: 'ENABLED', label: 'Enabled' }, { value: 'PAUSED', label: 'Paused' }, { value: 'ALL', label: 'All' }]}
            />
            <Input size="sm" fieldClassName="bm-more-search" leadingIcon={<Search size={13} />} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search campaigns…" aria-label="Search campaigns" />
            <span className="bm-more-count">{shown.length} of {camps.length}</span>
          </div>
          {shown.length === 0 ? <div className="bm-more-empty">No campaigns match this filter.</div> : (
            <div className="bm-more-list">
              <div className="bm-more-head"><span>Campaign</span><span>Daily</span><span>Min €/day</span><span>Max €/day</span></div>
              {shown.map((c) => (
                <div className="bm-more-row" key={c.id}>
                  <span className="nm"><span className={`bm-cdot ${c.status === 'ENABLED' ? 'on' : c.status === 'PAUSED' ? 'pa' : 'ar'}`} />{c.name}</span>
                  <span className="db">{money(c.dailyBudgetCents)}</span>
                  <Input size="sm" fieldClassName="lim" inputMode="decimal" placeholder="—" value={edits[c.id]?.min ?? ''} onChange={(e) => setEdits((p) => ({ ...p, [c.id]: { min: e.target.value, max: p[c.id]?.max ?? '' } }))} aria-label={`Min for ${c.name}`} />
                  <Input size="sm" fieldClassName="lim" inputMode="decimal" placeholder="—" value={edits[c.id]?.max ?? ''} onChange={(e) => setEdits((p) => ({ ...p, [c.id]: { min: p[c.id]?.min ?? '', max: e.target.value } }))} aria-label={`Max for ${c.name}`} />
                </div>
              ))}
            </div>
          )}
        </>)}
    </Drawer>
  )
}

// ── FAQ drawer ───────────────────────────────────────────────────────────────
// AM-8 / AM-17 — the answers that depend on the engine's mode or the pace rule read them; nothing is asserted here.
const faqFor = (engine: EngineMode | null, dayBoundary: string): Array<{ q: string; a: string }> => [
  { q: 'What is Budget Manager?', a: 'A cockpit for your monthly Amazon ad budget per market. It reads spend from Amazon’s daily report, compares it to your cap and the expected pace-to-date, and — when its engine is live — distributes the budget across campaigns and suppresses delivery before you overspend.' },
  { q: 'Is the budget engine live right now?', a: engine ? `${engine.label}. ${engine.sentence}` : ENGINE_UNKNOWN },
  { q: 'How does Auto Pacing allocate the budget?', a: 'It turns your monthly cap into daily campaign budgets, weighted by your distribution calendar and how much of the month remains, then flexes each campaign within the min/max limits you set under “More”. It only acts when a market is projected over its cap. Every change it makes is recorded in the change log.' },
  { q: 'What does Stop Over Spend do at the cap?', a: 'When month-to-date spend reaches the cap, it suppresses delivery by dropping bids to the floor (~€0.02) — it never pauses campaigns, which would disrupt Amazon’s ranking. Bids restore automatically next month or when you raise the cap.' },
  { q: 'How is “This Month” pace calculated?', a: `Over complete days only: a budget day runs ${dayBoundary}, and today is not counted until it is over (Amazon’s daily report for it arrives the next morning). Expected pace is the share of the month those days make up (or your calendar’s weighting through them); the month-end forecast is the spend over those days, per day, times the days in the month. If spend is more than 10 points ahead it shows “Over pace”, more than 10 behind “Under pace”, otherwise “On track”.` },
  { q: 'Can I keep full manual control?', a: `Yes. Leave Auto Pacing and Stop Over Spend off and edit every budget by hand; they are independent per market. The engine right now: ${engine ? engine.sentence : ENGINE_UNKNOWN}` },
  { q: 'What is the Next Month Budget column?', a: 'A budget you pre-set for next month so pacing starts on day one. Click the cell to set it; it creates next month’s plan for that market, with Auto Pacing and Stop Over Spend as they are in the month you are looking at.' },
  { q: 'Does it support multiple markets?', a: 'Yes — one row per Amazon marketplace (Italy, Germany, France, Spain, …). Use the market selector to focus on one, or manage them all at once.' },
  { q: 'Where can I see what changed?', a: 'Every budget and bid change is recorded in the change log with its reason (manual vs automation), so you can audit and reverse any adjustment.' },
]
function FaqDrawer({ open, onClose, engine, dayBoundary }: { open: boolean; onClose: () => void; engine: EngineMode | null; dayBoundary: string }) {
  const [openIdx, setOpenIdx] = useState(0)
  const FAQ = faqFor(engine, dayBoundary)
  return (
    <Drawer open={open} onClose={onClose} title="Budget Manager — FAQ">
      <div className="bm-faq">
        {FAQ.map((f, i) => (
          <div className={`bm-faq-item ${openIdx === i ? 'open' : ''}`} key={i}>
            <Button variant="quiet" block className="bm-faq-q" aria-expanded={openIdx === i} onClick={() => setOpenIdx((x) => (x === i ? -1 : i))}>{f.q}<ChevronDown size={16} className="chev" /></Button>
            {openIdx === i && <p className="bm-faq-a">{f.a}</p>}
          </div>
        ))}
      </div>
    </Drawer>
  )
}

// ── main ─────────────────────────────────────────────────────────────────────
export function BudgetManagerClient() {
  const [month, setMonth] = useState(nowMonth())
  const [result, setResult] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  // AM-28 — the viewer's shared market across the ads pages (each page used to start at "all" and forget the choice).
  const [market, setMarket] = useSharedAdsMarket()
  const { readMarkets, markets: adsMarkets } = useAdsMarketplace()
  const [settingsFor, setSettingsFor] = useState<Row | null>(null)
  const [moreFor, setMoreFor] = useState<Row | null>(null)
  const [faqOpen, setFaqOpen] = useState(false)
  const [editingNext, setEditingNext] = useState<string | null>(null)
  const [nextDraft, setNextDraft] = useState('')
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [enforcement, setEnforcement] = useState<EnforcementResult | null>(null)
  const [canvasOpen, setCanvasOpen] = useState(false)
  const [canvasMarket, setCanvasMarket] = useState('')
  // ACR.6 (R9) — pools share ONE daily budget across markets; the grid above caps each market for
  // one month. Different grain, same subject, so: a drawer here rather than a row in the grid.
  const [poolsOpen, setPoolsOpen] = useState(false)
  const toast = useCallback((m: string) => { setToastMsg(m); window.setTimeout(() => setToastMsg((cur) => (cur === m ? null : cur)), 2600) }, [])

  const load = useCallback(async (m: string) => {
    setLoading(true)
    try {
      // AM-34 — `no-store`: the route sends a 60-s browser cache header, so "Refresh view" could hand back the last answer.
      const r = await fetch(`${API()}/api/advertising/budget-manager?month=${m}`, { cache: 'no-store' }).then((x) => x.json())
      if (!r || !Array.isArray(r.rows)) { setResult(null); return }
      // Normalise once so a transient pre-BM.B2 payload (deploy lag) can't crash a render.
      const rows: Row[] = r.rows.map((x: Partial<Row>) => ({
        ...x,
        daily: Array.isArray(x.daily) ? x.daily : [],
        calendar: Array.isArray(x.calendar) ? x.calendar : [],
        campaignLimitCount: x.campaignLimitCount ?? 0,
        lastMonth: x.lastMonth ?? { month: r.prevMonth ?? '', budgetCents: 0, spendCents: null, pct: null, daily: [] },
        nextMonthBudgetCents: x.nextMonthBudgetCents ?? null,
      }) as Row)
      setResult({ ...r, rows })
      // refresh the BM.B3 enforcement preview alongside (non-blocking)
      fetch(`${API()}/api/advertising/budget-manager/enforcement?month=${m}`, { cache: 'no-store' }).then((x) => x.json()).then((e) => setEnforcement(e && Array.isArray(e.plans) ? e : null)).catch(() => setEnforcement(null))
    } catch { setResult(null) } finally { setLoading(false) }
  }, [])
  useEffect(() => { load(month) }, [month, load])

  const engine = enforcement?.engine ?? null
  const setFlag = async (row: Row, field: 'autoPacing' | 'stopOverSpend', value: boolean) => {
    const ok = await postJson('/api/advertising/budget-manager/plans', { ...(row.id ? { id: row.id } : {}), marketplace: row.marketplace, month, [field]: value })
    // AM-8 — say what switching it on means with the engine as it really is, not "Status updated successfully".
    // The toast is short; the status line under the month bar carries the engine's full sentence.
    const what = `${field === 'autoPacing' ? 'Auto Pacing' : 'Stop Over Spend'} ${value ? 'on' : 'off'} for ${mktName(row.marketplace)}.`
    if (ok) { toast(value ? `${what} Budget engine: ${engine ? `${engine.label}${engine.label === 'Live' ? ' — it acts on this within 30 minutes' : engine.live ? ' — only bid floors land until Resume' : ' — nothing reaches Amazon'}` : 'mode unknown'}.` : what); load(month) } else toast('Update failed.')
  }
  const saveNext = async (row: Row) => {
    // PR 1c — same reader as the settings modal: empty saves €0 ("no cap", as the box says), text or
    // a negative amount saves nothing and the toast says why (text used to save €0 = no cap).
    const read = readMonthlyBudgetCents(nextDraft)
    setEditingNext(null)
    if (!read.ok) { toast(`Next month budget not saved. ${read.message}`); return }
    const cents = read.cents
    // A new plan starts with the two switches of the month on screen; one that exists keeps its own (the server decides).
    const plan = await postNextMonth({ marketplace: row.marketplace, month: result!.nextMonth, monthlyBudgetCents: cents, switchesFromMonth: month })
    if (plan) { toast(nextMonthSaved(plan)); load(month) } else toast('Save failed.')
  }

  const markets = useMemo(() => {
    // Header dropdown offers real country markets only; legacy account-id rows
    // (e.g. a pre-merge profile id) still appear in the "All markets" grid.
    // Ads wave 4c — every market Nexus reads (from the connections), plus any market a row names; no fixed four.
    // In the Owner's order: IT, DE, ES, FR first, then reading-only markets.
    return orderMarketCodes([...readMarkets, ...(result?.rows ?? []).map((r) => r.marketplace).filter((m) => MARKET_NAME[m])], adsMarkets)
  }, [result, readMarkets, adsMarkets])

  const shownRows = useMemo(() => (result?.rows ?? []).filter((r) => market === 'all' || r.marketplace === market), [result, market])

  const columns: GridColumn<Row>[] = useMemo(() => [
    { key: 'autoPacing', label: 'Auto Pacing', metric: false, sortable: true, tip: 'Automatically distribute the monthly budget across the month.', sortValue: (r) => (r.autoPacing ? 1 : 0), render: (r) => <StatusControl value={r.autoPacing} onChange={(v) => setFlag(r, 'autoPacing', v)} /> },
    { key: 'stopOverSpend', label: 'Stop Over Spend', metric: false, sortable: true, tip: 'Suppress delivery (bid-floor, never pause) once the monthly cap is reached.', sortValue: (r) => (r.stopOverSpend ? 1 : 0), render: (r) => <StatusControl value={r.stopOverSpend} onChange={(v) => setFlag(r, 'stopOverSpend', v)} /> },
    { key: 'lastMonth', label: 'Last Month', metric: false, sortable: true, sortValue: (r) => r.lastMonth.spendCents ?? 0, render: (r) => (<span className="bm-cell"><Sparkline data={r.lastMonth.daily} color="#9aa3b0" /><span className="bm-cellv">{money(r.lastMonth.spendCents)}<i>{pctTxt(r.lastMonth.pct)}</i></span></span>) },
    { key: 'thisMonth', label: 'This Month', metric: false, sortable: true, sortValue: (r) => r.spendCents ?? 0, render: (r) => (<span className="bm-cell"><Sparkline data={r.daily} color={STATUS_COLOR[r.status]} /><span className="bm-cellv">{money(r.spendCents)}<i className={`st st-${r.status}`} title={STATUS_LABEL[r.status]}>{pctTxt(r.pct)}</i></span></span>) },
    { key: 'nextMonthBudget', label: 'Next Month Budget', metric: false, sortable: true, sortValue: (r) => r.nextMonthBudgetCents ?? -1, render: (r) => (
      editingNext === r.marketplace
        ? <Input size="xs" fieldClassName="bm-nextedit" prefix="€" autoFocus inputMode="decimal" value={nextDraft} placeholder="Empty = no cap" title={NO_MONTHLY_CAP} onChange={(e) => setNextDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveNext(r); if (e.key === 'Escape') setEditingNext(null) }} onBlur={() => saveNext(r)} aria-label="Next month budget" />
        : <Button variant="quiet" size="xs" className="bm-nextbtn" onClick={() => { setEditingNext(r.marketplace); setNextDraft(r.nextMonthBudgetCents != null && r.nextMonthBudgetCents > 0 ? (r.nextMonthBudgetCents / 100).toFixed(2) : '') }}>{r.nextMonthBudgetCents != null && r.nextMonthBudgetCents > 0 ? money(r.nextMonthBudgetCents) : r.nextMonthBudgetCents === 0 ? <span className="ph">No cap</span> : <span className="ph">Set budget</span>}<Pencil size={11} /></Button>
    ) },
  ], [editingNext, nextDraft, month, result, enforcement]) // eslint-disable-line react-hooks/exhaustive-deps — AM-8: the toggles' toast reads the engine
  /**
   * AGW (2026-09-05) — the legacy page un-froze its identity column by CSS (`budget-manager.css:8`,
   * `th.nm.fz, td.nm.fz { position: static; box-shadow: none; border-right: none }`): a six-column grid
   * needs no frozen column, and the sticky white ground used to paint over Auto Pacing. On the AG engine a
   * pin is a column property, so the page says it through the contract's controlled preferences instead —
   * every column visible in its own order, nothing frozen. `customizable={false}` below is unchanged.
   */
  const gridPrefs = useMemo<GridPrefs>(
    () => ({ visible: columns.filter((c) => !c.defaultHidden).map((c) => c.key), stickyFirst: false, stickyLast: false }),
    [columns],
  )

  const filters: GridSelectFilter[] = [
    { key: 'autoPacing', label: 'Auto Pacing', kind: 'select', placeholder: 'All', value: (row) => ((row as Row).autoPacing ? 'Active' : 'Paused'), options: [{ value: 'Active', label: 'Active' }, { value: 'Paused', label: 'Paused' }] },
    { key: 'stopOverSpend', label: 'Stop Over Spend', kind: 'select', placeholder: 'All', value: (row) => ((row as Row).stopOverSpend ? 'Active' : 'Paused'), options: [{ value: 'Active', label: 'Active' }, { value: 'Paused', label: 'Paused' }] },
  ]

  const renderFirst = (r: Row): ReactNode => (
    <span className="bm-first">
      <ToolbarButton icon={<MoreVertical size={15} />} label={`More for ${mktName(r.marketplace)}`} onClick={() => setMoreFor(r)} />
      <ToolbarButton icon={<Settings size={14} />} label={`Settings for ${mktName(r.marketplace)}`} onClick={() => setSettingsFor(r)} />
      {FLAG[r.marketplace] && <span className="bm-flag">{FLAG[r.marketplace]}</span>}
      <span className="bm-mkt">{mktName(r.marketplace)}{r.tag ? <em> · {r.tag}</em> : null}{r.campaignLimitCount > 0 ? <span className="bm-lim" title={`${r.campaignLimitCount} campaign limit${r.campaignLimitCount === 1 ? '' : 's'}`}>{r.campaignLimitCount} limit{r.campaignLimitCount === 1 ? '' : 's'}</span> : null}</span>
      {r.projectedOverspend && <span className="bm-warn" title={`Projected month-end spend ${money(r.forecastSpendCents)} exceeds budget`}><AlertTriangle size={13} /></span>}
    </span>
  )

  return (
    <div className="bm-page">
      <AdsPageHeader
        title="Budget Manager"
        subtitle="Monthly ad budget per market — pacing, spend, and limits."
        markets={markets} market={market} onMarketChange={setMarket}
        onDataSync={() => load(month)} syncing={loading}
        showDateRange={false}
        primaryAction={{ label: 'Budget Manager FAQ', icon: <Info size={14} />, onClick: () => setFaqOpen(true) }}
      />

      <div className="bm-monthbar">
        <ToolbarButton variant="boxed" icon={<ChevronLeft size={16} />} label="Previous month" onClick={() => setMonth(shiftM(month, -1))} />
        <b>{monthLabel(month)}</b>
        <ToolbarButton variant="boxed" icon={<ChevronRight size={16} />} label="Next month" onClick={() => setMonth(shiftM(month, 1))} />
        {month !== nowMonth() && <Button variant="link" size="sm" onClick={() => setMonth(nowMonth())}>This month</Button>}
        {result && <span className="bm-mb-sum">Budget <b>{money(result.totals.budgetCents)}</b> · Spent <b>{money(result.totals.spendCents)}</b>{result.totals.pct != null && <em> ({pctTxt(result.totals.pct)})</em>}</span>}
        <span className="bm-grow" />
    <Button onClick={() => setPoolsOpen(true)}><Wallet size={13} /> Budget Pools</Button>
    <Button onClick={() => { setCanvasMarket(enforcement?.plans[0]?.marketplace ?? markets[0] ?? ''); setCanvasOpen(true) }}><Network size={13} /> Allocation Map</Button>
        {result && <span className="bm-mb-day" title={result.dayBoundary ? `A budget day runs ${result.dayBoundary}. Pace and the month-end forecast count complete days only${result.dataThrough ? `; the daily report covers up to ${result.dataThrough}` : ''}.` : undefined}>Day {result.dayOfMonth} of {result.daysInMonth} (UTC days){result.elapsedDays != null ? ` · pace counts ${result.elapsedDays} complete day${result.elapsedDays === 1 ? '' : 's'}` : ''}</span>}
      </div>

      {/* AM-8 — the engine's real mode, said once it is read; it is the server's own reading of the engine's gate. */}
      {enforcement && <p className={`bm-engine${engine?.live ? ' is-live' : ''}`} role="status"><b>Budget engine: {engine ? engine.label : 'unknown'}.</b> {engine ? engine.sentence : ENGINE_UNKNOWN}</p>}

      {enforcement && (enforcement.totals.budgetChanges > 0 || enforcement.totals.suppressing > 0 || enforcement.totals.restoring > 0) && (
        <div className="bm-pacebar">
          <span className="ico"><Sparkles size={15} /></span>
          <span className="txt"><b>Auto Pacing preview</b> — {enforcement.totals.budgetChanges} budget change{enforcement.totals.budgetChanges === 1 ? '' : 's'}{enforcement.totals.suppressing > 0 ? ` · ${enforcement.totals.suppressing} suppressing` : ''}{enforcement.totals.restoring > 0 ? ` · ${enforcement.totals.restoring} restoring` : ''} today <em title={engine?.sentence ?? ENGINE_UNKNOWN}>· {engine ? (engine.live ? 'live — the engine applies these' : `${engine.label.toLowerCase()} — not applied`) : 'engine mode unknown'}</em></span>
          <span className="bm-grow" />
     <Button onClick={() => { setCanvasMarket(enforcement.plans[0]?.marketplace ?? ''); setCanvasOpen(true) }}><Network size={13} /> View Allocation Map</Button>
        </div>
      )}

      <AdsDataGrid<Row>
        rows={shownRows}
        loading={loading}
        rowId={(r) => r.id ?? `${r.marketplace}:${r.tag ?? ''}`}
        enabledFirst={(r) => r.status}
        noun="Market"
        firstColLabel="Marketplace"
        renderFirst={renderFirst}
        firstSortValue={(r) => mktName(r.marketplace)}
        columns={columns}
        filters={filters}
        selectable={false}
        customizable={false}
        prefs={gridPrefs}
        searchable
        searchPlaceholder="Search markets…"
        searchValue={(r) => mktName(r.marketplace)}
        defaultSort={{ key: 'thisMonth', dir: 'desc' }}
        emptyNode={<div className="bm-empty"><span className="ill"><BadgeDollarSign size={26} /></span><b>No budgets yet</b><span>Open a market’s settings (the gear) to set a monthly budget, then turn on Auto Pacing.</span></div>}
      />

      {settingsFor && <SettingsModal row={settingsFor} month={month} onClose={() => setSettingsFor(null)} onSaved={() => load(month)} toast={toast} />}
      {moreFor && <MoreDrawer row={moreFor} month={month} onClose={() => setMoreFor(null)} onSaved={() => load(month)} toast={toast} />}
      <FaqDrawer open={faqOpen} onClose={() => setFaqOpen(false)} engine={engine} dayBoundary={result?.dayBoundary ?? '00:00–24:00 UTC'} />
      <BudgetPoolsDrawer open={poolsOpen} onClose={() => setPoolsOpen(false)} toast={toast} />
      <ControlPlane open={canvasOpen} onClose={() => setCanvasOpen(false)} enforcement={enforcement} month={month} initialMarket={canvasMarket} onCommitted={() => load(month)} toast={toast} />

      {toastMsg && <div className="bm-toast" role="status">{toastMsg}</div>}
    </div>
  )
}
