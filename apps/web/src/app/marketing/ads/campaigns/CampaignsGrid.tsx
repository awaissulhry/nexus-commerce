'use client'

/**
 * CBN.2 — Ad Manager (campaigns grid), pixel-matched to Helium 10 Ads.
 *   CBN.2a = grid core (toolbar + metrics/edit modes + real rows + selection)
 *   CBN.2b = filter bar (range fields + presets)
 *   CBN.2c.1 = Customize Columns (full catalog incl. NTB + profit/settings, drag-reorder, show/hide, persisted)
 * Edit-mode inline batch (Discard/Apply) + Bulk Actions modal land in CBN.2c.2/c.3.
 */
import { formatDate } from '@/design-system/lib/format'
import { whenWords } from '../rules-automation/bid/_shared/format'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, Checkbox, Pill, Toggle, ToolbarButton } from '@/design-system/primitives'
import './campaigns-ds.css'
import { Listbox, Modal, SummaryTable } from '@/design-system/components'
import Link from '@/lib/workspaces/Link'
import { Settings2, Download, Wand2, Plus, ChevronDown, Library, Book, Search, Trash2, ListChecks, Pencil, Bot, Timer } from 'lucide-react'
import { TargetAcosCell, MinMaxBidCell, MinMaxBudgetCell, BudgetUtilCell, UsageHoursCell, BidAutomationCell, BidRuleCell, BidAlgoMenu, placementGovernor, BID_ALGOS, type BudgetUsageState } from '../_shared/RuleColumnCells'
import { RangePopover, ValuePopover, anchorFromEvent, type PopAnchor } from '../_shared/RuleColumnEditors'
import { atMinimumNote, bulkBudgetPatch, readBudgetChange, readDailyBudget, readTargetAcosPercent, summariseBudgetChange } from '../_shared/budgetInput'
import { CampaignNameCell, StatusCell, BiddingStrategyCell, StrategyModal, AutomationCell, AmazonDeliveryCell, STATUS_PILL, STRAT_LABEL } from '../_shared/CampaignRowCells'
import { ARCHIVE_IS_PERMANENT } from '../_shared/archiveWords'
import { AdsPageHeader } from '../_shell/AdsPageHeader'
import { orderMarketCodes } from '../_shell/adsMarkets'
import { useAdsMarketplace, useSharedAdsMarket } from '../_shell/MarketplaceContext'
import { describeWindow } from '@nexus/shared/data-vintage'
import { getBackendUrl } from '@/lib/backend-url'
import { enabledRank } from './_grid/enabledRank'
import { acosRank, eur, int, num, pct, roasText } from './_grid/format'
import { AdsDataGrid, type GridColumn, type GridPrefs } from './_grid/AdsDataGrid'
import { AdManagerGraph } from './AdManagerGraph'
import { reportFreshnessText, type IntradayInfo, type MarketFreshness } from './reportFreshness'
import { lastCompleteDays } from '../_shell/DateRangePicker'
import { InfoTip } from './InfoTip'

import { ExportScopeModal } from '../bulk/ExportScopeModal'
import { pillTone } from '../_shared/pillTone'
import { changedPlacementLanes } from '../_shared/placementLanes'
import { assignablePortfolios, sharedMarket, type PortfolioOption } from '../_shared/portfolioPicker'
import { readWrite, reasonText } from '../_shared/adsWrite'
import { latestRead } from '../_shared/latestRead'
import { campaignsListPath, readsFresh } from './_grid/campaignsRead'
import { bulkApplyMessage, type PartResult } from './_grid/bulkCampaignWrites'
import { askSendAnyway, confirmed, notSentPastLimits, readNeedsConfirmation } from '../_shared/sendAnyway'
import { matchesBidAutomation, matchesRuleFilter, ruleReach, type AccountWideRule, type RuleReach } from './_grid/campaignRules'
import { amazonEditHold } from './_grid/amazonEditHold'
import { PreferencesModal, type PreferencesColumnSpec, type PreferencesValue } from '@/design-system/patterns'
import { readColumnLayout, withVisibleColumnOrder, type ColumnLayoutPreferences } from '@/design-system/grid/preferencesLayout'
import { GridCard, GridPager } from '@/design-system/grid'

interface Camp {
  id: string; name: string; marketplace: string | null; status: string
  // NAF.SB.AS.2 — the Amazon EXTERNAL id. Already returned by
  // /advertising/campaigns; declared here so the Assign link can carry the
  // id the fleet actually speaks (plan args, findings and assignment targets
  // are all external ids; Campaign.id is internal and means nothing to them).
  externalCampaignId?: string | null
  adProduct?: string | null; type?: string | null
  biddingStrategy?: string | null; dailyBudget?: string | number | null
  spend?: number | string; sales?: number | string; acos?: number | string | null; roas?: number | string | null
  // ADM-H P7 — `orders?: number` sat here too, a key `/advertising/campaigns` has never sent.
  // A type that promises a field the payload lacks is exactly how `minMaxBudget` printed "None"
  // on 220 rows for a year: `??` chains read as defensive and are really just unreachable.
  impressions?: number | string; clicks?: number | string; ppcOrders?: number | null
  trueProfitCents?: number | null; trueProfitMarginPct?: number | string | null
  portfolioId?: string | null; startDate?: string | null; endDate?: string | null
  deliveryStatus?: string | null; deliveryReasons?: string[] | null
  lastSyncedAt?: string | null
  // CBN.2h.6 — Bulk-Actions-managed settings (from dynamicBidding). targetAcos is
  // a fraction (0.3 = 30%); placements hold the ToS/PDP/RoS bid multipliers (%).
  targetAcos?: number | null; bidAutomation?: boolean
  placements?: { tos: number | null; pdp: number | null; ros: number | null }
  // P3 — UI-only until Amazon fields exist (bid algorithm + min/max budget range)
  bidAlgorithm?: string | null
  // ADX G2 — the real Campaign.minBidCents / maxBidCents columns, which ads-write-gate.ts
  // enforces on every write to Amazon. U11c dropped the euro pair this used to be derived into
  // (`minMaxBid`): the cell and the popover are shared with Apply Rules now and both speak cents,
  // so one field in one unit is enough.
  minBidCents?: number | null
  maxBidCents?: number | null
  // ADM-H P1 — the budget twin, and REAL. This was `minMaxBudget?: {min,max}` in euros:
  // a key `/advertising/campaigns` has never returned, so the cell printed "None" on all
  // 220 rows forever while its pencil wrote React state that died on reload. Both halves
  // now speak the same cents the /guardrails endpoint takes and the write gate enforces.
  minBudgetCents?: number | null
  maxBudgetCents?: number | null
  // ADM-H P2 — Average Budget Utilization: a FRACTION (0.5 = 50%), null when nothing was
  // measurable, plus the number of days Amazon actually reported inside the picked window.
  avgBudgetUtil?: number | null
  avgBudgetUtilDays?: number
  // ADM-H P3 — columns that were rendering "—" over data already in AmazonAdsDailyPerformance.
  // Every one of these is `null` (never 0) when Amazon reported nothing: the cells say so.
  // ADM-A3 — new-to-brand and KENP, requested from Amazon for the first time 2026-08-26.
  // null = this campaign's ad product does not publish the metric (SP publishes no newToBrand
  // column at all); a number, including 0, is a real reading.
  ntbOrders?: number | null
  ntbSales?: number | null        // EUROS
  ntbUnits?: number | null
  ntbOrdersPct?: number | null    // FRACTION, derived (ntb ÷ total)
  ntbSalesPct?: number | null     // FRACTION, derived
  ntbUnitsPct?: number | null     // FRACTION, derived
  ntbOrderRate?: number | null    // FRACTION — Amazon's OWN rate, Sponsored Brands only
  kindleReads?: number | null
  kindleRoyalties?: number | null // EUROS
  topOfSearchIS?: number | null   // FRACTION — mean of the daily shares
  topOfSearchISDays?: number
  saleUnits?: number | null
  sameSkuSales?: number | null
  sameSkuSaleUnits?: number | null
  sameSkuOrders?: number | null
  otherSales?: number | null
  otherSalesPct?: number | null   // FRACTION
  asp?: number | null
  // ADM-P6 — TODAY's utilization, which is a different question from avgBudgetUtil above and has
  // a different source: Amazon's own `POST /sp/campaigns/budget/usage`, sampled every 5 minutes.
  // A FRACTION like its neighbour, and null whenever the state is not a reading.
  curBudgetUtil?: number | null
  curBudgetUtilState?: BudgetUsageState
  /** Amazon's usageUpdatedTimestamp — the age of the READING, never of this response. */
  curBudgetUtilAsOf?: string | null
  /** The denominator that fraction used, in euros — Amazon's own budget for a `live` reading. */
  curBudgetUtilBudget?: number | null
  // ADM-P6 — hours of the current budget day (00:00 UTC onwards), counted from the observation
  // spans. `hoursObserved` is the denominator both of them are honest only when stated beside.
  oobHours?: number | null
  actBidHours?: number | null
  hoursObserved?: number | null
  /** When sampling began. Nothing before it was watched, and neither feed can be backfilled. */
  usageSince?: string | null
}
type Mode = 'metrics' | 'edit'
/**
 * ADM-H P3 — the third token in this grid's empty-state vocabulary, and the one it was missing.
 * **None** = settable, nothing set · **—** = no value · **unknown** = the source did not say.
 * Twenty columns were printing `—` for four different truths; `unknown` separates "Amazon never
 * reported this" from "there is genuinely nothing here".
 */
const UNKNOWN = <span className="h10-rc-unknown" title="Amazon reported no value for this campaign on any day in the selected window. Not the same as zero.">unknown</span>
/**
 * ADM-H P5 — why a column is empty, per column. `na()` renders the same muted token everywhere;
 * only the sentence behind it changes, because only the reason changes.
 */
// `.h10-rc-unknown`, not `.h10-rc-none`: this grid's own stylesheet reserves the italic token for
// an ABSENCE of data and notes that `.h10-rc-none`'s #8a93a1 measures 3.10:1 on white and fails AA
// for body text. That was tolerable for a one-glyph dash; twelve columns of WORDS in it would not
// be, and these cells now carry words.
const na = (label: string, why: string): ReactNode => <span className="h10-rc-unknown" title={why}>{label}</span>

/**
 * 🔴 ADM-A2 — these reasons are PER ROW, not per column.
 *
 * This was a `Record<string, ReactNode>` keyed only by column, so every row got the same sentence.
 * On a Sponsored Products campaign "n/a — SP" is exactly right: Amazon does not report new-to-brand
 * or viewable impressions for SP, so the emptiness is Amazon's, not our ingest's. On a Sponsored
 * Display or Sponsored Brands campaign the same words are simply false — the metric IS reported for
 * that ad product — and the viewImpr tooltip went further and asserted "this account runs only
 * Sponsored Products", which the account itself disproves: 15 SPONSORED_DISPLAY + 4
 * SPONSORED_BRANDS campaigns, and 26 of the 6,045 campaign report rows are SPONSORED_DISPLAY
 * (measured 2026-08-26).
 *
 * A cell that states the wrong reason is the same class of defect as a cell that states the wrong
 * number — it sends the operator hunting for a gap in the pipeline that is not there, or worse,
 * tells them a metric can never arrive when enabling one SD campaign would produce it.
 *
 * So: SP rows keep the accurate "n/a — SP"; SD/SB rows say the honest thing instead — the metric
 * applies to them and Amazon has reported nothing (all three ingested fields — ntbOrders14d,
 * ntbSalesCents14d, viewableImpressions — are 0 on all 6,045 rows, and every SD/SB campaign is
 * currently paused).
 */
const SP_ONLY_METRICS = new Set(['ntbOrders', 'ntbOrdersPct', 'ntbOrderRate', 'ntbSales', 'ntbSalesPct', 'ntbUnits', 'ntbUnitsPct', 'viewImpr'])

const NTB_WHY_SP = 'New-to-brand is not offered on the Sponsored Products campaign report at all — Amazon\'s own allowed-column list for spCampaigns holds 52 columns and none is a newToBrand metric (verified against the API 2026-08-26). This is a Sponsored Products campaign, so there is nothing to report and nothing our ingest could ask for.'
const NTB_UNITS_WHY_SP = NTB_WHY_SP
const VIEW_WHY_SP = 'Viewable impressions are not offered on ANY v3 campaign report — not Sponsored Products, and not Sponsored Display or Brands either, which publish viewabilityRate (a rate) instead of a count. Verified against Amazon\'s allowed-column lists 2026-08-26.'
/** SD/SB: the metric applies AND we now request it, so an absence is Amazon's silence, not ours. */
const NTB_WHY_SDSB = 'New-to-brand IS reported for this ad product and we now request it (added 2026-08-26 — Sponsored Brands publishes 14 newToBrand columns, Sponsored Display 11). Amazon has reported no value for this campaign in the selected window; every Sponsored Display and Brands campaign in this account is currently paused.'
const VIEW_WHY_SDSB = 'Viewable impressions are not offered as a COUNT on any v3 campaign report. Sponsored Display publishes viewabilityRate instead, which is a different measurement and is not what this column states.'
const KINDLE_WHY = 'Kindle Edition Normalized Pages. Amazon does offer these on the Sponsored Products report and we now request them (added 2026-08-26 — previously this cell claimed the account sells no books, which was an assumption standing in for a gap in our ingest). No value has been reported for this campaign in the selected window.'

function notApplicableFor(key: string, c: Camp): ReactNode | null {
  if (key === 'kindleReads' || key === 'kindleRoyalties') return na('n/a', KINDLE_WHY)
  if (!SP_ONLY_METRICS.has(key)) return null
  // Absent adProduct is treated as SP: it is what 200 of 219 rows are, and the SD/SB wording
  // asserts more than an unknown ad product supports.
  const isSP = (c.adProduct ?? 'SPONSORED_PRODUCTS') === 'SPONSORED_PRODUCTS'
  if (key === 'viewImpr') return isSP ? na('n/a — SP', VIEW_WHY_SP) : na('not reported', VIEW_WHY_SDSB)
  if (!isSP) return na('not reported', NTB_WHY_SDSB)
  const unitsCol = key === 'ntbUnits' || key === 'ntbUnitsPct'
  return na('n/a — SP', unitsCol ? NTB_UNITS_WHY_SP : NTB_WHY_SP)
}
// ADM-P6 — `actBidHours` and `oobHours` used to live here, saying "not measured" because the
// out-of-budget term had no source. It has one now (Amazon's budget-usage reading, sampled every
// five minutes), so both are real cells below and neither is an N/A any more.
/** AM-26 — what the footer's "Performance data" line means (it had a "Learn More" that linked nowhere). */
const PERFORMANCE_DATA_TIP = 'Amazon sends each day\u2019s ad performance report the next morning; the date shown is the newest report Nexus has received. When the range includes today, today\u2019s figures come from Amazon\u2019s hourly stream and are not final. Amazon can still change attributed sales and orders for up to 60 days after a day, so recent days may move a little.'
/**
 * Spend with no attributed sales — a real outcome, and not a number ACoS can express. Muted but
 * NOT italic, following the rule this stylesheet already states for "no owner": italic marks an
 * absence of data, and this is a reading.
 */
const NO_SALES = <span className="h10-rc-word" title="This campaign spent money and Amazon attributed no sales to it in this window. ACoS has no value here (it would divide by zero sales); the ROAS column reads 0.00, which is the same fact stated as a return.">no sales</span>
/**
 * A share, as a percentage — with the floor that keeps a tiny non-zero from rounding into a
 * confident 0.00%. The SOV page shipped `2 impressions of 93,869` as `0.00%`, the identical
 * string a real zero produces; `toFixed` destroyed a null≠0 contract the service had preserved.
 */
const sharePct = (frac: number) => {
  const p = frac * 100
  if (p > 0 && p < 0.01) return '<0.01%'
  return `${p.toFixed(2)}%`
}
/**
 * AX2.1 — PATCH and report what ACTUALLY happened.
 *
 * `{ok:true}` from the mutation service means the change was written locally
 * and an OutboundSyncQueue row was created — i.e. ENQUEUED, not "Amazon
 * accepted". In sandbox no HTTP is sent at all. Reporting that as "saved" is
 * how a write could silently never land. `outboundQueueId` distinguishes the
 * two, and `entity_orphaned` (AX2.0) is a refusal we must not paint as success.
 */
type WriteOutcome = 'applied' | 'queued' | 'refused' | 'error'
/**
 * Editing correctness (group 3) — when this screen last changed something: while that is younger than the API's read
 * cache, every read of the list reads past it (campaignsRead.ts readsFresh), so no re-read shows a value from before it.
 */
let lastWriteAt: number | null = null
// CM-26 — the one reader (_shared/adsWrite.ts): `error` is the server's own reason, in words.
async function patchWrite(url: string, body: Record<string, unknown>): Promise<{ outcome: WriteOutcome; error?: string }> {
  try {
    lastWriteAt = Date.now()
    let r = await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    let answer = await r.json().catch(() => ({}))
    // 3A — past his own limits: "Send anyway" (SendAnywayHost), then the same edit again with his confirmation.
    const waits = readNeedsConfirmation(r.status, answer)
    if (waits) {
      if (!(await askSendAnyway(waits))) return { outcome: 'refused', error: notSentPastLimits(waits) }
      r = await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(confirmed(body)) })
      answer = await r.json().catch(() => ({}))
    }
    const w = readWrite(r.status, answer)
    return w.ok ? { outcome: w.outcome } : { outcome: w.outcome, error: w.reason ?? undefined }
  } catch (e) { return { outcome: 'error', error: (e as Error).message } }
}
/** A refusal is NOT a success. */
const wrote = (r: { outcome: WriteOutcome }) => r.outcome === 'applied' || r.outcome === 'queued'
/** CM-26 — a failure toast names what was not changed and the server's reason (it used to guess "write-gate / non-live"). */
const notChanged = (name: string, r: { error?: string }) => `Not changed · ${name} — ${reasonText(r.error)}`
const AMZ_PLACEMENT: Record<string, string> = { TOS: 'PLACEMENT_TOP', PP: 'PLACEMENT_PRODUCT_PAGE', ROS: 'PLACEMENT_REST_OF_SEARCH' }

const STRAT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'LEGACY_FOR_SALES', label: 'Down only' },
  { value: 'AUTO_FOR_SALES', label: 'Up and Down' },
  { value: 'MANUAL', label: 'Fixed' },
]

// ── column catalog (H10 "Table Customization") — the exact 44-item model ─────
// One checklist item per entry, in H10's grid order. Campaign is frozen + locked
// (rendered outside this list). The "Bid Algorithm" item expands in the grid to
// the 4-column Adtomic cluster (Bid Rule · Target ACoS · Min/Max Bid · Bid
// Automation); every other item is a single column.
interface ColDef { key: string; label: string }

// AX2.1 — GET /advertising/delivery-state
interface DeliveryCampaign {
  state: 'live' | 'pending' | 'failed' | 'sandbox' | 'gated' | 'market_blocked' | 'unknown'
  pending: number
  orphanedAdGroups: number
  liveWritesToday: number
  lastSyncStatus: string | null
  lastSyncError: string | null
  /** AX2.2 — when the 20-min settings sync last SAW this campaign on Amazon. */
  verifiedAt: string | null
  stale: boolean
}
// ACR.1.6 — GET /advertising/control-room/guardrail-grid (the Control Room's own rows).
interface AuthorityRow {
  id: string
  managed: boolean
  minBidCents: number | null
  maxBidCents: number | null
  pins: { placement: boolean; bids: boolean; budget: boolean }
  pinNote: string | null
  pinnedBy: string | null
  suppressedBy: string | null
  suppressedAt: string | null
  boundRules: Array<{ id: string; name: string; level: string; enabled: boolean }>
}
interface AuthorityState {
  byId: Record<string, AuthorityRow>
  /** Rules that govern EVERY campaign because nothing narrows them. Not a per-row count. */
  accountWideRules: number
  /** AM-12 — the same rules by name (null on an older API); `ruleReach` counts them per row's market. */
  accountWideList: AccountWideRule[] | null
}

interface DeliveryState {
  adsMode: string
  sandbox: boolean
  connections: Array<{ marketplace: string; mode: string; writable: boolean; everWritten: boolean }>
  campaigns: Record<string, DeliveryCampaign>
}
/**
 * ACR.1.6b — `bad` was doing two incompatible jobs, and doing neither.
 *
 * Measured on prod (2026-08-24): `.h10-pill.bad` was undefined in ads.css. Every pill using it
 * rendered with a transparent background and default body-colour text — 18 "Gated" pills on
 * the first page alone, beside "Live" as a proper blue chip. The single state an operator
 * most needs to notice was the one that did not look like a state at all.
 *
 * Defining `bad` red would have been the obvious fix and the wrong one, because the class
 * covered three states that are not the same kind of fact:
 *   · failed         — a write to Amazon FAILED. That is a defect and should be red.
 *   · gated          — default-deny. 134 of 216 campaigns, and the SAFE state by design.
 *   · market_blocked — no writable connection for that marketplace. Structural, not broken.
 *
 * Painting 134 deliberately-unmanaged campaigns red would manufacture an emergency out of
 * the containment boundary working exactly as intended — the same category error as
 * rendering "unknown" as €0. So the two neutral states get their own muted class, and `bad`
 * now means what its name says.
 */
const DELIVERY_PILL: Record<DeliveryCampaign['state'], { label: string; cls: string; hint: string }> = {
  live:           { label: 'Live',     cls: 'ok',    hint: 'Last write reached Amazon.' },
  pending:        { label: 'Pending',  cls: 'warn',  hint: 'Write is queued but has not reached Amazon yet.' },
  failed:         { label: 'Failed',   cls: 'bad',   hint: 'The last write to Amazon failed.' },
  sandbox:        { label: 'Sandbox',  cls: 'warn',  hint: 'SANDBOX mode — changes are local only and are never sent to Amazon.' },
  gated:          { label: 'Gated',    cls: 'muted', hint: 'Live bid writes are disabled for this campaign, so changes stay local. This is the default-deny state, not a fault.' },
  market_blocked: { label: 'No write', cls: 'muted', hint: 'This marketplace has no writable production connection — changes stay local.' },
  unknown:        { label: '—',        cls: '',      hint: 'No write has been attempted yet.' },
}
const ALL_COLS: ColDef[] = [
  // 🔴 ADM-H P4 — this column was labelled "Amazon Delivery" and showed OUR write pipeline's
  // state. Amazon's own serving status was arriving on the same payload (`deliveryStatus` +
  // `deliveryReasons`, added by H.2 for exactly this purpose) and was rendered nowhere. On 14 of
  // 100 rows the two disagreed — a green "Live" over a campaign Amazon called NOT_DELIVERING,
  // 8 of them out of budget. Two facts, one name, so each now has its own column:
  //   · Write Delivery  — did OUR last change reach Amazon (delivery-state / OutboundSyncQueue)
  //   · Amazon Delivery — is Amazon serving the campaign, and if not, why (Campaign.deliveryStatus)
  // The `delivery` key is unchanged so stored column preferences keep working.
  { key: 'delivery', label: 'Write Delivery' },
  { key: 'amazonDelivery', label: 'Amazon Delivery' },
  // ACR.1.6 — what automation is allowed to do to this campaign, beside what actually
  // reached Amazon. The two belong together: "Amazon Delivery" answers whether our last
  // write landed, this answers whether the next one is even permitted to be attempted.
  //
  // 🔴 Named "Automation" until 2026-08-22, three columns away from "Bid Automation" — and it
  // was the WRONG one of the pair that read like a switch. This column is the write gate
  // (`liveBidWritesEnabled`, 67 references across apps/api, honoured by the bid optimizer and
  // autopilot); `bidAutomation` beside it has ZERO engine readers and is false on 220 of 220.
  // The operator could not tell which mattered, and the previous fix was a tooltip explaining
  // the field "because the label cannot" — which is a label problem answered everywhere except
  // the label. "Access" says it is a permission, not an activity, and reads with the values:
  // Automation Access → Managed / Off-limits. The `key` stays `automation` so stored column
  // preferences and the SETTINGS_KEYS set keep working.
  { key: 'automation', label: 'Automation Access' },
  { key: 'bidAlgorithm', label: 'Bid Algorithm' },
  { key: 'status', label: 'Status' },
  { key: 'minMaxBudget', label: 'Min/Max Budget' },
  { key: 'rules', label: 'Rules' },
  { key: 'biddingStrategy', label: 'Bidding Strategy' },
  { key: 'bidMultiplier', label: 'Bid Multiplier' },
  { key: 'startDate', label: 'Start Date' },
  { key: 'endDate', label: 'End Date' },
  { key: 'dailyBudget', label: 'Daily Budget' },
  { key: 'curBudgetUtil', label: 'Current Budget Utilization' },
  { key: 'avgBudgetUtil', label: 'Average Budget Utilization' },
  { key: 'spend', label: 'Spend' },
  { key: 'sales', label: 'Sales' },
  { key: 'acos', label: 'ACoS' },
  { key: 'roas', label: 'ROAS' },
  { key: 'impressions', label: 'Impressions' },
  { key: 'clicks', label: 'Clicks' },
  { key: 'cpc', label: 'CPC' },
  { key: 'cvr', label: 'CVR' },
  { key: 'ctr', label: 'CTR' },
  { key: 'ppcOrders', label: 'PPC Orders' },
  { key: 'kindleReads', label: 'Kindle Reads' },
  { key: 'kindleRoyalties', label: 'Kindle Royalties' },
  { key: 'saleUnits', label: 'Sale Units' },
  { key: 'cpa', label: 'CPA' },
  { key: 'viewImpr', label: 'View Impr.' },
  { key: 'aov', label: 'AOV' },
  { key: 'asp', label: 'ASP' },
  { key: 'otherSales', label: 'Other Sales' },
  { key: 'otherSalesPct', label: 'Other Sales %' },
  { key: 'ntbOrders', label: 'NTB-Orders' },
  { key: 'ntbOrdersPct', label: 'NTB-Orders%' },
  { key: 'ntbOrderRate', label: 'NTB-OrderRate' },
  { key: 'ntbSales', label: 'NTB-Sales' },
  { key: 'ntbSalesPct', label: 'NTB-Sales%' },
  { key: 'ntbUnits', label: 'NTB-Units' },
  { key: 'ntbUnitsPct', label: 'NTB-Units%' },
  { key: 'sameSkuSales', label: 'SameSKU Sales' },
  { key: 'sameSkuSaleUnits', label: 'SameSKU Sale Units' },
  { key: 'sameSkuOrders', label: 'SameSKU Orders' },
  { key: 'actBidHours', label: 'ActBid Hours' },
  { key: 'oobHours', label: 'OOB Hours' },
  { key: 'topOfSearchIS', label: 'Top of search IS (wtd avg)' },
]
const COL_BY_KEY: Record<string, ColDef> = Object.fromEntries(ALL_COLS.map((c) => [c.key, c]))
const ALL_KEYS = ALL_COLS.map((c) => c.key)
// H10 ships with every column visible (Select All on).
const DEFAULT_VISIBLE = ALL_KEYS
const columnGroup = (key: string) => {
  if (['delivery', 'amazonDelivery', 'status', 'startDate', 'endDate'].includes(key)) return 'Campaign'
  if (['minMaxBudget', 'dailyBudget', 'curBudgetUtil', 'avgBudgetUtil', 'oobHours'].includes(key)) return 'Budget'
  if (['automation', 'bidAlgorithm', 'rules', 'biddingStrategy', 'bidMultiplier', 'actBidHours'].includes(key)) return 'Automation'
  return 'Performance'
}
// Bumped whenever a column is ADDED: the visible set is persisted per operator, so a new
// key would otherwise be invisible to everyone who has ever opened Customize Columns.
// Bumped whenever a column is ADDED: the visible set is persisted per operator, so a new key
// would otherwise stay invisible to everyone who has ever opened Customize Columns.
// The Customize dialog is the DS `PreferencesModal` — the same one all 59 other ads pages open.
// `__first` is the Campaign identity column: it is rendered outside the column list and cannot be
// hidden or moved, so it says `locked` on screen rather than silently refusing.
const CUSTOMIZE_COLUMNS: PreferencesColumnSpec[] = [
  { key: '__first', label: 'Campaign', locked: true },
  ...ALL_COLS.map((c) => ({ key: c.key, label: c.label, group: columnGroup(c.key) })),
]
const CUSTOMIZE_DEFAULT = ['__first', ...DEFAULT_VISIBLE]
const COLS_KEY = 'h10-am-columns-v5' // v3: AX2.1 Amazon Delivery · v4: ACR.1.6 Automation · v5: ADM-H P4 Amazon Delivery split from Write Delivery
// AGC (2026-09-06) — a header RESIZE. The grid reports it through `onPrefsChange` as `widths`
// (`{ [colKey]: px }`); this page keeps column preferences in `{order, visible}` under COLS_KEY and
// that shape has no room for a width, so the map lives under its own additive key. Measured before
// this key existed: a resized column read 272 → 152 after a reload (the width lived in state only).
const WIDTHS_KEY = 'h10-am-col-widths-v1'
const readColWidths = (): Record<string, number> => {
  try {
    const raw = localStorage.getItem(WIDTHS_KEY)
    if (!raw) return {}
    const o = JSON.parse(raw) as unknown
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {}
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v
    return out
  } catch { return {} }
}

// Physical grid columns. Most checklist items are one column; "Bid Algorithm"
// expands to the Adtomic cluster. `metric` → numeric/sortable cell (renderCol);
// otherwise a settings cell (settingsCell, left-aligned).
interface PhysCol { key: string; label: string; metric: boolean }
const CLUSTER: PhysCol[] = [
  { key: 'bidRule', label: 'Bid Rule', metric: false },
  { key: 'targetAcos', label: 'Target ACoS', metric: false },
  { key: 'minMaxBid', label: 'Min/Max Bid', metric: false },
  { key: 'bidAutomation', label: 'Bid Automation', metric: false },
]
// 🔴 ADM-A1 — this Set is what routes a column to `settingsCell`; everything else renders through
// `renderCol`, whose `default:` is `notApplicableFor(key, c) ?? '—'`. So a key with a case in
// settingsCell but NOT listed here is unreachable: the cell is dead code and the operator sees a
// dash. Measured on prod 2026-08-26 — `actBidHours` and `oobHours` rendered '—' on 100 of 100 rows
// while the payload carried actBidHours/oobHours/hoursObserved for 201 of 220 campaigns and
// `UsageHoursCell` sat deployed in the bundle, never called. ADM-P6 added the cases at the
// settingsCell switch and never added the keys here.
//
// Their siblings `curBudgetUtil` and `avgBudgetUtil` are the precedent: listed here AND carrying a
// `metricVal` case, so they render as settings cells and still sort numerically. These two are the
// same shape and now match it.
//
// If you add a `case` to settingsCell, add the key here in the same edit — `ADM-A1` in
// CampaignsGrid.vitest.test.ts fails the build if the two ever disagree again.
const SETTINGS_KEYS = new Set(['delivery', 'amazonDelivery', 'automation', 'status', 'minMaxBudget', 'rules', 'biddingStrategy', 'bidMultiplier', 'startDate', 'endDate', 'dailyBudget', 'curBudgetUtil', 'avgBudgetUtil', 'actBidHours', 'oobHours'])
function physCols(itemKey: string): PhysCol[] {
  if (itemKey === 'bidAlgorithm') return CLUSTER
  const it = COL_BY_KEY[itemKey]
  if (!it) return []
  return [{ key: itemKey, label: it.label, metric: !SETTINGS_KEYS.has(itemKey) }]
}
// physical column → its Customize checklist item. The Adtomic cluster's 4 columns
// all map to one item ("bidAlgorithm"), so a header reorder reported by the grid
// (`onPrefsChange`) moves whole items, exactly as the old pointer drag did.
const CLUSTER_KEY_SET = new Set(CLUSTER.map((c) => c.key))
const physToItem = (k: string): string => (CLUSTER_KEY_SET.has(k) ? 'bidAlgorithm' : k)
// AGC — stable row accessors for the shared grid (its memos key on their identity).
const campaignId = (c: Camp) => c.id
const campaignName = (c: Camp) => c.name
// The identity cell, unchanged: it needs nothing from the page's state, so it lives here and the
// grid receives the same function on every render.
function renderCampaignFirst(c: Camp): ReactNode {
  return (
    <CampaignNameCell
      id={c.id} name={c.name} marketplace={c.marketplace} status={c.status}
      dailyBudgetCents={c.dailyBudget != null && c.dailyBudget !== '' ? Math.round(num(c.dailyBudget) * 100) : null}
      type={c.type} adProduct={c.adProduct}
      extra={c.externalCampaignId ? (
        <Link className="h10-open" href={`/fleet/assignments?new=1&targetKind=CAMPAIGN&targetId=${encodeURIComponent(c.externalCampaignId)}&targetLabel=${encodeURIComponent(c.name)}`} prefetch={false} title={`Point a worker at ${c.name} — opens Assignments with this campaign already chosen`} onClick={(e) => e.stopPropagation()}><Bot size={11} /> Assign</Link>
      ) : null}
    />
  )
}

// Numeric/metric cell. Settings columns are rendered by settingsCell instead.
// Columns without a Nexus data source render "—" (H10-parity placeholders, P4).
function renderCol(c: Camp, key: string): ReactNode {
  const spend = num(c.spend), sales = num(c.sales), clicks = num(c.clicks), impr = num(c.impressions), orders = num(c.ppcOrders)
  const hasOrders = c.ppcOrders != null
  switch (key) {
    case 'spend': return eur(spend)
    case 'sales': return eur(sales)
    /**
     * 🔴 ADM-H P7 — this ran through `pct()`, whose `n <= 1 ? n * 100 : n` guess renders a
     * fraction of 1.5 (an ACoS of 150%) as **"1.50%"** — off by two orders of magnitude, and
     * confidently. Latent, not observed: 0 of 220 campaigns exceeded 100% ACoS when measured
     * 2026-08-22, which is exactly why it had survived. `/advertising/campaigns` documents this
     * field as a FRACTION (`spendCents / salesCents`), so the guess is not needed and the
     * ambiguity it introduced is worse than the case it handled. Same family as the
     * `?? 'LEGACY_FOR_SALES'` strategy fallback C4 removed: fixed because it is wrong.
     *
     * ACoS and ROAS also disagreed about the SAME campaigns: with spend and no sales, ACoS said
     * "—" and ROAS said "0.00", inches apart on one row. ROAS of 0.00 is a true reading there —
     * you got nothing back — so ACoS now says what it means too: undefined, because dividing by
     * zero sales is not a percentage. One vocabulary, one branch.
     */
    case 'acos': {
      const frac = c.acos != null ? Number(c.acos) : (sales > 0 ? spend / sales : NaN)
      if (!Number.isFinite(frac)) return spend > 0 ? NO_SALES : '—'
      return pct(frac) // AM-30 — the console's one ACoS rendering (2 decimals), shared with every ads screen
    }
    case 'roas': {
      const r = c.roas != null ? Number(c.roas) : (spend ? sales / spend : NaN)
      if (!Number.isFinite(r)) return spend > 0 ? NO_SALES : '—'
      return roasText(r) // AM-30 — the console's one ROAS rendering
    }
    case 'impressions': return int(impr)
    case 'clicks': return int(clicks)
    case 'cpc': return clicks ? eur(spend / clicks) : '—'
    case 'ctr': return impr ? `${((clicks / impr) * 100).toFixed(2)}%` : '—'
    /**
     * ADM-H P7 — `orders` was `c.ppcOrders ?? c.orders`, and `num()` turns an absent value into
     * 0. The route only returns `ppcOrders` when the request carries date params; the Ad Manager
     * always sends them, so these four columns are honest TODAY — by a caller's habit, not by
     * anything in the code. Without a range this printed a confident "0" orders and "0.00%" CVR
     * on all 220 rows. `hasOrders` makes the guarantee structural instead of circumstantial.
     */
    case 'cvr': return !hasOrders ? UNKNOWN : clicks ? `${((orders / clicks) * 100).toFixed(2)}%` : '—'
    case 'ppcOrders': return !hasOrders ? UNKNOWN : int(orders)
    case 'cpa': return !hasOrders ? UNKNOWN : orders ? eur(spend / orders) : '—'
    case 'aov': return !hasOrders ? UNKNOWN : orders ? eur(sales / orders) : '—'
    /**
     * ADM-H P3 — eight columns that fell through the default `'—'` below while their numbers sat
     * in the same table this route already aggregates. Measured on prod 2026-08-22 over the page's
     * own 7-day window: top-of-search IS reported on 65 of 83 campaigns, Sale Units and the halo
     * pair non-zero on 11, the SameSKU trio on 2.
     *
     * `null` is the source saying nothing and renders `unknown`; a real 0 renders `0`. Keeping
     * those apart is the entire job — an unreported same-SKU figure printed as €0.00 would read
     * as "none of this campaign's sales were the advertised ASIN", which is a finding, not a gap.
     */
    // ADM-A3 — these nine were unconditional N/A tokens: the map they fell through to was keyed by
    // COLUMN, so no row could ever show a value even once Amazon started sending one. Now the
    // reading wins when there is one, and `notApplicableFor` explains the absence when there isn't.
    case 'ntbOrders': return c.ntbOrders == null ? (notApplicableFor(key, c) ?? UNKNOWN) : int(c.ntbOrders)
    case 'ntbUnits': return c.ntbUnits == null ? (notApplicableFor(key, c) ?? UNKNOWN) : int(c.ntbUnits)
    case 'ntbSales': return c.ntbSales == null ? (notApplicableFor(key, c) ?? UNKNOWN) : eur(c.ntbSales)
    case 'ntbOrdersPct': return c.ntbOrdersPct == null ? (notApplicableFor(key, c) ?? UNKNOWN) : sharePct(c.ntbOrdersPct)
    case 'ntbSalesPct': return c.ntbSalesPct == null ? (notApplicableFor(key, c) ?? UNKNOWN) : sharePct(c.ntbSalesPct)
    case 'ntbUnitsPct': return c.ntbUnitsPct == null ? (notApplicableFor(key, c) ?? UNKNOWN) : sharePct(c.ntbUnitsPct)
    case 'ntbOrderRate': return c.ntbOrderRate == null ? (notApplicableFor(key, c) ?? UNKNOWN) : sharePct(c.ntbOrderRate)
    case 'kindleReads': return c.kindleReads == null ? (notApplicableFor(key, c) ?? UNKNOWN) : int(c.kindleReads)
    case 'kindleRoyalties': return c.kindleRoyalties == null ? (notApplicableFor(key, c) ?? UNKNOWN) : eur(c.kindleRoyalties)
    case 'saleUnits': return c.saleUnits == null ? UNKNOWN : int(c.saleUnits)
    case 'asp': return c.asp == null ? UNKNOWN : eur(c.asp)
    case 'otherSales': return c.otherSales == null ? UNKNOWN : eur(c.otherSales)
    case 'otherSalesPct': return c.otherSalesPct == null ? UNKNOWN : sharePct(c.otherSalesPct)
    case 'sameSkuSales': return c.sameSkuSales == null ? UNKNOWN : eur(c.sameSkuSales)
    case 'sameSkuSaleUnits': return c.sameSkuSaleUnits == null ? UNKNOWN : int(c.sameSkuSaleUnits)
    case 'sameSkuOrders': return c.sameSkuOrders == null ? UNKNOWN : int(c.sameSkuOrders)
    case 'topOfSearchIS': {
      if (c.topOfSearchIS == null) return UNKNOWN
      const d = c.topOfSearchISDays ?? 0
      return (
        <span title={`Nexus impression-weighted average of Amazon's daily campaign top-of-search impression shares, over ${d} day${d === 1 ? '' : 's'} with a reading in this window. Days Amazon did not report are skipped rather than counted as zero.`}>
          {sharePct(c.topOfSearchIS)}
        </span>
      )
    }
    /**
     * 🔴 ADM-H P5 — twelve columns used to fall through to a bare `'—'`, and that one glyph was
     * covering FOUR different truths: "no value", "Amazon does not report this for the ad
     * products this account runs", "we never ingested the field", and "nobody can measure this
     * yet". An operator reading a dash cannot tell a gap from an impossibility, and the
     * difference decides whether it is worth chasing.
     *
     * Measured on prod 2026-08-22, and this is why each says what it says:
     *  · NTB ×7 and View Impr. — the fields ARE ingested and are 0 on every one of 1,949
     *    campaign rows, because all 1,949 are SPONSORED_PRODUCTS and these are SB/SD metrics.
     *    (NTB-Units and NTB-Units% go further: no field for them was ever ingested at all.)
     *  · Kindle ×2 — KDP metrics; this account has no book catalogue.
     *  · ActBid/OOB Hours — genuinely unmeasured. Hourly rows exist for 66 campaigns, but a
     *    missing hour means "no impressions", "out of budget" or "report gap" indistinguishably,
     *    so deriving hours from row absence would invent precision Amazon never sent. The real
     *    source is the AMS budget-usage feed, which `ingestBudgetUsage()` counts, logs and does
     *    not store.
     *
     * ⛔ None of them is removed. Placeholder surfaces are a roadmap here, and which columns an
     * account keeps is the operator's call — this only stops them pretending.
     */
    default: return notApplicableFor(key, c) ?? '—'
  }
}

// Filter bar range fields (label · unit) — matches the H10 Ad Manager filter row.
const RANGE_FIELDS: Array<{ key: string; label: string; unit: '%' | '€' | '' }> = [
  { key: 'acos', label: 'ACoS', unit: '%' }, { key: 'roas', label: 'ROAS', unit: '' },
  { key: 'spend', label: 'Spend', unit: '€' }, { key: 'sales', label: 'Sales', unit: '€' },
  { key: 'clicks', label: 'Clicks', unit: '' }, { key: 'ppcOrders', label: 'PPC Orders', unit: '' },
  { key: 'cpc', label: 'CPC', unit: '€' }, { key: 'ctr', label: 'CTR', unit: '%' },
  { key: 'cvr', label: 'CVR', unit: '%' }, { key: 'impressions', label: 'Impressions', unit: '' },
  { key: 'dailyBudget', label: 'Daily Budget', unit: '' },
]
/**
 * The number a metric column sorts and filters by. NaN means "this row has no value" — the filter
 * never matches it and the sort sinks it in both directions (see `filtered` / `sorted`).
 */
function metricVal(c: Camp, key: string): number {
  const spend = num(c.spend), sales = num(c.sales), clicks = num(c.clicks), impr = num(c.impressions), orders = num(c.ppcOrders)
  switch (key) {
    /**
     * 🔴 AM-11 — the display above stopped guessing in ADM-H P7; the filter and sort had kept the
     * guess (`a <= 1 ? a * 100 : a`, so 150 % filtered as 1.5 %) and mapped "spend, no sales" to 0 %,
     * the best value: "ACoS max 30 %" kept every campaign that spent and sold nothing. `c.acos` is a
     * FRACTION (`/advertising/campaigns`); the one shared rule lives in `acosRank`.
     */
    case 'acos': return acosRank(c.acos, spend, sales) ?? Number.NaN
    case 'roas': return c.roas != null ? Number(c.roas) : (spend ? sales / spend : 0)
    case 'spend': return spend; case 'sales': return sales; case 'clicks': return clicks; case 'ppcOrders': return orders
    case 'cpc': return clicks ? spend / clicks : 0; case 'ctr': return impr ? (clicks / impr) * 100 : 0
    case 'cvr': return clicks ? (orders / clicks) * 100 : 0; case 'impressions': return impr; case 'dailyBudget': return num(c.dailyBudget)
    // ADM-H P3 — without these, clicking any of the newly-wired headers sorted every row as 0,
    // i.e. it did nothing while looking like it had. -1 for an unreported value so a real zero
    // still outranks "Amazon never said", in both directions.
    case 'ntbOrders': return c.ntbOrders ?? -1
    case 'ntbUnits': return c.ntbUnits ?? -1
    case 'ntbSales': return c.ntbSales ?? -1
    case 'ntbOrdersPct': return c.ntbOrdersPct != null ? c.ntbOrdersPct * 100 : -1
    case 'ntbSalesPct': return c.ntbSalesPct != null ? c.ntbSalesPct * 100 : -1
    case 'ntbUnitsPct': return c.ntbUnitsPct != null ? c.ntbUnitsPct * 100 : -1
    case 'ntbOrderRate': return c.ntbOrderRate != null ? c.ntbOrderRate * 100 : -1
    case 'kindleReads': return c.kindleReads ?? -1
    case 'kindleRoyalties': return c.kindleRoyalties ?? -1
    case 'saleUnits': return c.saleUnits ?? -1
    case 'asp': return c.asp ?? -1
    case 'otherSales': return c.otherSales ?? -1
    case 'otherSalesPct': return c.otherSalesPct != null ? c.otherSalesPct * 100 : -1
    case 'sameSkuSales': return c.sameSkuSales ?? -1
    case 'sameSkuSaleUnits': return c.sameSkuSaleUnits ?? -1
    case 'sameSkuOrders': return c.sameSkuOrders ?? -1
    case 'topOfSearchIS': return c.topOfSearchIS != null ? c.topOfSearchIS * 100 : -1
    case 'avgBudgetUtil': return c.avgBudgetUtil != null ? c.avgBudgetUtil * 100 : -1
    // ADM-P6 — -1 for every absence so an unreadable row sorts below a real 0%, which is a
    // reading. The three states that carry no number are not "the smallest number".
    case 'curBudgetUtil': return c.curBudgetUtil != null ? c.curBudgetUtil * 100 : -1
    case 'oobHours': return c.oobHours ?? -1
    case 'actBidHours': return c.actBidHours ?? -1
  }
  return 0
}
const blankIfNaN = (v: number): number | null => (Number.isNaN(v) ? null : v)
type Range = { min: string; max: string }

// ── filter metadata (Helium 10 Ad Manager match) ────────────────────────────
// ⓘ tooltip copy per metric, shown next to the range-field labels.
// Verbatim Helium 10 Ad Manager tooltip copy (captured from the live product).
const RANGE_TIPS: Record<string, string> = {
  acos: 'ACoS (Advertising Cost of Sales) is the percent of attributed sales spent on advertising within the specified timeframe. This is calculated by dividing total PPC spend by total PPC sales.',
  roas: 'ROAS (Return on Ad Spend) is the total sales generated for every unit of currency spent on advertising. This is calculated by dividing total PPC sales by total PPC spend.',
  spend: 'The total cost spent on clicks.',
  sales: 'The total value of all products sold to shoppers within the specified timeframe. Note this could include sales for products other than what is being advertised in the PPC campaign.',
  clicks: 'The number of times your ads were clicked.',
  ppcOrders: 'The number of Amazon orders shoppers submitted after clicking on your ads. Note this could include orders for products other than what is being advertised in the PPC campaign.',
  cpc: 'Cost-per-click (CPC) is the average amount you paid for each click on an ad.',
  ctr: 'Click-through rate (CTR) is the ratio of how often shoppers click on your PPC ad when displayed. This is calculated as clicks divided by impressions.',
  cvr: 'Conversion rate (CVR) is the percentage of shoppers who clicked on an ad and placed an order. This is calculated as orders divided by clicks.',
  impressions: 'The number of times ads were displayed.',
}
// Header hover tooltips per column (verbatim H10 copy). Metric columns reuse the
// RANGE_TIPS copy; settings / NTB / SameSKU tooltips captured from the live product.
const COL_TIPS: Record<string, string> = {
  ...RANGE_TIPS,
  bidRule: 'Custom Bid Rule - Create your own bid change logic using PPC metrics available in Analytics',
  targetAcos: 'Only if "Target ACoS" is selected for the Bid Algorithm. This selection dictates the ACoS goal. Click the Edit Campaigns button to edit the displayed ACoS',
  minMaxBid: 'An absolute floor and ceiling on any bid in this campaign, enforced on every write to Amazon. Note these are BASE bids: placement modifiers stack on top, so an effective CPC can still exceed the max. Deliberate suppression (retail guard, budget cap, Min-bid windows) is exempt from the floor.',
  // AM-13 — this promised "Active will automate the keyword bid suggestions … recorded in the Change Log". No bid
  // optimiser reads the switch (only the settings writer and the list echo it), so the header now says what it does.
  bidAutomation: 'An on/off switch recorded on the campaign, per row or in Bulk Actions. Not running yet: no bid optimiser reads it, so on its own it changes no bid and writes nothing to the Change Log. It is not the write gate either: that is the Automation Access column.',
  // ADM-H P4 — two columns, two questions, and each tip says which one it answers.
  delivery: 'Did OUR last change reach Amazon? Live = the write was accepted; Pending = queued; Gated = live writes are switched off for this campaign so the change stays local; Failed = Amazon rejected it. This says nothing about whether the campaign is currently serving — the Amazon Delivery column answers that.',
  amazonDelivery: 'Is Amazon serving this campaign right now, and if not, why \u2014 Amazon\u2019s own delivery status and reason codes, not ours. A campaign can read "Delivering" here while our last write is still queued, and can read "Not delivering \u00b7 out of budget" while every write we sent landed perfectly.',
  minMaxBudget: 'A floor and ceiling on this campaign\u2019s daily budget, enforced on every write: a cut below the floor or a raise above the ceiling is DENIED at the write gate and recorded, never clamped. Amazon has no such field \u2014 this is our own bound, and it binds every rule, the pacer and any manual edit. Amazon\u2019s own hard floor is \u20AC1, so a floor here must be at least that.',
  ntbOrdersPct: 'The percentage of total orders that are new-to-brand. Only relevant for SB and SD',
  ntbSalesPct: 'The percentage of total sales (in local currency) that are new-to-brand sales. Only relevant for SB and SD',
  ntbUnits: 'The total sale units (in local currency) of new-to-brand orders. Only relevant for SB and SD',
  sameSkuSales: 'Sales where the purchased ASIN/SKU was the same as the ASIN/SKU advertised.',
  sameSkuOrders: 'Orders where the purchased ASIN/SKU was the same as the ASIN/SKU advertised.',
  actBidHours: 'Average hours ads were actually bidding (Actual bidding hours = Available bidding hours − Out of budget hours).',
  oobHours: 'Average Out of Budget Time.',
  topOfSearchIS: 'Top-of-search impression share \u2014 the share of available top-of-search impressions this campaign\u2019s ads won. Amazon reports it per campaign and day; this column is the Nexus impression-weighted average of those daily shares inside the selected window (computed by Nexus, not a number Amazon reports for the window); days it did not report are skipped, never counted as zero. Hover a cell for the number of days behind that row.',
  // ADM-H P3 — the newly-wired columns explain their own arithmetic, because every one of them
  // is a derivation an operator would otherwise have to guess at.
  saleUnits: 'Units sold, attributed to this campaign inside the selected window (the report\u2019s 7-day attribution). Reads "unknown" when Amazon reported no unit figure \u2014 which is not the same as selling none.',
  asp: 'Average selling price \u2014 attributed sales divided by attributed UNITS. Not the same as AOV, which divides by orders: a single two-unit order separates them.',
  otherSales: 'Halo \u2014 attributed sales of products OTHER than the advertised ASIN, computed as total attributed sales minus same-SKU sales. Unknown whenever the same-SKU half is unknown, because total minus unknown is unknown.',
  otherSalesPct: 'Halo as a share of total attributed sales. High here means the campaign sells the catalogue rather than the ASIN it advertises.',
  sameSkuSaleUnits: 'Units where the purchased ASIN/SKU was the same as the ASIN/SKU advertised.',
}
const STATUS_OPTS: Array<{ value: string; label: string }> = [
  { value: 'ENABLED', label: 'Enabled' },
  { value: 'PAUSED', label: 'Paused' },
  { value: 'ARCHIVED', label: 'Archived' },
]
// H10 default — Status preselects Enabled + Paused (Archived hidden until opted in).
const DEFAULT_STATUSES = ['ENABLED', 'PAUSED']
const TYPE_OPTS: Array<{ value: string; label: string }> = [
  { value: 'SP_AUTO', label: 'Sponsored Products - Auto' },
  { value: 'SP_MANUAL', label: 'Sponsored Products - Manual' },
  { value: 'SPONSORED_BRANDS', label: 'Sponsored Brands' },
  { value: 'SPONSORED_DISPLAY', label: 'Sponsored Display' },
  { value: 'SPONSORED_TV', label: 'Sponsored TV' },
]
const typeKey = (c: Camp): string => {
  const v = (c.adProduct ?? c.type ?? '').toUpperCase()
  if (v.includes('BRAND') || v === 'SB') return 'SPONSORED_BRANDS'
  if (v.includes('DISPLAY') || v === 'SD') return 'SPONSORED_DISPLAY'
  if (v.includes('TV')) return 'SPONSORED_TV'
  // SP split into Auto/Manual, inferred from the campaign name (matches targetingLetter).
  return /(^|[^a-z])auto([^a-z]|$)/i.test(c.name) ? 'SP_AUTO' : 'SP_MANUAL'
}
// AM-24 — `bidAutomation` / `rule` are absent on presets saved before those two filters worked.
type FilterPreset = { name: string; statuses: string[]; types: string[]; portfolio: string; campaigns: string[]; ranges: Record<string, Range>; bidAutomation?: string; rule?: string }
const LIB_KEY = 'h10-am-preset-lib'

// Dismiss a popover on outside-click (shared by the multi-selects, the campaign
// combobox, and the Filter Library popover).
function useClickAway<T extends HTMLElement>(onAway: () => void) {
  const ref = useRef<T>(null)
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onAway() }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [onAway])
  return ref
}

// Checkbox dropdown — renders "All" / "N selected" like H10's Status + Campaign
// Type filters. `selected` always holds the concrete chosen values.
function MultiSelect({ options, selected, onChange, ariaLabel }: {
  options: Array<{ value: string; label: string }>
  selected: string[]
  onChange: (v: string[]) => void
  ariaLabel: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useClickAway<HTMLDivElement>(() => setOpen(false))
  const allOn = selected.length === options.length
  // H10 always shows the count (e.g. "5 selected" / "2 selected"), never "All".
  const text = selected.length === 0 ? 'None'
    : selected.length === 1 ? (options.find((o) => o.value === selected[0])?.label ?? '1 selected')
    : `${selected.length} selected`
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v])
  return (
    <div className={`h10-ms ${open ? 'open' : ''}`} ref={ref}>
      <button type="button" className="h10-ms-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel}>
        <span>{text}</span><ChevronDown size={14} />
      </button>
      {open && (
        <div className="h10-ms-pop" role="listbox">
          <label className="h10-ms-opt all"><input type="checkbox" ref={(el) => { if (el) el.indeterminate = selected.length > 0 && !allOn }} checked={allOn} onChange={() => onChange(allOn ? [] : options.map((o) => o.value))} /><span>Select all</span></label>
          {options.map((o) => (
            <label className={`h10-ms-opt ${selected.includes(o.value) ? 'sel' : ''}`} key={o.value}><input type="checkbox" checked={selected.includes(o.value)} onChange={() => toggle(o.value)} /><span>{o.label}</span></label>
          ))}
        </div>
      )}
    </div>
  )
}

// H10's "Select a Campaign" — searchable multi-select (search box + checkbox
// list). Drives the set of campaign names the grid filters to.
function CampaignMultiSelect({ names, selected, onChange }: { names: string[]; selected: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useClickAway<HTMLDivElement>(() => { setOpen(false); setQ('') })
  const ql = q.trim().toLowerCase()
  const matches = (ql ? names.filter((n) => n.toLowerCase().includes(ql)) : names).slice(0, 200)
  const text = selected.length === 0 ? 'Select a Campaign'
    : selected.length === 1 ? selected[0]
    : `${selected.length} selected`
  const toggle = (n: string) => onChange(selected.includes(n) ? selected.filter((x) => x !== n) : [...selected, n])
  return (
    <div className={`h10-ms h10-cms ${open ? 'open' : ''}`} ref={ref}>
      <button type="button" className={`h10-ms-btn ${selected.length ? '' : 'ph'}`} onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} aria-label="Campaign">
        <span>{text}</span><ChevronDown size={14} />
      </button>
      {open && (
        <div className="h10-ms-pop" role="listbox">
          <div className="h10-cms-search"><Search size={13} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search campaigns…" aria-label="Search campaigns" /></div>
          {matches.length === 0
            ? <div className="h10-cms-empty">No campaigns</div>
            : matches.map((n) => (
                <label className={`h10-ms-opt ${selected.includes(n) ? 'sel' : ''}`} key={n} title={n}><input type="checkbox" checked={selected.includes(n)} onChange={() => toggle(n)} /><span className="h10-cms-nm">{n}</span></label>
              ))}
        </div>
      )}
    </div>
  )
}

// Saved-filter library popover anchored to the "Filter Library" button.
function FilterLibrary({ library, onApply, onDelete, onClose }: {
  library: FilterPreset[]
  onApply: (p: FilterPreset) => void
  onDelete: (i: number) => void
  onClose: () => void
}) {
  const ref = useClickAway<HTMLDivElement>(onClose)
  return (
    <div className="h10-libpop" ref={ref} role="dialog" aria-label="Filter Library">
      {library.length === 0 ? (
        <div className="h10-libpop-empty">
          <div className="ill"><Library size={20} /></div>
          <div className="t">Save filter presets</div>
          <div className="d">Begin by choosing the filters you want, then save them as presets for quick searches.</div>
        </div>
      ) : (
        <>
          <div className="h10-libpop-h">Saved Filters</div>
          <div className="h10-libpop-list">
            {library.map((p, i) => (
              <div className="h10-libpop-row" key={i}>
                <Button variant="quiet" block className="cd-presetname" onClick={() => onApply(p)}>{p.name}</Button>
                <ToolbarButton size="sm" tooltip={false} tone="danger" icon={<Trash2 size={13} />} label={`Delete ${p.name}`} onClick={() => onDelete(i)} />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

// CustomizePanel was here — a flat 4-column popover with live toggles and no Apply step.
// Retired 2026-08-25: the operator opened Customize on this page and got a different dialog
// from every other grid in the console. It is the DS `PreferencesModal` now.

// ── Bulk Actions (CBN.2h.6) — H10's separate two-step modal. Step 1 is a checkbox
// table (Item · Action): tick a row to enable that change and set its value; the
// Apply button stays disabled until ≥1 row is ticked. Step 2 reviews the staged
// changes before the gated Submit. Mirrors the Helium 10 Ads "Bulk Actions" dialog.
const STATUS_ACTIONS: Array<{ value: 'ENABLED' | 'PAUSED' | 'ARCHIVED'; label: string }> = [
  { value: 'ENABLED', label: 'Enable' }, { value: 'PAUSED', label: 'Pause' }, { value: 'ARCHIVED', label: 'Archive' },
]
const STATUS_RESULT: Record<string, { label: string; cls: string }> = {
  ENABLED: { label: 'Enabled', cls: 'ok' }, PAUSED: { label: 'Paused', cls: 'warn' }, ARCHIVED: { label: 'Archived', cls: 'arch' },
}
const BUDGET_MODES: Array<{ value: 'set' | 'incPct' | 'decPct'; label: string }> = [
  { value: 'set', label: 'Set Budget to (€)' }, { value: 'incPct', label: 'Increase Budget by (%)' }, { value: 'decPct', label: 'Decrease Budget by (%)' },
]
const PLACEMENT_OPTS: Array<{ value: string; label: string }> = [
  { value: 'TOS', label: 'Top of Search' }, { value: 'PP', label: 'Product Pages' }, { value: 'ROS', label: 'Rest of Search' },
]
export type BulkChanges = {
  status?: { value: 'ENABLED' | 'PAUSED' | 'ARCHIVED'; label: string }
  budget?: { mode: 'set' | 'incPct' | 'decPct'; value: number; label: string }
  automation?: boolean
  /** Target ACoS as a fraction (0.3 = 30 %), as typed. A blank box sends nothing (CM-13). */
  acos?: number
  multiplier?: { placement: string; placementLabel: string; value: number }
  strategy?: { value: string; label: string }
}
function BulkActionsModal({ currentBudgets, onSubmit, onClose }: { currentBudgets: number[]; onSubmit: (c: BulkChanges) => void; onClose: () => void }) {
  const [step, setStep] = useState<1 | 2>(1)
  const [enStatus, setEnStatus] = useState(false); const [statusVal, setStatusVal] = useState<'ENABLED' | 'PAUSED' | 'ARCHIVED'>('ENABLED')
  const [enBudget, setEnBudget] = useState(false); const [budgetMode, setBudgetMode] = useState<'set' | 'incPct' | 'decPct'>('set'); const [budgetVal, setBudgetVal] = useState('')
  const [enAuto, setEnAuto] = useState(false); const [autoOn, setAutoOn] = useState(false)
  const [enAcos, setEnAcos] = useState(false); const [acosVal, setAcosVal] = useState('')
  const [enMult, setEnMult] = useState(false); const [placement, setPlacement] = useState('TOS'); const [multVal, setMultVal] = useState('')
  const [enStrat, setEnStrat] = useState(false); const [stratVal, setStratVal] = useState('LEGACY_FOR_SALES')

  const any = enStatus || enBudget || enAuto || enAcos || enMult || enStrat
  // PR 1c (CM-7, CM-13) — `budgetInput.ts` reads both boxes. A ticked row whose box is empty, not a
  // number or out of range keeps Apply off and says why: a blank "Set" used to review as €0.00 and
  // write €1.00, and a cleared Target ACoS wrote 0 %. Both boxes start empty (ACoS was pre-filled 30).
  const budgetRead = readBudgetChange(budgetMode, budgetVal)
  const budgetProblem = enBudget && !budgetRead.ok ? budgetRead.message : null
  const acosRead = readTargetAcosPercent(acosVal, { blank: 'refuse' })
  const acosProblem = enAcos && !acosRead.ok ? acosRead.message : null
  const allOn = enStatus && enBudget && enAuto && enAcos && enMult && enStrat
  const setAll = (v: boolean) => { setEnStatus(v); setEnBudget(v); setEnAuto(v); setEnAcos(v); setEnMult(v); setEnStrat(v) }
  const changes: BulkChanges = {}
  if (enStatus) changes.status = { value: statusVal, label: STATUS_ACTIONS.find((s) => s.value === statusVal)!.label }
  if (enBudget && budgetRead.ok) changes.budget = { mode: budgetMode, value: budgetRead.value, label: BUDGET_MODES.find((b) => b.value === budgetMode)!.label }
  if (enAuto) changes.automation = autoOn
  if (enAcos && acosRead.ok && acosRead.fraction != null) changes.acos = acosRead.fraction
  if (enMult) changes.multiplier = { placement, placementLabel: PLACEMENT_OPTS.find((p) => p.value === placement)!.label, value: Number(multVal) || 0 }
  if (enStrat) changes.strategy = { value: stratVal, label: STRAT_LABEL[stratVal] ?? stratVal }
  const budgetUnit = budgetMode === 'set' ? '€' : '%'
  const budgetSummary = changes.budget ? summariseBudgetChange(currentBudgets, changes.budget.mode, changes.budget.value) : null
  const budgetFloorNote = budgetSummary ? atMinimumNote(budgetSummary.atMinimum) : null

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="Bulk Actions"
      subtitle={step === 1 ? 'Select items and make changes' : 'Review the changes'}
      footer={step === 1 ? (
        <><span className="grow" /><Button variant="primary" disabled={!any || budgetProblem != null || acosProblem != null} onClick={() => setStep(2)}>Apply</Button></>
      ) : (
        <><Button variant="link" className="back" onClick={() => setStep(1)}>Back</Button><span className="grow" /><Button variant="primary" onClick={() => onSubmit(changes)}>Submit Changes</Button></>
      )}
    >
      {step === 1 ? (
          <div className="h10-bulk">
            <div className="h10-bulk-hd"><label className="ck"><Checkbox ref={(el) => { if (el) el.indeterminate = any && !allOn }} checked={allOn} onChange={() => setAll(!allOn)} aria-label="Select all items" /></label><span className="it">Item</span><span className="ac">Action</span></div>

            <div className="h10-bulk-row">
              <label className="ck"><Checkbox checked={enStatus} onChange={() => setEnStatus((v) => !v)} aria-label="Change Campaign Status" /></label>
              <span className="it">Campaign Status</span>
              <div className="ac"><Listbox width={150} options={STATUS_ACTIONS} value={statusVal} onChange={(v) => setStatusVal(v as typeof statusVal)} ariaLabel="Campaign status action" /></div>
            </div>

            <div className="h10-bulk-row">
              <label className="ck"><Checkbox checked={enBudget} onChange={() => setEnBudget((v) => !v)} aria-label="Change Campaign Budget" /></label>
              <span className="it">Campaign Budget</span>
              <div className="ac">
                <Listbox width={190} options={BUDGET_MODES} value={budgetMode} onChange={(v) => setBudgetMode(v as typeof budgetMode)} ariaLabel="Budget mode" />
                <span className="h10-bulk-inp"><span className="pf">{budgetUnit}</span><input type="number" min="0" step="any" value={budgetVal} onChange={(e) => setBudgetVal(e.target.value)} aria-label="Budget value" aria-invalid={budgetProblem != null && budgetVal.trim() !== ''} /></span>
              </div>
              {budgetProblem && (budgetVal.trim() === '' ? <p className="n">{budgetProblem}</p> : <p className="e" role="alert">{budgetProblem}</p>)}
            </div>

            <div className="h10-bulk-row">
              <label className="ck"><Checkbox checked={enAuto} onChange={() => setEnAuto((v) => !v)} aria-label="Change Bid Automation" /></label>
              <span className="it">Bid Automation</span>
              <div className="ac"><Toggle checked={autoOn} onChange={setAutoOn} aria-label="Bid Automation" /></div>
              {/* AM-13 — the switch is kept (a placeholder), and says it is not running yet. */}
              <p className="n">Recorded on each campaign. Not running yet: no bid optimiser reads this switch, so it changes no bid by itself.</p>
            </div>

            <div className="h10-bulk-row">
              <label className="ck"><Checkbox checked={enAcos} onChange={() => setEnAcos((v) => !v)} aria-label="Change Target ACoS" /></label>
              <span className="it">Target ACoS</span>
              <div className="ac"><span className="h10-bulk-inp"><span className="pf">%</span><input type="number" min="0" step="any" value={acosVal} onChange={(e) => setAcosVal(e.target.value)} aria-label="Target ACoS value" aria-invalid={acosProblem != null && acosVal.trim() !== ''} /></span></div>
              {acosProblem && (acosVal.trim() === '' ? <p className="n">{acosProblem}</p> : <p className="e" role="alert">{acosProblem}</p>)}
            </div>

            <div className="h10-bulk-row">
              <label className="ck"><Checkbox checked={enMult} onChange={() => setEnMult((v) => !v)} aria-label="Change Bid Multiplier" /></label>
              <span className="it">Bid Multiplier</span>
              <div className="ac">
                <Listbox width={158} options={PLACEMENT_OPTS} value={placement} onChange={setPlacement} ariaLabel="Bid multiplier placement" />
                <span className="set">Set</span>
                <span className="h10-bulk-inp sf"><input type="number" min="0" step="1" value={multVal} onChange={(e) => setMultVal(e.target.value)} aria-label="Bid multiplier value" /><span className="sfx">%</span></span>
              </div>
            </div>

            <div className="h10-bulk-row">
              <label className="ck"><Checkbox checked={enStrat} onChange={() => setEnStrat((v) => !v)} aria-label="Change Bidding Strategy" /></label>
              <span className="it">Bidding Strategy</span>
              <div className="ac"><span className="set">Set</span><Listbox width={158} options={STRAT_OPTIONS} value={stratVal} onChange={setStratVal} ariaLabel="Bidding strategy" /></div>
            </div>
          </div>
      ) : (
          <div className="h10-bulk-review">
            <div className="rh">Changes</div>
            {changes.status && <div className="rr"><span className="f">Campaign Status</span><span className="v"><Pill tone={pillTone(STATUS_RESULT[changes.status.value].cls)}>{STATUS_RESULT[changes.status.value].label}</Pill></span></div>}
            {changes.budget && <div className="rr"><span className="f">Campaign Budget</span><span className="v">{changes.budget.mode === 'set' ? eur(changes.budget.value) : `${changes.budget.mode === 'incPct' ? 'Increase' : 'Decrease'} by ${changes.budget.value}%`}{changes.budget.mode !== 'set' && budgetSummary && ` · new budgets ${budgetSummary.lowest === budgetSummary.highest ? eur(budgetSummary.lowest) : `${eur(budgetSummary.lowest)} to ${eur(budgetSummary.highest)}`}`}{budgetFloorNote && <span className="n">{budgetFloorNote}</span>}</span></div>}
            {changes.automation != null && <div className="rr"><span className="f">Bid Automation</span><span className="v"><span className="h10-rv-pill">{changes.automation ? 'On' : 'Off'}</span></span></div>}
            {changes.acos !== undefined && <div className="rr"><span className="f">Target ACoS</span><span className="v">{(changes.acos * 100).toFixed(2)}%</span></div>}
            {changes.multiplier && <div className="rr"><span className="f">Bid Multiplier</span><span className="v">{changes.multiplier.placementLabel} {changes.multiplier.value}%</span></div>}
            {changes.strategy && <div className="rr"><span className="f">Bidding Strategy</span><span className="v">{changes.strategy.label}</span></div>}
          </div>
      )}
    </Modal>
  )
}

// U11d — the "Campaign Bidding Strategy" modal and its three verbatim strategy definitions
// MOVED to `../_shared/CampaignRowCells.tsx`, so Apply Rules opens the identical dialog.

// P3 — H10 "Bid Multiplier" modal (placement % + boosts). Confirm → /placements
// PATCH (TOS/PP/ROS). The boost toggles are UI-faithful (no Amazon field yet).
function BidMultiplierModal({ campaign, onConfirm, onClose }: { campaign: Camp; onConfirm: (pl: { tos: number | null; pdp: number | null; ros: number | null }) => void; onClose: () => void }) {
  const p = campaign.placements ?? { tos: null, pdp: null, ros: null }
  const [tos, setTos] = useState(p.tos != null ? String(p.tos) : '')
  const [pdp, setPdp] = useState(p.pdp != null ? String(p.pdp) : '')
  const [ros, setRos] = useState(p.ros != null ? String(p.ros) : '')
  const [video, setVideo] = useState(false); const [business, setBusiness] = useState(false); const [audience, setAudience] = useState(false)
  const norm = (s: string) => (s.trim() === '' ? null : Math.max(0, Math.min(900, Math.round(Number(s) || 0))))
  const field = (label: string, tip: string | null, val: string, set: (v: string) => void) => (
    <label className="h10-bm-f"><span className="l">{label}{tip && <InfoTip tip={tip} />}</span><span className="h10-bulk-inp sf"><input inputMode="decimal" placeholder="0 - 900" value={val} onChange={(e) => set(e.target.value)} aria-label={label} /><span className="sfx">%</span></span></label>
  )
  const boost = (title: string, tip: string, desc: string | null, on: boolean, set: () => void, label: string) => (
    <div className="h10-bm-boost">
      <div className="bt">{title} <InfoTip tip={tip} /></div>
      {desc && <div className="bd">{desc}</div>}
      <label className="h10-bm-tog"><Toggle checked={on} onChange={() => set()} aria-label={label} /> {label}</label>
    </div>
  )
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title="Bid Multiplier"
      subtitle="Set how much you want to increase your bid based on the placement"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button><span className="grow" /><Button variant="primary" onClick={() => onConfirm({ tos: norm(tos), pdp: norm(pdp), ros: norm(ros) })}>Confirm</Button>
        </>
      }
    >
      <div className="h10-bm-sec">Placement</div>
      <div className="h10-bm-pl">
        {field('Top of Search', 'Increase your bid by a specified % when your ad competes for the top row of the first page.', tos, setTos)}
        {field('Product Pages', 'Increase your bid by a specified % when your ad competes for placements off the top of search, primarily product detail pages.', pdp, setPdp)}
        {field('Rest of Search', null, ros, setRos)}
      </div>
      {boost('Further increase bids for video ads', 'These increases apply on top of placement adjustments.', 'These increases apply on top of placement adjustments.', video, () => setVideo((v) => !v), 'Enable Video Bid Boost')}
      {boost('Amazon Business Bid Boost', 'Further increase bids across placements on Amazon Business.', 'Further increase bids across placements on Amazon Business', business, () => setBusiness((v) => !v), 'Enable Amazon Business Bid Boost')}
      {boost('Audience Bid Modifier', 'Increase bids on a custom audience created in Amazon Marketing cloud (AMC). The percentage value set is the percentage of the original bid including any other bid adjustments such as placement bidding. For example, a placement bidding with 50% adjustment on a $1.00 bid would increase the bid to $1.50, and a Audience Bid Modifier with 100% adjustment would further increase the bid to $3.00.', null, audience, () => setAudience((v) => !v), 'Enable Audience Bid Modifier')}
    </Modal>
  )
}

// C1 (2026-08-20) — the bid-algorithm list, the label helper, the cell AND the menu all moved to
// `_shared/RuleColumnCells.tsx`, because Apply Rules shows this column too and the two pages were
// showing different things under one name. `BID_ALGOS` is imported above purely for the bulk-action
// modal's dropdown and the toast; the cell and the menu are the shared components.
//
// ⛔ **KEEP.** Operator decision 2026-08-19 — *"whatever is missing, like the algorithm picker,
// I'll work on them later, so we must not make any changes or remove it from the view."* It is a
// placeholder for planned work. C1 did not remove it; it gave it a real store
// (`dynamicBidding.bidAlgorithm`) so the choice survives a reload and both grids read the same one.

// P3 — H10 "Campaign Rules for …" modal. "Add Rule" routes to the Rules & Automation builder.
// 🔴 AM-12 — it printed a hard-coded "0 Rules · No rules are applied" while the Rules cell that opens it counted 20.
// It now lists exactly what the cell counts (`ruleReach`): rules bound to this campaign and account-wide rules, labelled.
const RULE_MODE: Record<string, string> = { OFF: 'Off', OBSERVE: 'Observe', PROPOSE: 'Propose', AUTO: 'Auto' }
function CampaignRulesModal({ campaign, reach, onClose }: { campaign: Camp; reach: RuleReach | null; onClose: () => void }) {
  const ruleLink = (r: { id: string; name: string }) => <Link href={`/marketing/ads/rules-automation/automations?rule=${r.id}`}>{r.name}</Link>
  const rows = reach ? [
    ...reach.bound.map((r) => ({ id: `b-${r.id}`, cells: [ruleLink(r), 'Bound to this campaign', RULE_MODE[r.level] ?? r.level] })),
    ...(reach.accountWide ?? []).map((r) => ({ id: `a-${r.id}`, cells: [ruleLink(r), r.scopeMarketplace ? `Account-wide · ${r.scopeMarketplace} only` : 'Account-wide', RULE_MODE[r.level] ?? r.level] })),
  ] : []
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={<>Campaign Rules for &ldquo;{campaign.name}&rdquo;</>}
      subtitle="Click on rules to edit or view details. Suggestions generated by rules will appear on the Suggestions Page."
      footer={
        <>
          <span className="grow" /><Button variant="primary" onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="h10-rules-top"><span className="cnt">{reach ? `${reach.total} Rule${reach.total === 1 ? '' : 's'}` : 'Rules'}</span><Link href="/marketing/ads/rules-automation/builder" className="nds-btn primary sm"><Plus size={13} /> Add Rule</Link></div>
      {reach == null ? (
        <div className="h10-rules-empty">The rules are still loading.</div>
      ) : reach.total === 0 ? (
        <div className="h10-rules-empty">No switched-on rule can act on this campaign: none is bound to it, and none covers every campaign{campaign.marketplace ? ` in ${campaign.marketplace}` : ''}. Create one in Rules &amp; Automation.</div>
      ) : (
        <>
          {rows.length > 0 && <SummaryTable label={`Rules for ${campaign.name}`} columns={['Rule', 'Reach', 'Mode']} rows={rows} />}
          {reach.accountWide == null && reach.accountWideCount > 0 && (
            <p className="am-rules-note">{reach.accountWideCount} account-wide rule{reach.accountWideCount === 1 ? '' : 's'} (switched on, naming no campaign or portfolio) also reach this campaign. Their names did not load.</p>
          )}
        </>
      )}
      {reach != null && reach.boundOff.length > 0 && (
        <p className="am-rules-note">Bound to this campaign but switched off, so not counted: {reach.boundOff.map((r) => r.name).join(', ')}.</p>
      )}
      {reach != null && (
        <p className="am-rules-note">Account-wide means the rule names no campaign and no portfolio. Its own settings, such as a picked campaign list or a product, can still narrow it: open the rule to check. Rules bound to a portfolio are not counted here yet.</p>
      )}
    </Modal>
  )
}

// U11c — `RangePopover` / `ValuePopover` MOVED to `../_shared/RuleColumnEditors.tsx` on operator
// instruction 2026-08-19: *"the modal that appears when I click on the edit of the Min/Max/Bid
// column ... should be the same as on the Ad Manager, and the same with others."* Apply Rules had
// forked its own full-screen modal for the same field and the same endpoint. The components are
// unchanged in shape; what changed is that they take CENTS (the unit the endpoint takes, dropping
// the client-derived euro pair) and carry the ≥€0.02 / min≤max validation Apply Rules had and this
// page did not.

// U11d — the row icon cluster, STATUS_PILL and the A/M + SP/SB/SD helpers moved to
// `../_shared/CampaignRowCells.tsx`. `targetingLetter` now takes the NAME, not the row, so a grid
// carrying a different row type can call it.

export function CampaignsGrid() {
  const [rows, setRows] = useState<Camp[]>([])
  const [loading, setLoading] = useState(true)
  const [mode, setMode] = useState<Mode>('metrics')
  const [campaignSel, setCampaignSel] = useState<string[]>([])
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [exportOpen, setExportOpen] = useState(false)
  // CBN.2b — filter bar (Helium 10 Ad Manager match). `statuses`/`types` hold the
  // concrete selected values; full-length == "All" (no filter applied).
  const [statuses, setStatuses] = useState<string[]>(DEFAULT_STATUSES)
  const [types, setTypes] = useState<string[]>(TYPE_OPTS.map((o) => o.value))
  const [portfolio, setPortfolio] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(true)
  const [library, setLibrary] = useState<FilterPreset[]>([])
  const [showLibrary, setShowLibrary] = useState(false)
  const [ranges, setRanges] = useState<Record<string, Range>>({})
  const [presetMsg, setPresetMsg] = useState('')
  const [colOrder, setColOrder] = useState<string[]>(ALL_KEYS)
  const [colVisible, setColVisible] = useState<string[]>(DEFAULT_VISIBLE)
  const [colLayout, setColLayout] = useState<ColumnLayoutPreferences>({})
  const [showCustomize, setShowCustomize] = useState(false)
  // CBN.2c.2 — Edit-mode inline batch (staged → diff → gated Apply)
  const [edits, setEdits] = useState<Record<string, { biddingStrategy?: string; dailyBudget?: string }>>({})
  const [showApply, setShowApply] = useState(false)
  const [applying, setApplying] = useState(false)
  const [applyMsg, setApplyMsg] = useState('')
  const [showBulk, setShowBulk] = useState(false)
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [adjMode, setAdjMode] = useState<'set' | 'incPct' | 'decPct'>('set')
  const [adjVal, setAdjVal] = useState('')
  const [bulkConfirm, setBulkConfirm] = useState<'ENABLED' | 'PAUSED' | 'ARCHIVED' | null>(null)
  // P2b — bulk assign selected campaigns to a portfolio (real names from /portfolios).
  const [portfolioMenu, setPortfolioMenu] = useState(false)
  const [pfOptions, setPfOptions] = useState<PortfolioOption[]>([])
  // P3 — per-row interactions (open a modal/menu for a single campaign)
  const [strategyModal, setStrategyModal] = useState<Camp | null>(null)
  const [multiplierModal, setMultiplierModal] = useState<Camp | null>(null)
  // U11d — the status menu lives inside `StatusCell` now; the grid only supplies the writer.
  const [rulesModal, setRulesModal] = useState<Camp | null>(null)
  const [bidRuleMenu, setBidRuleMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [editPop, setEditPop] = useState<{ id: string; kind: 'targetAcos' | 'dailyBudget' | 'minMaxBid' | 'minMaxBudget'; anchor: PopAnchor } | null>(null)
  /** U13 — campaigns whose bid-automation PATCH is in flight. Transient, so the switch may go `disabled`. */
  const [busyAuto, setBusyAuto] = useState<Set<string>>(new Set())
  // 🔴 AM-24 — these two accepted a choice and filtered nothing (and were not counted as active filters). They filter
  // now: Bid Automation by the row's switch, Rule by the same rule count the Rules column shows (`reachOf`).
  const [bidAutoFilter, setBidAutoFilter] = useState('')
  const [ruleFilter, setRuleFilter] = useState('')
  // AGC (2026-09-05) — the grid is the shared WorkspaceGrid contract (`AdsDataGrid`, see `columns`
  // below), so the header choreography this page hand-rolled — pointer drag-to-reorder with its chip
  // and drop line, the `colhi` column highlight, the `data-item`/`data-col` hit-testing — is gone:
  // the header is the grid's. What the grid reports back about its columns is a reorder (folded into
  // `colOrder`/`colVisible` below) and, on the AG runtime, a resize — the width map kept here.
  const [colWidths, setColWidths] = useState<Record<string, number>>({})
  // CBN.2d — header controls
  // AM-28 — the viewer's shared market across the ads pages (each page used to start at "all" and forget the choice).
  const [market, setMarket] = useSharedAdsMarket()
  const { readMarkets, markets: adsMarkets, writeAccess, currencyOf: currencyOfMarket } = useAdsMarketplace()
  // AM-16 — the 7 complete days ending yesterday, as the header shows. AM-10 — the graph reads this range too.
  const [dateRange, setDateRange] = useState(() => lastCompleteDays(7))
  // AM-14 — when the performance numbers arrived (per market), and how far today's hourly figures reach (AM-5).
  const [freshness, setFreshness] = useState<{ markets: MarketFreshness[]; intraday: IntradayInfo | null }>({ markets: [], intraday: null })
  const [syncing, setSyncing] = useState(false)
  // AM-34 — bumped by "Refresh view" so the graph re-reads past the read cache together with the grid.
  const [refreshKey, setRefreshKey] = useState(0)
  const [showGraph, setShowGraph] = useState(false)
  const [page, setPage] = useState(1)
  const [rowsPerPage, setRowsPerPage] = useState(100)
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null)

  // AX2.1 — one call for grid-wide Amazon delivery truth.
  const [delivery, setDelivery] = useState<DeliveryState | null>(null)
  const loadDelivery = useCallback(async () => {
    try {
      const r = await fetch(`${getBackendUrl()}/api/advertising/delivery-state`, { cache: 'no-store' })
      if (r.ok) setDelivery((await r.json()) as DeliveryState)
    } catch { /* delivery is advisory — never block the grid on it */ }
  }, [])
  useEffect(() => { void loadDelivery() }, [loadDelivery])

  /**
   * ACR.1.6 — grid-wide automation authority, from the SAME endpoint the Control Room's
   * Guardrails grid reads.
   *
   * Deliberately not folded into /advertising/campaigns: that response is shared by several
   * callers and shaped around metrics, and reusing this one endpoint means the Ad Manager's
   * Automation column and the Guardrails tab cannot drift apart — they are the same rows.
   */
  const [authority, setAuthority] = useState<AuthorityState | null>(null)
  const loadAuthority = useCallback(async () => {
    try {
      const r = await fetch(`${getBackendUrl()}/api/advertising/control-room/guardrail-grid?limit=500`, { cache: 'no-store' })
      if (!r.ok) return
      const j = (await r.json()) as { rows: AuthorityRow[]; accountWideRules: number; accountWideRuleList?: AccountWideRule[] }
      setAuthority({
        byId: Object.fromEntries((j.rows ?? []).map((x) => [x.id, x])),
        accountWideRules: j.accountWideRules ?? 0,
        accountWideList: Array.isArray(j.accountWideRuleList) ? j.accountWideRuleList : null,
      })
    } catch { /* advisory — never block the grid on it */ }
  }, [])
  useEffect(() => { void loadAuthority() }, [loadAuthority])
  /** AM-12 / AM-24 — the ONE count the Rules cell, its dialog and the Rule filter read; null while loading. */
  const reachOf = useCallback((c: Camp): RuleReach | null => (authority
    ? ruleReach({ marketplace: c.marketplace, boundRules: authority.byId[c.id]?.boundRules, accountWideList: authority.accountWideList, accountWideCount: authority.accountWideRules })
    : null), [authority])

  /**
   * C1 — who owns each campaign's bids, for the shared Bid Rule cell's second half. The same read
   * Apply Rules does, so the two cells cannot show different owners.
   *
   * 🔴 `null` until it lands, and it stays absent for the campaigns the source does not cover:
   * `bid-grid?view=campaigns` returns ENABLED-with-targets only — 83 rows against 220 on
   * 2026-08-20 — so 137 campaigns are `known: false`, which the cell renders as `unknown` rather
   * than asserting that nobody owns their bids.
   */
  const [bidOwners, setBidOwners] = useState<Map<string, { bidder: string | null; bidderName: string | null }> | null>(null)
  useEffect(() => {
    let alive = true
    void fetch(`${getBackendUrl()}/api/advertising/bid-grid?view=campaigns&market=all`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive || !j) return
        setBidOwners(new Map((j.rows ?? []).map((r: { id: string; bidder?: string; bidderName?: string }) =>
          [String(r.id), { bidder: r.bidder ?? null, bidderName: r.bidderName ?? null }])))
      })
      .catch(() => { /* advisory: the owner half reads "unknown"; the column still shows the algorithm */ })
    return () => { alive = false }
  }, [])

  // Editing correctness (group 3) — the read ticket: only the newest read of the list may show (a read that started
  // before a save, or before a date change, and answers after it is dropped).
  const [beginRead] = useState(latestRead)
  const load = useCallback(async (opts?: { sync?: boolean; range?: { start: Date; end: Date } }) => {
    const current = beginRead()
    if (opts?.sync) setSyncing(true)
    try {
      // AM-34 — "Refresh view" reads past the API's 300-s read cache (`fresh=1`); `no-store` alone skips only the browser's.
      // Group 3 — so does every read while this screen's last write is younger than that cache.
      const r = await fetch(`${getBackendUrl()}${campaignsListPath({ range: opts?.range, fresh: readsFresh(!!opts?.sync, lastWriteAt) })}`, { cache: 'no-store' })
      const d = await r.json()
      if (!current()) return
      // ADX G2 — Min/Max Bid is persisted, not UI-only: before it, the editor updated local
      // state, toasted "Amazon field pending", and threw the value away on refresh. The cells
      // read `minBidCents`/`maxBidCents` straight off the payload now, so nothing is derived here.
      setRows((d.items ?? []) as Camp[])
      setFreshness({ markets: Array.isArray(d.freshness) ? d.freshness : [], intraday: d.intraday ?? null })
    } catch { /* ignore */ } finally { if (current()) { setLoading(false); setSyncing(false) } }
  }, [beginRead])

  useEffect(() => {
    void load({ range: dateRange })
    try { const s = localStorage.getItem(LIB_KEY); if (s) { const p = JSON.parse(s); if (Array.isArray(p)) setLibrary(p as FilterPreset[]) } } catch { /* ignore */ }
    try {
      const s = localStorage.getItem(COLS_KEY)
      if (s) {
        const p = JSON.parse(s) as { order?: string[]; visible?: string[] } & ColumnLayoutPreferences
        // reconcile against catalog: keep stored order, append any new keys, drop unknown
        const stored = (p.order ?? []).filter((k) => COL_BY_KEY[k])
        const order = [...stored, ...ALL_KEYS.filter((k) => !stored.includes(k))]
        setColOrder(order)
        setColVisible((p.visible ?? DEFAULT_VISIBLE).filter((k) => COL_BY_KEY[k]))
        setColLayout(readColumnLayout(p, new Set(ALL_KEYS)))
      }
    } catch { /* ignore */ }
    setColWidths(readColWidths())
  }, [])

  const setRange = (key: string, side: 'min' | 'max', v: string) => setRanges((m) => ({ ...m, [key]: { ...(m[key] ?? { min: '', max: '' }), [side]: v } }))
  const allStatuses = STATUS_OPTS.map((o) => o.value)
  const allTypes = TYPE_OPTS.map((o) => o.value)
  const clearFilters = () => { setStatuses(DEFAULT_STATUSES); setTypes(allTypes); setPortfolio(''); setRanges({}); setCampaignSel([]); setBidAutoFilter(''); setRuleFilter('') }
  const persistLibrary = (next: FilterPreset[]) => { setLibrary(next); try { localStorage.setItem(LIB_KEY, JSON.stringify(next)) } catch { /* ignore */ } }
  const savePreset = () => {
    persistLibrary([...library, { name: `Preset ${library.length + 1}`, statuses, types, portfolio, campaigns: campaignSel, ranges, bidAutomation: bidAutoFilter, rule: ruleFilter }])
    setPresetMsg('Saved'); setTimeout(() => setPresetMsg(''), 1500); setShowLibrary(true)
  }
  const applyPreset = (p: FilterPreset) => {
    setStatuses(p.statuses ?? allStatuses); setTypes(p.types ?? allTypes); setPortfolio(p.portfolio ?? '')
    setCampaignSel(p.campaigns ?? []); setRanges(p.ranges ?? {}); setBidAutoFilter(p.bidAutomation ?? ''); setRuleFilter(p.rule ?? ''); setShowLibrary(false)
  }
  const deletePreset = (i: number) => persistLibrary(library.filter((_, idx) => idx !== i))
  // The dialog returns ONE ordered list — order and visibility from a single source, so the drag
  // handle cannot disagree with the checkboxes. Hidden columns keep their relative order behind it.
  const onCustomizeConfirm = (next: PreferencesValue) => {
    const visible = next.visibleColumns.filter((k) => k !== '__first' && COL_BY_KEY[k])
    const order = [...visible, ...colOrder.filter((k) => !visible.includes(k))]
    setColVisible(visible)
    setColOrder(order)
    const layout = readColumnLayout(next, new Set(ALL_KEYS))
    setColLayout(layout)
    setShowCustomize(false)
    try { localStorage.setItem(COLS_KEY, JSON.stringify({ order, visible, ...layout })) } catch { /* ignore */ }
  }
  const setEdit = (id: string, patch: { biddingStrategy?: string; dailyBudget?: string }) =>
    setEdits((m) => ({ ...m, [id]: { ...m[id], ...patch } }))
  // CBN.2h.6 — apply the Bulk Actions modal's staged changes. Per campaign, up to
  // three real writes: (1) Status / Budget / Bidding Strategy → the gated campaign
  // PATCH (live → Amazon, non-live → local); (2) Bid Automation / Target ACoS →
  // the /automation settings (dynamicBidding, fraction); (3) Bid Multiplier →
  // /placements, merging the chosen placement with the campaign's current ones.
  const applyBulkChanges = async (ch: BulkChanges) => {
    setShowBulk(false)
    const targets = rows.filter((c) => sel.has(c.id))
    if (targets.length === 0) return
    setApplying(true)
    const base = getBackendUrl()
    const patched: Record<string, Partial<Camp>> = {}
    const outcomes: Array<{ name: string; parts: PartResult[] }> = []
    type Part = { part: string; opt: Partial<Camp>; send: () => Promise<{ outcome: WriteOutcome; error?: string }> }
    const run = async (p: Part): Promise<PartResult & { opt: Partial<Camp> }> => {
      const r = await p.send()
      return { part: p.part, wrote: wrote(r), opt: p.opt, ...(wrote(r) ? {} : { reason: reasonText(r.error) }) }
    }
    for (const c of targets) {
      // Group 3 review — each part its own write: a budget refused because it moved since ("Changed since: now …") no
      // longer takes the status or bidding strategy sent with it down too. The campaign's own PATCHes go one after the
      // other (status / strategy, then budget); its automation and multiplier alongside.
      const campaignParts: Part[] = []
      const otherParts: Part[] = []
      // 1) status / strategy — gated PATCH (pushes to Amazon for live markets)
      if (ch.status || ch.strategy) {
        const body: Record<string, unknown> = { applyImmediately: true, reason: 'Ad Manager bulk action' }
        const opt: Partial<Camp> = {}
        if (ch.status) { body.status = ch.status.value; opt.status = ch.status.value }
        if (ch.strategy) { body.biddingStrategy = ch.strategy.value; opt.biddingStrategy = ch.strategy.value }
        campaignParts.push({ part: ch.status && ch.strategy ? 'status and bidding strategy' : ch.status ? 'status' : 'bidding strategy', opt, send: () => patchWrite(`${base}/api/advertising/campaigns/${c.id}`, body) })
      }
      // 1b) budget — its own gated PATCH. PR 1c (CM-7) — to the cent, never to the euro (€12.34 +10% wrote €14.00); only a
      // cut can land below €1.00, and the review / Adjust Budget note said how many stop there. Group 3 — with the budget
      // it was worked out from: the server refuses it when that moved since.
      if (ch.budget) {
        const next = bulkBudgetPatch(num(c.dailyBudget), ch.budget.mode, ch.budget.value)
        campaignParts.push({ part: 'budget', opt: { dailyBudget: String(next.dailyBudget) }, send: () => patchWrite(`${base}/api/advertising/campaigns/${c.id}`, { applyImmediately: true, reason: 'Ad Manager bulk action', ...next }) })
      }
      // 2) bid automation / target ACoS — local automation settings (dynamicBidding)
      if (ch.automation != null || ch.acos !== undefined) {
        const body: Record<string, unknown> = {}
        const opt: Partial<Camp> = {}
        if (ch.automation != null) { body.bidAutomation = ch.automation; opt.bidAutomation = ch.automation }
        if (ch.acos !== undefined) { body.targetAcos = ch.acos; opt.targetAcos = ch.acos }
        otherParts.push({ part: 'bid automation', opt, send: () => patchWrite(`${base}/api/advertising/campaigns/${c.id}/automation`, body) })
      }
      // 3) bid multiplier — placement bidding. CM-18: only the chosen placement is sent (`partial`); the server keeps
      // the other two as they are now, not as this list's copy had them.
      if (ch.multiplier) {
        const cur = c.placements ?? { tos: null, pdp: null, ros: null }
        const npl = { tos: cur.tos, pdp: cur.pdp, ros: cur.ros }
        const slot = ch.multiplier.placement === 'TOS' ? 'tos' : ch.multiplier.placement === 'PP' ? 'pdp' : 'ros'
        npl[slot] = ch.multiplier.value
        const adjustments = [{ placement: AMZ_PLACEMENT[ch.multiplier.placement], percentage: ch.multiplier.value }]
        otherParts.push({ part: 'bid multiplier', opt: { placements: npl }, send: () => patchWrite(`${base}/api/advertising/campaigns/${c.id}/placements`, { adjustments, partial: true }) })
      }
      const inTurn = async () => { const out: Awaited<ReturnType<typeof run>>[] = []; for (const p of campaignParts) out.push(await run(p)); return out }
      const [own, others] = await Promise.all([inTurn(), Promise.all(otherParts.map(run))])
      const parts = [...own, ...others]
      const opt = Object.assign({}, ...parts.filter((p) => p.wrote).map((p) => p.opt)) as Partial<Camp>
      if (Object.keys(opt).length) patched[c.id] = opt
      outcomes.push({ name: c.name, parts })
    }
    setRows((rs) => rs.map((x) => (patched[x.id] ? { ...x, ...patched[x.id] } : x)))
    setApplying(false); setSel(new Set())
    setApplyMsg(bulkApplyMessage(outcomes))
    setTimeout(() => setApplyMsg(''), 6000)
    // Group 3 — read again past the cache: what was saved, and what a refused campaign holds now.
    void load({ range: dateRange })
  }
  const applyAdjustBudget = () => {
    const r = readBudgetChange(adjMode, adjVal)
    if (!r.ok) return // Apply is off while the box says why
    setAdjustOpen(false)
    void applyBulkChanges({ budget: { mode: adjMode, value: r.value, label: BUDGET_MODES.find((b) => b.value === adjMode)!.label } })
  }
  // CBN.2h.2 — bulk status (Enable/Archive/Pause) via the gated campaign PATCH,
  // behind a confirmation. Live markets push to Amazon; non-live update locally.
  const applyBulkStatus = async (status: 'ENABLED' | 'PAUSED' | 'ARCHIVED') => {
    setApplying(true)
    const targets = rows.filter((c) => sel.has(c.id))
    let ok = 0; let fail = 0; const done = new Set<string>(); const reasons: string[] = []
    for (const c of targets) {
      const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}`, { status, applyImmediately: true, reason: `Ad Manager bulk ${status}` })
      if (wrote(r)) { ok++; done.add(c.id) } else { fail++; reasons.push(`${c.name}: ${reasonText(r.error)}`) }
    }
    setRows((rs) => rs.map((x) => (done.has(x.id) ? { ...x, status } : x)))
    setApplying(false); setBulkConfirm(null); setSel(new Set())
    setApplyMsg(`${status === 'ENABLED' ? 'Enabled' : status === 'PAUSED' ? 'Paused' : 'Archived'} ${ok} campaign${ok !== 1 ? 's' : ''}${fail ? ` · ${fail} not changed — ${reasons[0]}${fail > 1 ? ` (and ${fail - 1} more)` : ''}` : ''}`)
    setTimeout(() => setApplyMsg(''), 5000)
  }
  // P2b — load portfolios (real names) for the bulk-assign picker.
  useEffect(() => {
    fetch(`${getBackendUrl()}/api/advertising/portfolios`, { cache: 'no-store' })
      .then((r) => r.json()).then((d) => setPfOptions(Array.isArray(d?.portfolios) ? d.portfolios : [])).catch(() => {})
  }, [])
  // CM-21 — the menu offers only the portfolios of the selected campaigns' own market that exist on Amazon. The full
  // list stays in `pfOptions`, which also names the portfolios in the filter.
  const pickMarket = useMemo(() => sharedMarket(rows.filter((c) => sel.has(c.id)).map((c) => c.marketplace)), [rows, sel])
  const assignable = useMemo(() => (pickMarket.market ? assignablePortfolios(pfOptions, pickMarket.market) : []), [pfOptions, pickMarket])
  // P2b — bulk assign selected campaigns to a portfolio (or clear) via the gated campaign PATCH.
  const applyBulkPortfolio = async (portfolioId: string | null, name: string) => {
    setPortfolioMenu(false)
    const targets = rows.filter((c) => sel.has(c.id))
    // CM-21 — a portfolio belongs to one market. The menu only offers one when the selection shares a market.
    if (portfolioId != null && sharedMarket(targets.map((c) => c.marketplace)).mixed) return
    setApplying(true)
    let ok = 0; let fail = 0; const done = new Set<string>(); const reasons: string[] = []
    for (const c of targets) {
      const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}`, { portfolioId, applyImmediately: true, reason: 'Ad Manager bulk portfolio assign' })
      if (wrote(r)) { ok++; done.add(c.id) } else { fail++; reasons.push(`${c.name}: ${reasonText(r.error)}`) }
    }
    setRows((rs) => rs.map((x) => (done.has(x.id) ? { ...x, portfolioId: portfolioId ?? null } : x)))
    setApplying(false); setSel(new Set())
    setApplyMsg(`Assigned ${ok} campaign${ok !== 1 ? 's' : ''} to ${name}${fail ? ` · ${fail} not changed — ${reasons[0]}${fail > 1 ? ` (and ${fail - 1} more)` : ''}` : ''}`)
    setTimeout(() => setApplyMsg(''), 5000)
  }
  // P3 — single-campaign writes (operator actions), same gated endpoints as bulk.
  const toast = (m: string) => { setApplyMsg(m); setTimeout(() => setApplyMsg(''), 5000) }
  const setCampaignStatus = async (c: Camp, status: 'ENABLED' | 'PAUSED' | 'ARCHIVED') => {
    const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}`, { status, applyImmediately: true, reason: `Ad Manager status ${status}` })
    if (wrote(r)) setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, status } : x)))
    toast(wrote(r) ? `${STATUS_PILL[status]?.label ?? status} · ${c.name}` : notChanged(c.name, r))
  }
  const setCampaignStrategy = async (c: Camp, biddingStrategy: string) => {
    setStrategyModal(null)
    const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}`, { biddingStrategy, applyImmediately: true, reason: 'Ad Manager bidding strategy' })
    if (wrote(r)) setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, biddingStrategy } : x)))
    toast(wrote(r) ? `Bidding strategy → ${STRAT_LABEL[biddingStrategy] ?? biddingStrategy} · ${c.name}` : notChanged(c.name, r))
  }
  /**
   * U13 — the Bid Automation column's switch, which until 2026-08-20 was a painted pill on every
   * row of this grid too (the cell is shared with Apply Rules). Same field this grid's own Bulk
   * Actions modal already writes — `dynamicBidding.bidAutomation`, via `PATCH /campaigns/:id
   * /automation` — so the row control and the bulk modal can no longer disagree.
   *
   * 🔴 Optimistic, and it has to be: `GET /advertising/campaigns` sits behind a 300-second L1+L2
   * cache whose invalidating hook runs AFTER the response is sent, so a refetch can return the old
   * value for minutes. A switch that flipped back would read as a broken control rather than a
   * stale read. On failure the row is put back exactly as it was and the toast says so.
   */
  const setCampaignBidAutomation = async (c: Camp, bidAutomation: boolean) => {
    setBusyAuto((b) => new Set(b).add(c.id))
    setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, bidAutomation } : x)))
    const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}/automation`, { bidAutomation })
    if (!wrote(r)) setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, bidAutomation: !bidAutomation } : x)))
    setBusyAuto((b) => { const n = new Set(b); n.delete(c.id); return n })
    toast(wrote(r)
      ? `Bid automation ${bidAutomation ? 'on' : 'off'} · ${c.name}`
      : `${notChanged(c.name, r)} (bid automation unchanged)`)
  }
  const setCampaignPlacements = async (c: Camp, pl: { tos: number | null; pdp: number | null; ros: number | null }) => {
    setMultiplierModal(null)
    // CM-18 — only the lanes changed in the dialog; a lane left alone is not re-sent from this row's copy.
    const adjustments = changedPlacementLanes(c.placements ?? {}, pl)
    if (adjustments.length === 0) { toast(`Bid multiplier unchanged · ${c.name}`); return }
    const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}/placements`, { adjustments, partial: true })
    if (wrote(r)) setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, placements: pl } : x)))
    toast(wrote(r) ? `Bid multiplier updated · ${c.name}` : notChanged(c.name, r))
  }
  /**
   * C1 — the bid algorithm PERSISTS now, in `dynamicBidding.bidAlgorithm` through the same
   * `/automation` route Target ACoS and Bid Automation use. It was React state and nothing else:
   * the choice died on reload, and Apply Rules — which shows the same column — could never see it.
   * Sharing the cell without sharing the store would have guaranteed the two pages disagreed the
   * first time anyone used the picker.
   *
   * ⚠️ Still local in the sense that matters: Amazon has no per-campaign bid-algorithm field, so
   * this reaches our database and no further. The toast says so rather than implying a push.
   */
  const setCampaignBidAlgo = async (c: Camp, bidAlgorithm: string) => {
    setBidRuleMenu(null)
    const prev = c.bidAlgorithm ?? null
    setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, bidAlgorithm } : x)))
    const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}/automation`, { bidAlgorithm })
    if (!wrote(r)) setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, bidAlgorithm: prev } : x)))
    toast(wrote(r)
      ? `Bid algorithm → ${BID_ALGOS.find((a) => a.value === bidAlgorithm)?.label ?? bidAlgorithm} · ${c.name} (stored locally — Amazon has no such field)`
      : `${notChanged(c.name, r)} (bid algorithm unchanged)`)
  }
  /**
   * ADX G2 — persists to Campaign.minBidCents / maxBidCents, which ads-write-gate.ts
   * enforces on every write to Amazon. Local governance: nothing is pushed to Amazon,
   * which has no concept of these.
   *
   * The server refuses a one-sided change that would leave min > max, because that
   * makes a campaign unwritable by anything — every bid at once below the floor and
   * above the ceiling. Local state is only updated once the server has accepted.
   */
  const setCampaignMinMaxBid = async (c: Camp, mm: { minCents: number | null; maxCents: number | null } | null) => {
    setEditPop(null)
    // Cents in, cents out — `RangePopover` speaks the endpoint's own unit, so nothing converts here.
    const minBidCents = mm?.minCents ?? null
    const maxBidCents = mm?.maxCents ?? null
    const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}/guardrails`, { minBidCents, maxBidCents })
    if (r.outcome === 'applied' || r.outcome === 'queued') {
      setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, minBidCents, maxBidCents } : x)))
      const label = minBidCents != null || maxBidCents != null
        ? `${minBidCents != null ? eur(minBidCents / 100) : '—'} – ${maxBidCents != null ? eur(maxBidCents / 100) : '—'}`
        : 'cleared'
      toast(`Bid bounds → ${label} · ${c.name}`)
    } else {
      toast(`Bid bounds refused · ${c.name}${r.error ? ` — ${r.error}` : ''}`)
    }
  }
  /**
   * ADM-H P1 — persists to Campaign.minBudgetCents / maxBudgetCents, the gate-enforced budget
   * bounds, through the SAME `/guardrails` endpoint the Min/Max Bid pencil already used and
   * the Budget page's own Guardrails panel writes.
   *
   * 🔴 What this replaced: a function that updated React state, toasted "(local — Amazon field
   * pending)" and threw the value away on reload. The toast was half right and wholly
   * misleading — Amazon really has no min/max budget field, but OURS exists, is a real column,
   * and `ads-write-gate.ts` denies any budget write outside it. Nothing was pending; the write
   * was simply never made. Local state is updated only once the server has accepted, and a
   * refusal is reported as a refusal.
   */
  const setCampaignMinMaxBudget = async (c: Camp, mm: { minCents: number | null; maxCents: number | null } | null) => {
    setEditPop(null)
    const minBudgetCents = mm?.minCents ?? null
    const maxBudgetCents = mm?.maxCents ?? null
    const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}/guardrails`, { minBudgetCents, maxBudgetCents })
    if (r.outcome === 'applied' || r.outcome === 'queued') {
      setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, minBudgetCents, maxBudgetCents } : x)))
      const label = minBudgetCents != null || maxBudgetCents != null
        ? `${minBudgetCents != null ? eur(minBudgetCents / 100) : '—'} – ${maxBudgetCents != null ? eur(maxBudgetCents / 100) : '—'}`
        : 'cleared'
      toast(`Budget bounds → ${label} · ${c.name}`)
    } else {
      toast(`Budget bounds refused · ${c.name}${r.error ? ` — ${r.error}` : ''}`)
    }
  }
  // Target ACoS → real /automation write (fraction); Daily Budget → gated PATCH.
  // PR 1c (CM-13) — a blank box sends `null` (unset), as the popover's note promises. It used to
  // send 0 %, because `Number('')` is 0 and passed the finite check.
  const setCampaignTargetAcos = async (c: Camp, pctStr: string) => {
    setEditPop(null)
    const t = readTargetAcosPercent(pctStr); if (!t.ok) return
    const frac = t.fraction
    const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}/automation`, { targetAcos: frac })
    if (wrote(r)) setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, targetAcos: frac } : x)))
    toast(wrote(r) ? (frac == null ? `Target ACoS unset · ${c.name}` : `Target ACoS → ${(frac * 100).toFixed(2)}% · ${c.name}`) : notChanged(c.name, r))
  }
  // PR 1c (CM-7) — the value as typed, to the cent. It was rounded to whole euros (€12.34 → €12.00)
  // and an empty box wrote €1.00; the popover now keeps Apply off for those.
  const setCampaignDailyBudget = async (c: Camp, valStr: string) => {
    setEditPop(null)
    const b = readDailyBudget(valStr); if (!b.ok) return
    const v = b.value
    const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${c.id}`, { dailyBudget: v, applyImmediately: true, reason: 'Ad Manager daily budget' })
    if (wrote(r)) setRows((rs) => rs.map((x) => (x.id === c.id ? { ...x, dailyBudget: String(v) } : x)))
    toast(wrote(r) ? `Daily budget → ${eur(v)} · ${c.name}` : notChanged(c.name, r))
  }
  /**
   * 🔴 C4 — the trailing `?? 'LEGACY_FOR_SALES'` is gone. It made a campaign with NO bidding
   * strategy read a confident **"Down only"** here, while Apply Rules — passing the same field
   * straight through — showed the absence. Same class as the fabricated 30% target ACoS removed
   * in U11c: a fallback presented as a setting.
   * ⚠️ Latent, not observed: 0 of 220 campaigns carry a null strategy today, so nothing on screen
   * changes. It is fixed because it is wrong, not because it was showing.
   * The staged-edit lookup stays first — an unsaved edit is what the operator is looking at.
   */
  const effStrat = (c: Camp) => edits[c.id]?.biddingStrategy ?? c.biddingStrategy ?? null
  const effBudget = (c: Camp) => edits[c.id]?.dailyBudget ?? (c.dailyBudget != null && c.dailyBudget !== '' ? String(num(c.dailyBudget)) : '')

  // per-campaign diff vs original (drives the footer + Apply confirmation)
  const diffs = useMemo(() => {
    const out: Array<{ c: Camp; changes: Array<{ field: string; from: string; to: string }> }> = []
    for (const c of rows) {
      const e = edits[c.id]; if (!e) continue
      const ch: Array<{ field: string; from: string; to: string }> = []
      const origStrat = c.biddingStrategy ?? 'LEGACY_FOR_SALES'
      if (e.biddingStrategy && e.biddingStrategy !== origStrat) ch.push({ field: 'Bidding Strategy', from: STRAT_LABEL[origStrat] ?? '—', to: STRAT_LABEL[e.biddingStrategy] ?? e.biddingStrategy })
      const bud = e.dailyBudget != null ? readDailyBudget(e.dailyBudget) : null
      if (bud?.ok && bud.value !== num(c.dailyBudget)) ch.push({ field: 'Daily Budget', from: c.dailyBudget != null && c.dailyBudget !== '' ? eur(num(c.dailyBudget)) : '—', to: eur(bud.value) })
      if (ch.length) out.push({ c, changes: ch })
    }
    return out
  }, [rows, edits])
  // PR 1c (CM-7) — a staged budget box that is empty, not a number or below €1.00 sends nothing:
  // the edit bar says so and keeps "Review & Apply" off until it is fixed or discarded.
  const budgetEditProblems = useMemo(() => {
    const out: Array<{ c: Camp; message: string }> = []
    for (const c of rows) {
      const v = edits[c.id]?.dailyBudget
      if (v == null) continue
      const b = readDailyBudget(v)
      if (!b.ok) out.push({ c, message: b.message })
    }
    return out
  }, [rows, edits])
  /** The selected campaigns' current daily budgets: what a bulk Set / ±% change starts from. */
  const selectedBudgets = useMemo(() => rows.filter((c) => sel.has(c.id)).map((c) => num(c.dailyBudget)), [rows, sel])

  const applyAll = async () => {
    setApplying(true)
    let ok = 0; let fail = 0; const reasons: string[] = []
    const applied: Record<string, { biddingStrategy?: string; dailyBudget?: string }> = {}
    for (const d of diffs) {
      const e = edits[d.c.id]
      const body: Record<string, unknown> = { applyImmediately: true, reason: 'Ad Manager inline edit' }
      const origStrat = d.c.biddingStrategy ?? 'LEGACY_FOR_SALES'
      if (e.biddingStrategy && e.biddingStrategy !== origStrat) body.biddingStrategy = e.biddingStrategy
      const bud = e.dailyBudget != null ? readDailyBudget(e.dailyBudget) : null
      if (bud?.ok && bud.value !== num(d.c.dailyBudget)) body.dailyBudget = bud.value
      const r = await patchWrite(`${getBackendUrl()}/api/advertising/campaigns/${d.c.id}`, body)
      if (wrote(r)) { ok++; applied[d.c.id] = e } else { fail++; reasons.push(`${d.c.name}: ${reasonText(r.error)}`) }
    }
    // optimistic local update for the rows that succeeded
    setRows((rs) => rs.map((x) => {
      const a = applied[x.id]; if (!a) return x
      const bud = a.dailyBudget != null ? readDailyBudget(a.dailyBudget) : null
      return { ...x, biddingStrategy: a.biddingStrategy ?? x.biddingStrategy, dailyBudget: bud?.ok ? String(bud.value) : x.dailyBudget }
    }))
    setApplying(false); setEdits({}); setShowApply(false)
    setApplyMsg(`Applied ${ok} change${ok !== 1 ? 's' : ''}${fail ? ` · ${fail} not changed — ${reasons[0]}${fail > 1 ? ` (and ${fail - 1} more)` : ''}` : ''}`)
    setTimeout(() => setApplyMsg(''), 5000)
  }

  const visKeySet = useMemo(() => new Set(colVisible), [colVisible])
  const metricCols = useMemo(() => colOrder.filter((k) => visKeySet.has(k)), [colOrder, visKeySet])

  // Ads wave 4c — every market Nexus reads, plus any market a loaded campaign names.
  const markets = useMemo(() => orderMarketCodes([...readMarkets, ...(rows.map((r) => r.marketplace).filter(Boolean) as string[])], adsMarkets), [rows, readMarkets, adsMarkets])
  // Portfolio filter options — resolve real names from /advertising/portfolios (pfOptions,
  // the same v3-backed source Amazon shows + the bulk-assign picker uses). Fall back to a short
  // id only for a portfolio we have no name for; sort by name so the dropdown reads like Amazon.
  const portfolios = useMemo(() => {
    const nameById = new Map(pfOptions.map((p) => [p.portfolioId, p.name]))
    const ids = Array.from(new Set(rows.map((r) => r.portfolioId).filter(Boolean) as string[]))
    return ids
      .map((id) => ({ id, label: nameById.get(id) ?? `Portfolio ${id.slice(0, 6)}` }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [rows, pfOptions])
  const campaignNames = useMemo(() => Array.from(new Set(rows.map((r) => r.name))).sort((a, b) => a.localeCompare(b)), [rows])

  const statusActive = statuses.length !== DEFAULT_STATUSES.length || !DEFAULT_STATUSES.every((s) => statuses.includes(s))
  const typeAll = types.length === TYPE_OPTS.length
  const hasActiveFilters = statusActive || !typeAll || !!portfolio || campaignSel.length > 0 || !!bidAutoFilter || !!ruleFilter
    || Object.values(ranges).some((r) => r && (r.min || r.max))

  const filtered = useMemo(() => {
    const sAll = statuses.length === STATUS_OPTS.length
    const tAll = types.length === TYPE_OPTS.length
    return rows.filter((c) => {
      if (market !== 'all' && c.marketplace !== market) return false
      if (portfolio && c.portfolioId !== portfolio) return false
      if (!matchesBidAutomation(bidAutoFilter, c.bidAutomation)) return false
      if (!matchesRuleFilter(ruleFilter, reachOf(c))) return false
      if (campaignSel.length && !campaignSel.includes(c.name)) return false
      if (!sAll && !statuses.includes(c.status)) return false
      if (!tAll && !types.includes(typeKey(c))) return false
      for (const f of RANGE_FIELDS) {
        const r = ranges[f.key]; if (!r || (!r.min && !r.max)) continue
        const v = metricVal(c, f.key)
        // Same rule as the shared grid's filterRows: a row with no value never matches a set range.
        if (Number.isNaN(v)) return false
        if (r.min && v < Number(r.min)) return false
        if (r.max && v > Number(r.max)) return false
      }
      return true
    })
  }, [rows, campaignSel, statuses, types, portfolio, ranges, market, bidAutoFilter, ruleFilter, reachOf])
  // The header checkbox selects EVERY filtered campaign, across pages — the legacy `toggleAll` — while the
  // grid holds only the current page (`chromeless`); the contract's `selectAllIds` carries the whole set.
  const filteredIds = useMemo(() => filtered.map((c) => c.id), [filtered])

  // edit-mode cells (label-keyed). Bidding Strategy + Daily Budget are inline-
  // editable; edits stage into `edits` and surface in the Discard/Apply footer.
  const settingsCell = (c: Camp, key: string): ReactNode => {
    const e = edits[c.id]
    // hover-revealed edit pencil (H10: pencil appears on row hover only); opens a
    // popover anchored under the cell.
    const ed = (display: ReactNode, kind: 'targetAcos' | 'dailyBudget' | 'minMaxBid' | 'minMaxBudget') => (
      <span className="h10-edcell">{display}<button type="button" className="h10-editpen" aria-label="Edit" onClick={(ev) => setEditPop({ id: c.id, kind, anchor: anchorFromEvent(ev) })}><Pencil size={11} /></button></span>
    )
    // CM-26 — on a Sponsored Brands / Display row every Amazon-bound edit (status, budget, strategy, multiplier) is
    // refused by the server. Those cells show their value read-only, with the reason on hover and keyboard focus.
    const hold = amazonEditHold(c)
    const held = (display: ReactNode, why: string) => <span className="am-held">{display}<InfoTip tip={why} /></span>
    switch (key) {
      // C1 — the shared cell: <algorithm> · <owner>, identical to Apply Rules' by construction.
      case 'bidRule': return <span className="h10-edcell"><BidRuleCell algorithm={c.bidAlgorithm} bidder={bidOwners?.get(c.id)?.bidder} bidderName={bidOwners?.get(c.id)?.bidderName} known={!!bidOwners?.has(c.id)} /><button type="button" className="h10-editpen" aria-label="Edit bid rule" onClick={(ev) => { const td = (ev.currentTarget as HTMLElement).closest('td, .nds-ws-td'); const r = (td ?? (ev.currentTarget as HTMLElement)).getBoundingClientRect(); setBidRuleMenu({ id: c.id, x: r.left, y: r.bottom + 4 }) }}><Pencil size={11} /></button></span>
      // U11 — the DISPLAY halves now come from `_shared/RuleColumnCells.tsx`, the same cells Apply
      // Rules renders, so the two grids cannot drift apart visually. The edit pencils and their
      // popovers stay exactly as they were; only what the cell paints is shared.
      // 🔴 The old cell printed `(c.targetAcos ?? 0.3)` — an UNSET target rendered as a confident
      // "30.00%" on all 220 rows, which is the optimizer's fallback, not this campaign's setting.
      // The shared cell renders "—" for null, because "nobody set one" is the fact.
      case 'targetAcos': return ed(<TargetAcosCell fraction={c.targetAcos} />, 'targetAcos')
      case 'minMaxBid': return ed(<MinMaxBidCell minCents={c.minBidCents} maxCents={c.maxBidCents} />, 'minMaxBid')
      case 'bidAutomation': return <BidAutomationCell on={c.bidAutomation} busy={busyAuto.has(c.id)} onToggle={(next) => void setCampaignBidAutomation(c, next)} />
      case 'delivery': {
        const d = delivery?.campaigns?.[c.id]
        const st = d?.state ?? 'unknown'
        const p = DELIVERY_PILL[st]
        const bits = [p.hint]
        if (d?.pending) bits.push(`${d.pending} write(s) pending`)
        if (d?.orphanedAdGroups) bits.push(`${d.orphanedAdGroups} ad group(s) contain targets Amazon has deleted`)
        if (d?.lastSyncError) bits.push(`Last error: ${d.lastSyncError}`)
        if (d?.liveWritesToday != null) bits.push(`Live writes today: ${d.liveWritesToday}`)
        // AX2.2 — read freshness is a separate fact from write delivery.
        bits.push(d?.verifiedAt
          ? `Last verified against Amazon: ${whenWords(d.verifiedAt)}`
          : 'Never verified against Amazon')
        return (
          <Pill tone={pillTone(p.cls)} title={bits.join('\n')}>
            {p.label}{d?.pending ? ` ${d.pending}` : ''}{d?.stale ? ' \u29D7' : ''}
          </Pill>
        )
      }
      /**
       * ACR.1.6 — three facts about who may change this campaign, in the order that decides
       * whether anything happens at all:
       *   1. allowlisted?  — default-deny; if not, nothing automated reaches Amazon.
       *   2. pinned?       — per-dimension hands-off, enforced at the same write gate.
       *   3. bound rules   — rules dragged onto THIS campaign.
       *
       * The account-wide rule count is shown in the tooltip and never added to the badge.
       * Measured 2026-08-05, all 22 enabled advertising rules are account-wide, so folding
       * them in would print "22" on all 216 rows and say nothing about any of them.
       */
      // C2 — the shared cell. Was 30 lines of tooltip assembly here and a differently-shaped pill
      // on Apply Rules; one component now, so the two columns cannot drift.
      case 'automation': {
        const a = authority?.byId?.[c.id]
        return (
          <AutomationCell
            managed={a?.managed} missing={!a} pins={a?.pins}
            boundRuleNames={(a?.boundRules ?? []).map((r) => r.name)}
            accountWideRules={authority?.accountWideRules}
            suppressedAt={a?.suppressedAt} suppressedBy={a?.suppressedBy}
            minCents={a?.minBidCents} maxCents={a?.maxBidCents}
          />
        )
      }
      // ADM-H P4 — Amazon's own view, from fields the payload has always carried.
      case 'amazonDelivery': return <AmazonDeliveryCell status={c.deliveryStatus} reasons={c.deliveryReasons} />
      case 'status': return hold ? held(<StatusCell status={c.status} name={c.name} />, hold) : <StatusCell status={c.status} name={c.name} onChange={(next) => void setCampaignStatus(c, next)} />
      // C5 — one empty-state vocabulary: **None** = settable, nothing set · **—** = no value ·
      // **unknown** = the source did not say. ADM-H P1 moved the cell into
      // `_shared/RuleColumnCells.tsx` beside `MinMaxBidCell` and pointed it at the REAL
      // gate-enforced columns. It stays its own cell rather than a `variant` on the bid one:
      // a budget band and a bid band are different controls with different consequences, and
      // one cell explaining both would need a copy prop — a fork with extra steps.
      case 'minMaxBudget': return ed(<MinMaxBudgetCell minCents={c.minBudgetCents} maxCents={c.maxBudgetCents} />, 'minMaxBudget')
      /**
       * 🔴 C2 — this printed a hard-coded `<b>0</b>` on all 220 rows while the Automation cell
       * immediately to its left said, in its own tooltip, that **20 enabled rules govern every
       * campaign**. A column contradicting its neighbour's tooltip about the same fact.
       * It now counts what actually reaches this campaign: the account-wide rules (nothing
       * narrows them, so they reach everything) plus any bound to it specifically.
       * ⚠️ Uniform today — measured 2026-08-20, 0 of the rules carry a campaign scope, so every
       * row reads the same 20. That is the account's shape, not a placeholder, and the tooltip
       * says which half is which instead of the cell implying per-campaign variation.
       */
      case 'rules': {
        // AM-12 — the count comes from `reachOf`, the same reader the dialog and the Rule filter use.
        const a = authority?.byId?.[c.id]
        const reach = reachOf(c)
        return (
          <button
            type="button" className="h10-rules" onClick={() => setRulesModal(c)}
            title={reach
              ? `${reach.total} switched-on rule(s) may act on this campaign: ${reach.accountWideCount} account-wide + ${reach.bound.length} bound to it. Open to see them.${a?.managed ? '' : ' The write gate is SHUT, so all of them are refused here.'}`
              : 'Rule reach is still loading.'}
          ><b>{reach ? reach.total : '—'}</b> <Settings2 size={12} /></button>
        )
      }
      case 'biddingStrategy': return hold ? held(<BiddingStrategyCell strategy={effStrat(c)} />, hold) : <BiddingStrategyCell strategy={effStrat(c)} onEdit={() => setStrategyModal(c)} />
      /**
       * ADM-H P7 — this was a gear icon and nothing else, on all 220 rows: a column that told you
       * nothing about the campaign and made you open a modal per row to learn anything. The
       * multipliers were in the payload the whole time — `placements {tos,pdp,ros}`, present on
       * 178 of 220 campaigns in 113 distinct shapes when measured 2026-08-22.
       *
       * 🔴 It shows the PLAN beside the number, which is not decoration. `placementBidding` is a
       * time-of-day reading for the campaigns an AdSchedule governs: `ad-rank-defend` pins each
       * lane to the floor of whichever RankTarget the hour resolves to, and the `pause` target's
       * bias is 0 — so a campaign carrying 150% at 13:00 can carry nothing at 03:00. Quoting a
       * live multiplier without naming the plan behind it reads as instability. The owner is the
       * same `bidOwners` join the Bid Rule cell already uses, so no new fetch and no second
       * source that could disagree with that column.
       */
      case 'bidMultiplier': {
        const p = c.placements
        const lanes = p ? ([['Top', p.tos], ['PDP', p.pdp], ['Rest', p.ros]] as const).filter(([, v]) => v != null && v !== 0) : []
        const owner = bidOwners?.get(c.id)
        // An hourly bid schedule, or the bid brain on a campaign it owns, rewrites the lanes by the hour.
        const governor = placementGovernor(owner?.bidder, owner?.bidderName)
        const planHeld = governor != null
        const tip = lanes.length
          ? `${lanes.map(([l, v]) => `${l} +${v}%`).join(' · ')}\n${planHeld
            ? `${governor} governs this campaign and rewrites these lanes every hour — this is a reading of right now, not a setting that holds.`
            : 'Nothing governs these lanes, so they hold until someone changes them.'}`
          : 'No placement multiplier on any lane: every placement bids the base bid.'
        return (
          <span className="h10-plc" title={tip}>
            {lanes.length
              ? <span className="v">{lanes.map(([l, v]) => `${l} +${v}%`).join(' · ')}</span>
              : <span className="h10-rc-none">None</span>}
            {planHeld && lanes.length > 0 && <span className="hourly" role="img" aria-label={`Rewritten hourly by ${governor === 'The bid brain' ? 'the bid brain' : 'an hourly bid schedule'}`}><Timer size={12} aria-hidden /></span>}
            {hold
              ? <InfoTip tip={hold} />
              : <button type="button" className="h10-gearbtn" aria-label={`Edit bid multiplier for ${c.name}`} onClick={() => setMultiplierModal(c)}><Settings2 size={14} className="h10-gear" /></button>}
          </span>
        )
      }
      case 'startDate': return formatDate(c.startDate)
      // ADM-H P7 — printed a bare ASCII '-' on 220 of 220 rows, in a grid whose own C5 vocabulary
      // reserves '—' for "no value" and **None** for "settable, nothing set". An end date is
      // settable (the Bulk Actions modal writes it), and no campaign has one — so it is None,
      // and the two glyphs stop being a coin toss.
      case 'endDate': return c.endDate ? formatDate(c.endDate) : <span className="h10-rc-none" title="No end date is set, so this campaign runs until it is paused or archived.">None</span>
      case 'dailyBudget': {
        if (hold) return held(c.dailyBudget != null && c.dailyBudget !== '' ? eur(num(c.dailyBudget)) : '—', hold)
        if (mode === 'edit') {
          const bud = e?.dailyBudget != null ? readDailyBudget(e.dailyBudget) : null
          const dirty = bud != null && (!bud.ok || bud.value !== num(c.dailyBudget))
          const problem = bud && !bud.ok ? bud.message : undefined
          return (
            <span className={`h10-bud ${dirty ? 'dirty' : ''} ${problem ? 'bad' : ''}`} title={problem}>
              <span className="cur">€</span>
              <input type="number" min="1" step="any" value={effBudget(c)} onChange={(ev) => setEdit(c.id, { dailyBudget: ev.target.value })} aria-label={`Daily budget for ${c.name}`} aria-invalid={problem != null} />
            </span>
          )
        }
        return ed(c.dailyBudget != null && c.dailyBudget !== '' ? eur(num(c.dailyBudget)) : '—', 'dailyBudget')
      }
      /**
       * 🔴 ADM-H P2 — both of these returned one hard-coded `width: '0%'` bar, aria-hidden, with no
       * text, on every row of every page. See `BudgetUtilCell` for what that actually rendered.
       *
       * They are split now because they are two different truths:
       *
       *  · **Average** is REAL — each day's spend ÷ that day's reported budget, averaged over the
       *    days Amazon has data for. Measured 2026-08-22: computable for 83 of 83 campaigns that
       *    have report rows, from 7.6% to 288%.
       *
       *  · **Current** is NOT, and this says so rather than drawing an empty gauge. Today's
       *    spend-so-far is not ingested at the daily grain, and Amazon Marketing Stream's
       *    per-campaign budget-usage percentage is received, counted, logged — and never stored
       *    (`ingestBudgetUsage()` persists nothing). Until that feed is written down there is no
       *    live reading to show, and an empty bar claiming 0% is the worst available answer.
       */
      /**
       * 🔴 ADM-P6 — this said `not measured` on 220 of 220 rows, and the sentence behind it was
       * true when it was written: the Marketing Stream's budget-usage percentage was received,
       * counted, logged and never stored, and no other source held today's spend-so-far.
       *
       * There was a third source. `POST /sp/campaigns/budget/usage` answers synchronously for
       * every Sponsored Products campaign — 200 of 200, measured — with Amazon's OWN percentage,
       * Amazon's OWN budget as the denominator, and `usageUpdatedTimestamp`, the age of the
       * reading itself. `budget-usage-sample` records it every five minutes; this reads that.
       *
       * The cell never computes the day boundary itself and never renders a 0 in place of an
       * absence — the API classifies the reading against the 00:00 UTC reset and sends a state.
       */
      case 'curBudgetUtil': return (
        <BudgetUtilCell
          fraction={c.curBudgetUtil}
          current={{
            state: c.curBudgetUtilState ?? 'unknown',
            asOf: c.curBudgetUtilAsOf,
            budget: c.curBudgetUtilBudget,
          }}
        />
      )
      // ADM-P6 — one component, two readings of the same observation spans. Out-of-budget hours
      // and actively-bidding hours counted apart would be free to disagree about the day they
      // were counted from.
      case 'oobHours': return <UsageHoursCell kind="oob" hours={c.oobHours} observed={c.hoursObserved} since={c.usageSince} />
      case 'actBidHours': return <UsageHoursCell kind="actbid" hours={c.actBidHours} observed={c.hoursObserved} since={c.usageSince} />
      case 'avgBudgetUtil': return (
        <BudgetUtilCell
          fraction={c.avgBudgetUtil}
          days={c.avgBudgetUtilDays}
          measured={num(c.impressions) > 0 || num(c.clicks) > 0 || num(c.spend) > 0 || (c.avgBudgetUtilDays ?? 0) > 0}
        />
      )
      default: return '—'
    }
  }

  // unified, fully-customizable column set (H10: one continuous scroll). Each
  // visible checklist item expands to its physical grid column(s) — "Bid
  // Algorithm" becomes the 4-col Adtomic cluster (Bid Rule · Target ACoS ·
  // Min/Max Bid · Bid Automation).
  const physical = useMemo(() => metricCols.flatMap(physCols), [metricCols])

  // AGC — `physical` on the contract. Identity is stable across renders (the AG runtime rebuilds its
  // column model whenever this array changes), so the cells reach the page's LIVE state — staged
  // edits, delivery, authority, bid owners, the busy toggles — through a ref to the latest
  // `settingsCell` rather than by closing over a render's copy of it.
  const settingsCellRef = useRef(settingsCell)
  settingsCellRef.current = settingsCell
  const columns = useMemo<GridColumn<Camp>[]>(() => physical.map((pc) => ({
    key: pc.key,
    label: pc.label,
    tip: COL_TIPS[pc.key],
    align: pc.metric ? 'right' : 'left',
    metric: pc.metric,
    // Every header sorted before (metrics numerically, `status` as text, anything else through
    // metricVal's 0 — a stable no-op), so every column stays sortable. The grid's comparator is
    // inert in chromeless mode — `sorted` below IS the order — but the value is the one it sorts by.
    sortValue: (c) => (pc.key === 'status' ? c.status : blankIfNaN(metricVal(c, pc.key))),
    render: (c) => (pc.metric ? renderCol(c, pc.key) : settingsCellRef.current(c, pc.key)),
  })), [physical])
  // Controlled preferences: the visible PHYSICAL keys in order (the cluster already expanded),
  // both stickies on — this grid always froze its identity column and has no right-frozen set —
  // and the resized widths, so a resize survives a reload exactly as a `storageKey` view's does.
  const gridPrefs = useMemo<GridPrefs>(
    () => ({ visible: physical.map((pc) => pc.key), lockedColumns: (colLayout.lockedColumns ?? []).flatMap((key) => physCols(key).map((c) => c.key)), stickyFirst: true, stickyLast: true, ...(Object.keys(colWidths).length ? { widths: colWidths } : {}) }),
    [physical, colWidths, colLayout.lockedColumns],
  )
  // A header reorder arrives as the physical order; fold the cluster back into its one Customize
  // item and persist `{order, visible}` under the same key, exactly as `onCustomizeConfirm` does.
  // A resize arrives as `widths` (the order unchanged) and persists under WIDTHS_KEY.
  const onGridPrefsChange = (p: GridPrefs) => {
    const widths = p.widths ?? {}
    setColWidths(widths)
    try { if (Object.keys(widths).length) localStorage.setItem(WIDTHS_KEY, JSON.stringify(widths)); else localStorage.removeItem(WIDTHS_KEY) } catch { /* ignore */ }
    const items: string[] = []
    for (const k of p.visible) { const it = physToItem(k); if (COL_BY_KEY[it] && !items.includes(it)) items.push(it) }
    const order = [...items, ...colOrder.filter((k) => !items.includes(k))]
    setColVisible(items)
    setColOrder(order)
    const layout = withVisibleColumnOrder(colLayout, items)
    setColLayout(layout)
    try { localStorage.setItem(COLS_KEY, JSON.stringify({ order, visible: items, ...layout })) } catch { /* ignore */ }
  }

  // sortable columns (click a header; metrics keys sort numerically, name/status text)
  // SF.1 — with no explicit sort the Ad Manager now leads with the campaigns that are actually
  // running (enabled → paused → archived), because that is what you opened the page to look at.
  // Clicking any header hands the order to that column, exactly as before. This grid predates the
  // shared AdsDataGrid, so it carries its own copy of the banding.
  const sorted = useMemo(() => {
    if (!sort) return [...filtered].sort((a, b) => enabledRank(a.status) - enabledRank(b.status))
    const dir = sort.dir === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      if (sort.key === 'name') return a.name.toLowerCase() < b.name.toLowerCase() ? -dir : a.name.toLowerCase() > b.name.toLowerCase() ? dir : 0
      if (sort.key === 'status') return a.status < b.status ? -dir : a.status > b.status ? dir : 0
      // KT.3 — a row with no value sinks to the bottom in BOTH directions, decided before `dir`.
      const va = metricVal(a, sort.key), vb = metricVal(b, sort.key)
      if (Number.isNaN(va) || Number.isNaN(vb)) return Number.isNaN(va) ? (Number.isNaN(vb) ? 0 : 1) : -1
      return (va - vb) * dir
    })
  }, [filtered, sort])
  // The header is the grid's: a click arrives through `onSortChange` (asc → desc → clear, the
  // contract's cycle; a cleared sort is the enabled-first default above) and `defaultSort` seeds the
  // indicator. The identity column is `__first` to the grid and `name` to this page's sorter.
  const gridSort = sort ? { key: sort.key === 'name' ? '__first' : sort.key, dir: sort.dir } : undefined
  const onGridSortChange = (s: { key: string; dir: 'asc' | 'desc' } | null) =>
    setSort(s ? { key: s.key === '__first' ? 'name' : s.key, dir: s.dir } : null)

  // client-side pagination (H10 "Rows per page") + the Latest Report stamp
  const pageCount = Math.max(1, Math.ceil(filtered.length / rowsPerPage))
  const safePage = Math.min(page, pageCount)
  const paged = sorted.slice((safePage - 1) * rowsPerPage, safePage * rowsPerPage)
  const viewStart = filtered.length === 0 ? 0 : (safePage - 1) * rowsPerPage + 1
  const viewEnd = Math.min(safePage * rowsPerPage, filtered.length)
  // AM-14 — the report's own day and arrival, never `lastSyncedAt` (a settings sync or write push stamps that).
  const latestReport = reportFreshnessText(freshness.markets, freshness.intraday)

  // AX-ZD.5 — say out loud that these numbers are not finished yet.
  //
  // Amazon keeps moving them long after the day they describe: clicks and cost
  // settle in 48-72h, conversions attribute back to the CLICK date for up to 14
  // days, and restatements arrive for up to 60. So every ACOS and ROAS on this
  // page for a recent day WILL change, and an operator who screenshots today and
  // compares next week is right to think something is wrong — the numbers did
  // change, silently.
  //
  // The whole cost of fixing that is being willing to say so. Computed from the
  // selected range with the same pure module the API uses, so the page and any
  // rule can never disagree about what is settled.
  //
  // WHERE IT IS SAID. This used to be a banner above the page header, and it was
  // on permanently: `ruleSafe` only turns true once EVERY day in the window is
  // 15+ days old, so the default 7-day range — and any range touching this week —
  // tripped it 100% of the time. A warning that never turns off is wallpaper, and
  // it trained the eye to skip the header. The sentence now rides the "Latest
  // Report" footer, which already talks about data freshness, and only appends
  // itself when the selected window actually contains unsettled days.
  // Keyed on `dateRange`: the header's picker writes it, it drives `load()`, and
  // (AM-10) the graph reads it too — the old `rangePreset` path is gone.
  //
  // The dates are pinned to UTC midnight of their LOCAL calendar day first.
  // dateRange is built with setHours(0,0,0,0) — local midnight — while
  // describeWindow compares UTC calendar days, so at UTC+2 the end date
  // 2026-07-28 is really 2026-07-27T22:00Z and the window quietly stops a day
  // short of what the header says. That drops today: the single most
  // provisional day in the range, and the one the warning most needs to count.
  const vintage = useMemo(() => {
    const asUtcDay = (d: Date): Date =>
      new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
    return describeWindow(asUtcDay(dateRange.start), asUtcDay(dateRange.end))
  }, [dateRange])

  return (
    <div className="h10-am">
      {delivery?.sandbox && (
        <div className="h10-pill bad" style={{ display: 'block', margin: '0 0 10px', padding: '8px 12px', lineHeight: 1.45 }} role="status">
          <b>Sandbox mode — nothing on this page reaches Amazon.</b> Edits are written locally and audited, but no
          Amazon call is made. Set <code>NEXUS_AMAZON_ADS_MODE=live</code> to push for real.
        </div>
      )}
      <AdsPageHeader
        title="Ad Manager" subtitle="Create and manage your campaigns"
        markets={markets} market={market} onMarketChange={setMarket}
        dateRange={dateRange}
        onDateRange={(s, e) => { const r = { start: s, end: e }; setDateRange(r); void load({ range: r }) }}
        onDataSync={() => { setRefreshKey((k) => k + 1); void load({ sync: true, range: dateRange }) }} syncing={syncing}
        dataSyncTip="Reads these campaigns from Nexus again now, past the five-minute read cache. It does not ask Amazon: Amazon's reports arrive by themselves."
        actions={[
          { label: 'Create Campaign', href: '/marketing/ads/campaign-builder' },
          { label: 'Create Rule', href: '/marketing/ads/rules-automation/builder' },
          { label: showGraph ? 'Hide Graph' : 'Show Graph', onClick: () => setShowGraph((v) => !v) },
        ]}
      />

      {showGraph && <AdManagerGraph market={market} start={dateRange.start} end={dateRange.end} refreshKey={refreshKey} />}

      {/* filter bar — Helium 10 Ad Manager match */}
      <div className={`h10-am-fpanel${filtersOpen ? '' : ' is-collapsed'}`}>
        <div className="fphead">
          <h3>Filters</h3>
          <Button variant="link" className="tog" onClick={() => setFiltersOpen((v) => !v)}>
            <ChevronDown size={14} className={filtersOpen ? 'up' : ''} />{filtersOpen ? 'Hide Filters' : 'Show Filters'}
          </Button>
        </div>
        {filtersOpen && (
          <>
            <div className="fppresets">
              <span className="lbl">Filter Presets:</span>
              <div className="h10-libwrap">
                <Button size="sm" onClick={() => setShowLibrary((v) => !v)} aria-haspopup="dialog" aria-expanded={showLibrary}>
                  <Book size={14} /> Filter Library{library.length ? ` (${library.length})` : ''}
                </Button>
                {showLibrary && <FilterLibrary library={library} onApply={applyPreset} onDelete={deletePreset} onClose={() => setShowLibrary(false)} />}
              </div>
            </div>

            <div className="frow">
              <div className="ffield wide"><span>Portfolio</span>
                <Listbox options={portfolios.map((p) => ({ value: p.id, label: p.label }))} value={portfolio} onChange={setPortfolio} emptyLabel="Select a Portfolio" emptyIsPlaceholder searchable searchPlaceholder="Search portfolios…" ariaLabel="Portfolio" />
              </div>
              <div className="ffield wide"><span>Campaign</span>
                <CampaignMultiSelect names={campaignNames} selected={campaignSel} onChange={setCampaignSel} />
              </div>
              <div className="ffield wide"><span>Campaign Type</span>
                <MultiSelect options={TYPE_OPTS} selected={types} onChange={setTypes} ariaLabel="Campaign Type" />
              </div>

              <div className="ffield"><span>Status</span>
                <MultiSelect options={STATUS_OPTS} selected={statuses} onChange={setStatuses} ariaLabel="Status" />
              </div>
              <div className="ffield"><span>Bid Automation</span>
                <Listbox options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} value={bidAutoFilter} onChange={setBidAutoFilter} emptyLabel="All" ariaLabel="Bid Automation" />
              </div>
              <div className="ffield"><span>Rule</span>
                <Listbox options={[{ value: 'has', label: 'Has rules' }, { value: 'none', label: 'No rules' }]} value={ruleFilter} onChange={setRuleFilter} emptyLabel="All campaigns" ariaLabel="Rule" />
              </div>

              {RANGE_FIELDS.map((f) => (
                <div className="ffield" key={f.key}>
                  <span>{f.label}{RANGE_TIPS[f.key] && <InfoTip tip={RANGE_TIPS[f.key]} />}</span>
                  <div className="mm">
                    {(['min', 'max'] as const).map((side) => (
                      <div className={`mmin ${f.unit === '€' ? 'cur' : f.unit === '%' ? 'pct' : ''}`} key={side}>
                        {f.unit === '€' && <span className="ad">€</span>}
                        <input inputMode="decimal" placeholder={side === 'min' ? 'Min' : 'Max'} value={ranges[f.key]?.[side] ?? ''} onChange={(e) => setRange(f.key, side, e.target.value)} aria-label={`${f.label} ${side}`} />
                        {f.unit === '%' && <span className="ad">%</span>}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="fft">
              <span className="grow" />
              <Button variant="link" onClick={savePreset} disabled={!hasActiveFilters}>{presetMsg || 'Save Filter Preset'}</Button>
              <Button size="sm" onClick={clearFilters}>Clear</Button>
            </div>
          </>
        )}
      </div>

      {/* One card, as on /products (`GridCard`, grid audit E1): the selection-aware toolbar (CBN.2h.6), the grid and the
          DS pager share the grid rectangle. The card lets the toolbar's own menus (Portfolio, Adjust Budget) hang past
          its edge over a short grid (`.nds-ws-card`). */}
      <GridCard
        className="nds-ws-card"
        toolbar={(
          <div className="nds-toolbar h10-am-toolbar">
            <span className="cnt">{sel.size > 0 ? <b>{`Selected ${sel.size} Campaign${sel.size > 1 ? 's' : ''}`}</b> : `Viewing ${viewStart}-${viewEnd} of ${filtered.length} Campaigns`}</span>
            <Button active={sel.size > 0} disabled={sel.size === 0} onClick={() => setShowBulk(true)}><ListChecks size={13} /> Bulk Actions</Button>
            <Button active={mode === 'edit'} aria-pressed={mode === 'edit'} onClick={() => setMode(mode === 'edit' ? 'metrics' : 'edit')}><Pencil size={13} /> Edit Campaigns</Button>
            <div className="h10-bulkwrap">
         <Button disabled={sel.size === 0} onClick={() => setPortfolioMenu((v) => !v)}><Plus size={13} /> Portfolio</Button>
              {portfolioMenu && sel.size > 0 && <>
                <button type="button" className="h10-menu-back" aria-label="Close" onClick={() => setPortfolioMenu(false)} />
                <div className="h10-menu" role="dialog" aria-label="Assign to portfolio" style={{ maxHeight: 320, overflowY: 'auto' }}>
                  <button type="button" onClick={() => void applyBulkPortfolio(null, 'No portfolio')}>No portfolio</button>
                  {pickMarket.mixed
                    ? <span className="sub" style={{ padding: '8px 11px' }}>These campaigns are in different markets. A portfolio holds one market&apos;s campaigns, so select campaigns from one market.</span>
                    : <>
                      {assignable.map((p) => (
                        <button type="button" key={p.portfolioId} onClick={() => void applyBulkPortfolio(p.portfolioId, p.name)}>{p.name}</button>
                      ))}
                      {assignable.length === 0 && <span className="sub" style={{ padding: '8px 11px' }}>{pickMarket.market ? `No portfolios on Amazon for ${pickMarket.market} yet — create one first.` : 'The market of these campaigns is not known, so no portfolio can be offered.'}</span>}
                    </>}
                </div>
              </>}
            </div>
            {sel.size > 0 && <>
              <div className="h10-bulkwrap">
          <Button onClick={() => setAdjustOpen((v) => !v)}>Adjust Budget</Button>
                {adjustOpen && <>
                  <button type="button" className="h10-menu-back" aria-label="Close" onClick={() => setAdjustOpen(false)} />
                  <div className="h10-menu adjbud" role="dialog" aria-label="Adjust Budget">
                    <div className="abh">Adjust Budget</div>
                    {BUDGET_MODES.map((m) => (
                      <label className="abr" key={m.value}><input type="radio" name="adjmode" checked={adjMode === m.value} onChange={() => setAdjMode(m.value)} /> {m.label}</label>
                    ))}
                    {(() => {
                      // PR 1c (CM-7) — the same reader as the Bulk Actions modal: an empty, non-number or
                      // below-€1.00 box keeps Apply off and says why; a cut that lands below €1.00 says
                      // how many campaigns stop at Amazon's minimum before anything is written.
                      const r = readBudgetChange(adjMode, adjVal)
                      const sum = r.ok ? summariseBudgetChange(selectedBudgets, adjMode, r.value) : null
                      const floorNote = sum ? atMinimumNote(sum.atMinimum) : null
                      return <>
                        <div className="abrow">
                          <span className="h10-bulk-inp"><span className="pf">{adjMode === 'set' ? '€' : '%'}</span><input type="number" min="0" step="any" value={adjVal} onChange={(e) => setAdjVal(e.target.value)} aria-label="Budget value" aria-invalid={!r.ok && adjVal.trim() !== ''} /></span>
                          <Button variant="primary" size="sm" disabled={!r.ok} onClick={applyAdjustBudget}>Apply</Button>
                        </div>
                        {!r.ok && (adjVal.trim() === '' ? <p className="n">{r.message}</p> : <p className="e" role="alert">{r.message}</p>)}
                        {floorNote && <p className="n">{floorNote}</p>}
                      </>
                    })()}
                  </div>
                </>}
              </div>
         <Button onClick={() => setBulkConfirm('ENABLED')}>Enable</Button>
         <Button onClick={() => setBulkConfirm('ARCHIVED')}>Archive</Button>
         <Button onClick={() => setBulkConfirm('PAUSED')}>Pause</Button>
            </>}
            <span className="grow" />
            <div className="h10-custwrap">
              <Button active={showCustomize} onClick={() => setShowCustomize((v) => !v)} aria-haspopup="dialog" aria-expanded={showCustomize}><Settings2 size={13} /> Customise</Button>
              <PreferencesModal
                attributeGroups
                groupToggles
                inViewCount
                open={showCustomize}
                onClose={() => setShowCustomize(false)}
                title="Customise columns"
                allColumns={CUSTOMIZE_COLUMNS}
                defaultVisible={CUSTOMIZE_DEFAULT}
                value={{
                  ...colLayout,
                  lockedColumns: colLayout.lockedColumns ?? [],
                  visibleColumns: ['__first', ...colOrder.filter((k) => colVisible.includes(k))],
                  stickyFirstColumn: true, stickyLastColumn: true, pageSize: 100, sortBy: 'name', sortDir: 'asc',
                }}
                onConfirm={onCustomizeConfirm}
                /* the grid already has a footer page-size picker and sortable headers; a second control
                   for one setting is the same inconsistency in another costume. And this grid has no
                   right-frozen column, so a "sticky last" toggle would be a control that does nothing. */
                pageSizeChoices={[]}
                sortFieldOptions={[]}
                showSticky={false}
              />
            </div>
            {/* Was a dead control — an H10 pixel-match placeholder with no onClick,
                which is its own small lie: a button that looks like it works. Now it
                opens the export scope modal, so "Export Data" from the grid means
                exactly what it says and carries the current view with it. */}
        <Button onClick={() => setExportOpen(true)} aria-haspopup="dialog"><Download size={13} /> Export Data</Button>
            <Link href="/marketing/ads/rules-automation/builder" className="nds-btn"><Wand2 size={13} /> Create Rule</Link>
            <Link href="/marketing/ads/campaign-builder" className="nds-btn primary"><Plus size={13} /> Campaign</Link>
          </div>
        )}
        footer={<GridPager page={safePage} pageCount={pageCount} pageSize={rowsPerPage} onPage={setPage} onPageSize={(n) => { setRowsPerPage(n); setPage(1) }} />}
      >
        {/* grid — the shared WorkspaceGrid contract, chromeless: this page keeps the toolbar above and
            the pager below, and hands the grid the rows it already filtered, sorted and paged. */}
        <AdsDataGrid
          chromeless
          rows={paged}
          rowId={campaignId}
          noun="Campaign"
          firstColLabel="Campaign"
          renderFirst={renderCampaignFirst}
          firstSortValue={campaignName}
          columns={columns}
          selectable
          selected={sel}
          onSelectedChange={setSel}
          selectAllIds={filteredIds}
          prefs={gridPrefs}
          onPrefsChange={onGridPrefsChange}
          defaultSort={gridSort}
          onSortChange={onGridSortChange}
          loading={loading}
          emptyLabel="No campaigns."
          rowHeight={50}
        />
      </GridCard>
      {/* the latest report (H10 footer) */}
      <div className="h10-am-latest"><b>Performance data:</b> {latestReport} · Performance data is not real-time{vintage.ruleSafe ? '' : ' — Amazon restates for up to 60 days'}.{' '}{/* AM-26 — was a "Learn More" styled as a link that went nowhere; the explanation it promised is here. */}<InfoTip tip={PERFORMANCE_DATA_TIP} /></div>

      {/* CBN.2c.2 — edit-mode Discard/Apply footer */}
      {mode === 'edit' && (diffs.length > 0 || budgetEditProblems.length > 0) && (
        <div className="h10-am-editbar">
          {diffs.length > 0 && <span className="lbl"><b>{diffs.length}</b> campaign{diffs.length > 1 ? 's' : ''} edited · {diffs.reduce((n, d) => n + d.changes.length, 0)} change{diffs.reduce((n, d) => n + d.changes.length, 0) > 1 ? 's' : ''}</span>}
          {budgetEditProblems.length > 0 && (
            <span className="lbl bad" role="alert">
              {budgetEditProblems.length === 1
                ? `Daily budget for ${budgetEditProblems[0].c.name}: ${budgetEditProblems[0].message}`
                : `${budgetEditProblems.length} daily budgets cannot be sent. Fix the boxes outlined in red, or Discard.`}
            </span>
          )}
          <span className="grow" />
     <Button onClick={() => setEdits({})} disabled={applying}>Discard</Button>
     <Button variant="primary" onClick={() => setShowApply(true)} disabled={applying || diffs.length === 0 || budgetEditProblems.length > 0}>Review &amp; Apply</Button>
        </div>
      )}

      {/* Apply confirmation — diff-then-apply (gated writes) */}
      {showApply && (
        <Modal
          open
          onClose={() => !applying && setShowApply(false)}
          size="md"
          title={<>Apply changes to {diffs.length} campaign{diffs.length > 1 ? 's' : ''}</>}
          subtitle="Live markets push to Amazon (write-gate enforced); non-live markets update locally only."
          footer={
            <>
              <span className="grow" />
       <Button onClick={() => setShowApply(false)} disabled={applying}>Cancel</Button>
       <Button variant="primary" onClick={applyAll} disabled={applying}>{applying ? 'Applying…' : `Apply ${diffs.length} campaign${diffs.length > 1 ? 's' : ''}`}</Button>
            </>
          }
        >
          {diffs.map((d) => (
            <div className="h10-diffrow" key={d.c.id}>
              <div className="dr-nm"><span className="t" title={d.c.name}>{d.c.name}</span>{d.c.marketplace && <span className="mk">{d.c.marketplace}</span>}</div>
              {d.changes.map((ch, i) => (
                <div className="dr-ch" key={i}><span className="f">{ch.field}</span><span className="from">{ch.from}</span><span className="arr">→</span><span className="to">{ch.to}</span></div>
              ))}
            </div>
          ))}
        </Modal>
      )}

      {applyMsg && <div className="h10-am-toast">{applyMsg}</div>}

      {/* CBN.2h.2 — bulk status (Enable / Archive / Pause) confirmation */}
      {bulkConfirm && (
        <Modal
          open
          onClose={() => !applying && setBulkConfirm(null)}
          title={<>{bulkConfirm === 'ENABLED' ? 'Enable' : bulkConfirm === 'PAUSED' ? 'Pause' : 'Archive'} {sel.size} campaign{sel.size > 1 ? 's' : ''}</>}
          subtitle={`${bulkConfirm === 'ARCHIVED' ? `${ARCHIVE_IS_PERMANENT} ` : ''}Live markets push to Amazon (write-gate enforced); non-live markets update locally only.`}
          footer={
            <>
              <span className="grow" />
       <Button onClick={() => setBulkConfirm(null)} disabled={applying}>Cancel</Button>
       <Button variant="primary" onClick={() => void applyBulkStatus(bulkConfirm)} disabled={applying}>{applying ? 'Applying…' : `${bulkConfirm === 'ENABLED' ? 'Enable' : bulkConfirm === 'PAUSED' ? 'Pause' : 'Archive'} ${sel.size}`}</Button>
            </>
          }
        >
          {rows.filter((c) => sel.has(c.id)).slice(0, 60).map((c) => (
            <div className="h10-diffrow" key={c.id}><div className="dr-nm"><span className="t" title={c.name}>{c.name}</span>{c.marketplace && <span className="mk">{c.marketplace}</span>}<span className="to" style={{ marginLeft: 'auto' }}>→ {bulkConfirm === 'ENABLED' ? 'Enabled' : bulkConfirm === 'PAUSED' ? 'Paused' : 'Archived'}</span></div></div>
          ))}
        </Modal>
      )}

      {showBulk && <BulkActionsModal currentBudgets={selectedBudgets} onSubmit={(c) => void applyBulkChanges(c)} onClose={() => setShowBulk(false)} />}

      {/* P3 — per-row Bidding Strategy / Bid Multiplier modals + Status menu */}
      {strategyModal && <StrategyModal strategy={strategyModal.biddingStrategy} onConfirm={(v) => void setCampaignStrategy(strategyModal, v)} onClose={() => setStrategyModal(null)} />}
      {multiplierModal && <BidMultiplierModal campaign={multiplierModal} onConfirm={(pl) => void setCampaignPlacements(multiplierModal, pl)} onClose={() => setMultiplierModal(null)} />}
      {rulesModal && <CampaignRulesModal campaign={rulesModal} reach={reachOf(rulesModal)} onClose={() => setRulesModal(null)} />}
      {bidRuleMenu && (() => {
        const c = rows.find((x) => x.id === bidRuleMenu.id)
        if (!c) return null
        return <BidAlgoMenu current={c.bidAlgorithm} anchor={{ x: bidRuleMenu.x, y: bidRuleMenu.y }} onPick={(v) => void setCampaignBidAlgo(c, v)} onClose={() => setBidRuleMenu(null)} />
      })()}
      {editPop && (() => {
        const c = rows.find((x) => x.id === editPop.id)
        if (!c) return null
        const close = () => setEditPop(null)
        // 🔴 `initial` is '' when the field is UNSET. It used to be `((c.targetAcos ?? 0.3) * 100)`,
        // so opening the pencil on a campaign with no target pre-filled 30.00 and pressing Apply
        // wrote a target nobody chose — the editor half of the fabricated 30% removed from the
        // display cell on 2026-08-19. The fallback belongs in the placeholder, and now is.
        if (editPop.kind === 'targetAcos') return <ValuePopover key={`${editPop.id}:${editPop.kind}`} kind="targetAcos" initial={c.targetAcos != null ? (c.targetAcos * 100).toFixed(2) : ''} anchor={editPop.anchor} onApply={(v) => void setCampaignTargetAcos(c, v)} onClose={close} />
        // CM-32 — the box in the campaign's own currency; 4c — off, with the reason, in a market Nexus only reads.
        if (editPop.kind === 'dailyBudget') return <ValuePopover key={`${editPop.id}:${editPop.kind}`} kind="dailyBudget" initial={c.dailyBudget != null && c.dailyBudget !== '' ? String(num(c.dailyBudget)) : ''} currency={currencyOfMarket(c.marketplace)} blockedReason={writeAccess(c.marketplace).reason} anchor={editPop.anchor} onApply={(v) => void setCampaignDailyBudget(c, v)} onClose={close} />
        // Was `initial={c.minMaxBid}`, a euro pair derived at fetch time purely to feed this
        // popover and its cell — correct, but a second unit for one field. Both now read the
        // cents the endpoint itself takes, and the derived field is gone.
        if (editPop.kind === 'minMaxBid') return <RangePopover key={`${editPop.id}:${editPop.kind}`} kind="bid" minCents={c.minBidCents ?? null} maxCents={c.maxBidCents ?? null} currency={currencyOfMarket(c.marketplace)} anchor={editPop.anchor} onApply={(mm) => void setCampaignMinMaxBid(c, mm)} onClose={close} />
        return <RangePopover key={`${editPop.id}:${editPop.kind}`} kind="budget" minCents={c.minBudgetCents ?? null} maxCents={c.maxBudgetCents ?? null} anchor={editPop.anchor} onApply={(mm) => void setCampaignMinMaxBudget(c, mm)} onClose={close} />
      })()}

      {/* AX-IE.10 — "export exactly what I'm looking at".
          The grid hands over the ids its OWN filters resolved to, rather than the
          server re-implementing market/status/type/range semantics that live only
          in this component's state. `filtered` stays the single definition of the
          current view, and the export cannot drift from what is on screen. */}
      <ExportScopeModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        api={(path) => `${getBackendUrl()}/api/advertising${path}`}
        grid={{
          viewIds: filtered.map((c) => c.id),
          selectedIds: [...sel],
          viewLabel: [
            market !== 'all' ? market : null,
            portfolio ? 'portfolio' : null,
            campaignSel.length ? `${campaignSel.length} named` : null,
          ].filter(Boolean).join(' · ') || undefined,
        }}
      />
    </div>
  )
}
