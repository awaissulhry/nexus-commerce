/**
 * ADS AUTONOMY W4-1 — the daily Claude ads run reports to Nexus (agent-results/6 §6 "Where the daily summary goes").
 *
 *   report-ads-run    start · finish · fail (and withdraw, what undo sends). Nexus only: nothing reaches Amazon or a
 *                     buyer. start records the run and answers with what the business set (the mode, each ad tool's
 *                     level, the Pause, the daily cap, each market's strategy version). finish / fail store the report:
 *                     Claude's words per market and the approval ids it asked for; Nexus adds every number itself
 *                     (`amazonOverview`, the read ads-overview answers from), reads what each approval became, and sends
 *                     one bell notice and at most one e-mail a day. A line with an amount or a percentage is refused.
 *   ads-manager-runs  the runs of the last days, each approval's fate read again now (approved, declined, expired …),
 *                     and W4-5's watch-week comparison (ads-watch-week.service.ts): each ad change asked at watch against
 *                     what then happened to its entity, and the table per kind. The day's e-mail carries that table while
 *                     watch mode is on.
 *   set-ads-report-time  W4-2 — by when the day's report is due (the watchdog, ads-manager-watchdog.service.ts). Ceiling
 *                     ask: Claude never changes its own watchdog alone.
 *
 * The record lives in ads-manager-run.service.ts (one AgentRun per run; start answers with its runId).
 * report-ads-run is a journal tool (tool-types.ts AgentTool.journal, lead decision 2026-10-06): start, finish and fail are
 * Claude's own record, no change of the business, so Claude's door runs them at once — for any connection that may
 * write, also without nexus.run, in the watch week and during a Pause. Its ceiling is ask (offered or not); off, it is
 * refused. Capped: no start while a run started in the last 2 hours is open, RUNS_PER_DAY runs and
 * DANGER_NOTICES_PER_DAY danger notices a day; one e-mail a day (taken atomically); every figure is Nexus's, and Claude's
 * words carry no number next to a metric and no link. Reversibility partial: a withdraw — a request a person approves —
 * takes the bell notice back and marks the run withdrawn; a sent e-mail stays sent.
 */
import { z } from 'zod'
import { FEATURES as F, FIELDS } from '@nexus/shared/permissions'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import prisma from '../../../db.js'
import {
  approvalCounts,
  businessName,
  dayCounts,
  emailPlan,
  FATE_WORDS,
  fateOf,
  namedApprovals,
  newRunRefusal,
  noticeRun,
  noticeSeverity,
  operatorDay,
  outputOf,
  recordFinish,
  recordStart,
  RUN_STATUS_WORDS,
  runById,
  runsSince,
  runStateOf,
  sendRunEmail,
  startFacts,
  startRequestOf,
  storeRunOutput,
  withdrawRun,
  type EmailOutcome,
  type NamedApproval,
  type NoticeSeverity,
  type RunOutput,
  type RunState,
  type RunStatus,
  type StartFacts,
} from '../ads-manager-run.service.js'
import { DANGER_NOTICES_PER_DAY, knownTimeZone, REPORT_TIME, RUNS_PER_DAY } from '../ads-manager-constants.js'
import { readExpectedReport, writeExpectedReport, type ExpectedReport } from '../ads-manager-watchdog.service.js'
import { verdictMeaning, watchModeOn, watchWeek, watchWeekSummary, type WatchWeek } from '../ads-watch-week.service.js'
import { logger } from '../../../utils/logger.js'
import type { AgentTool, ToolContext, ToolResult, ToolUndo } from '../tool-types.js'
import type { RuleCheck } from '@nexus/shared/approval-queue'
import { SEES_ALL } from '../../advertising/ads-report-rights.js'
import { amazonOverview } from './ads-read.tools.js'

const TOOL = 'report-ads-run'
const OPS = ['start', 'finish', 'fail', 'withdraw'] as const
type Op = (typeof OPS)[number]
const MAX_IDS = 100
const DAYS = 7

const lower = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : value)
const ID = z.string().trim().min(1).max(64)
const sentence = (max: number) => z.string().trim().min(1).max(max)

/**
 * Nexus states every figure of a report itself, so Claude's words cannot misstate one: a number next to a money or a
 * metric word or symbol is refused — €12, 12 €, 12.50 EUR, "spent 12 euros", "45 cents", 31%, "ACoS 31", "ACoS above
 * 40 %", "spend 1,200", "3 orders" — with up to two linking words between ("ACoS was 31", "spend of about 1,200").
 * A count of other things ("3 campaigns", "2 wait", "bids on 2 terms") is words. So is no link: a URL or a domain is refused.
 */
const METRIC = '(?:euros?|eur|usd|gbp|sek|pln|chf|dollars?|pounds?|cents?|percent|per ?cent|pct|acos|tacos|roas|cpc|cpm|ctr|cvr|'
  + 'spend|spends|spent|spending|sales|sale|sold|revenue|turnover|profit|margins?|budgets?|bids?|clicks?|orders?|impressions?|costs?)'
const NUMBER = "\\d[\\d.,']*"
const LINK = '(?:\\s*[:=~≈-]?\\s*(?:(?:of|at|to|is|was|were|now|by|from|about|around|over|under|above|below|near|hit|reached|only|just)\\s+){0,2})'
const FIGURE = new RegExp(
  `[€$£¥]\\s?\\d|\\d\\s?[€$£¥%]|\\b${METRIC}\\b${LINK}${NUMBER}|${NUMBER}\\s*[km]?\\s*\\b${METRIC}\\b`,
  'i',
)
const LINK_URL = /\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|it|de|fr|es|uk|eu|co|app|ai|shop|store|link|ly)\b/i

const INPUT = z.object({
  op: z.preprocess(lower, z.enum(OPS))
    .describe('start when the run begins; finish when it ends; fail when it cannot finish (say why in problems); withdraw is what undo sends (with runId)'),
  runId: ID.optional()
    .describe('finish, fail, withdraw: the approvalId the start request of this run answered with (omit for a run whose start was never sent)'),
  markets: z.array(z.object({
    market: z.string().trim().toUpperCase().min(2).max(20).describe('an Amazon market code of this business (business-overview lists them: IT, DE …)'),
    lines: z.array(sentence(300)).max(5).default([])
      .describe('up to 5 short lines in plain words: what the run saw and did in this market. No amounts or percentages: Nexus adds the market\'s figures itself'),
  })).max(20).optional().describe('finish, fail: one entry per market the run looked at'),
  ranByRule: z.array(ID).max(MAX_IDS).optional().describe('finish, fail: the approval ids of this run\'s changes that the business let run by its rule'),
  waiting: z.array(ID).max(MAX_IDS).optional().describe('finish, fail: the approval ids of this run\'s changes that wait for a person (the change plan)'),
  wouldDo: z.array(ID).max(MAX_IDS).optional().describe('finish, fail: the approval ids of this run\'s changes asked at watch (what it would have done; Nexus recorded each verdict)'),
  problems: z.array(sentence(300)).max(10).optional()
    .describe('finish, fail: what the Owner must know (a refusal, data too old, a tool missing), in plain words without amounts; any problem makes the notice a danger notice'),
  nextFocus: sentence(500).optional().describe('finish, fail: what the next run looks at first, in plain words without amounts'),
  email: z.boolean().optional().describe('finish, fail: false sends no e-mail with this report (default: the day\'s one e-mail goes if none went yet)'),
})
type Args = z.infer<typeof INPUT>

// ── Each market's figures (Nexus's own) ────────────────────────────────────────────────────────────

interface Period { spendCents: number; salesCents: number; orders: number; clicks: number; acos: number | null }
export interface MarketFigures {
  market: string
  currency: string | null
  dataAsOf: string | null
  /** The newest day of data (Amazon restates the last 3 days for up to 72 hours: `provisional`). */
  lastDay: (Period & { date: string; provisional: boolean }) | null
  last7Days: Period & { from: string; to: string }
  previous7Days: Period & { from: string | null; to: string | null }
  campaigns: { total: number; enabled: number }
}

const ratio = (top: number, bottom: number) => (bottom > 0 ? top / bottom : null)
const period = (t: { spendCents: number; salesCents: number; orders: number; clicks: number }): Period => ({
  spendCents: t.spendCents, salesCents: t.salesCents, orders: t.orders, clicks: t.clicks, acos: ratio(t.spendCents, t.salesCents),
})

/** Every Amazon market's figures for the last 7 complete days, the 7 before, and the newest day — as ads-overview reads them. */
async function marketFigures(): Promise<Map<string, MarketFigures>> {
  // The run keeps them for the business; who reads the run gets them by their names (spendCents, salesCents, acos: financial-fields.ts).
  const overview = await amazonOverview({ days: DAYS }, SEES_ALL)
  const out = new Map<string, MarketFigures>()
  for (const m of overview.markets) {
    const newest = m.days.find((d) => d.date === m.dataAsOf) ?? m.days.at(-1) ?? null
    out.set(m.market, {
      market: m.market,
      currency: m.currency ?? null,
      dataAsOf: m.dataAsOf,
      lastDay: newest ? { date: newest.date, provisional: newest.provisional, ...period(newest) } : null,
      last7Days: { from: overview.window.from, to: overview.window.to, ...period(m.totals) },
      previous7Days: { from: m.previous.from, to: m.previous.to, ...period(m.previous) },
      campaigns: { total: m.campaigns.total, enabled: m.campaigns.enabled },
    })
  }
  return out
}

const money = (cents: number, currency: string | null) => {
  if (!currency) return (cents / 100).toFixed(2)
  try {
    return new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`
  }
}
const pct = (fraction: number | null) => (fraction == null ? 'no sales' : `${(fraction * 100).toFixed(1)} %`)

/** One market's figures in one line, as the bell and the e-mail say them. */
function figuresLine(f: MarketFigures): string {
  const week = `7 days: ${money(f.last7Days.spendCents, f.currency)} spend, ${money(f.last7Days.salesCents, f.currency)} sales, ACoS ${pct(f.last7Days.acos)} (the 7 before: ${pct(f.previous7Days.acos)})`
  if (!f.lastDay) return `${f.market} — ${week}`
  const day = `${f.lastDay.date}${f.lastDay.provisional ? ' (may still change)' : ''}: ${money(f.lastDay.spendCents, f.currency)} spend, ${money(f.lastDay.salesCents, f.currency)} sales, ${f.lastDay.orders} orders`
  return `${f.market} — ${day}; ${week}`
}

// ── The plan of one call (the dry run, and again at execute) ──────────────────────────────────────

type Refusal = { ok: false; error: string }
interface MarketReport { market: string; lines: string[]; figures: MarketFigures | null }
interface ReportPlan {
  op: 'finish' | 'fail'
  runId: string | null
  startRecorded: boolean
  started: Started | null
  markets: MarketReport[]
  approvals: NamedApproval[]
  counts: ReturnType<typeof approvalCounts>
  problems: string[]
  nextFocus: string | null
  danger: boolean
  /** danger, but a warning past the day's cap of danger notices (DANGER_NOTICES_PER_DAY); info without a problem. */
  severity: NoticeSeverity
  title: string
  email: { send: boolean; recipients: number; why: string | null }
  /** ADS AUTONOMY — auto-undo's (A19) one line: what it judged and did in the last 24 hours, at its level; null when unread. */
  autoUndo: string | null
}

/** ADS AUTONOMY — auto-undo's line for the report, counts only (no amounts); one that cannot be read holds nothing back. */
async function autoUndoLine(now: Date): Promise<string | null> {
  try {
    const { autoUndoLevel, judgementTally, autoUndoReportLine } = await import('../../advertising/ads-auto-undo.service.js')
    const [{ level }, tally] = await Promise.all([autoUndoLevel(), judgementTally(new Date(now.getTime() - 86_400_000))])
    return autoUndoReportLine(level, tally)
  } catch (error) {
    logger.warn('[ads-manager-run] the auto-undo line could not be read', { error: String(error).slice(0, 140) })
    return null
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function wordsRefusal(a: Args): string | null {
  const texts = [
    ...(a.markets ?? []).flatMap((m) => m.lines.map((line) => ({ where: `markets ${m.market}`, line }))),
    ...(a.problems ?? []).map((line) => ({ where: 'problems', line })),
    ...(a.nextFocus ? [{ where: 'nextFocus', line: a.nextFocus }] : []),
  ]
  const hit = texts.find((t) => FIGURE.test(t.line) || LINK_URL.test(t.line))
  if (!hit) return null
  return LINK_URL.test(hit.line)
    ? `${hit.where}: "${hit.line.slice(0, 80)}" holds a link. A report is words only; Nexus links what it names itself. Nothing was recorded.`
    : `${hit.where}: "${hit.line.slice(0, 80)}" states an amount or a percentage (a number next to a money or metric word). Nexus adds every figure of a report itself; write the line in words and leave the numbers out. Nothing was recorded.`
}

/** The run a finish, fail or withdraw names, in this business; a refusal when it is not found or already over. */
/** What the start of a run recorded, as a person approving its end reads it. */
interface Started { at: string; mode: string | null; markets: string[] }
type FoundRun = { runId: string; status: RunStatus | null; startRecorded: boolean; started: Started | null }

async function runOf(runId: string, op: Op): Promise<FoundRun | Refusal> {
  const row = await runById(runId)
  if (!row) {
    const start = op === 'withdraw' ? null : await startRequestOf(runId)
    if (!start) return { ok: false, error: `Run ${runId} not found in this business: pass the approvalId the start request of this run answered with, or omit runId. Nothing was queued.` }
    return { runId, status: null, startRecorded: false, started: null }
  }
  const facts = (row.input as { start?: Partial<StartFacts> } | null)?.start
  const started: Started = {
    at: row.createdAt.toISOString(),
    mode: typeof facts?.mode === 'string' ? facts.mode : null,
    markets: Array.isArray(facts?.markets) ? facts.markets.map((m) => String(m?.market)) : [],
  }
  const status = row.status as RunStatus
  if (op !== 'withdraw' && status !== 'running') return { ok: false, error: `Run ${runId} already ${RUN_STATUS_WORDS[status] ?? status}: a run reports its end once. Nothing was queued.` }
  if (op === 'withdraw' && status === 'cancelled') return { ok: false, error: `Run ${runId} is already withdrawn. Nothing was queued.` }
  return { runId, status, startRecorded: true, started }
}

async function planReport(a: Args, now = new Date()): Promise<ReportPlan | Refusal> {
  const op = a.op as 'finish' | 'fail'
  const words = wordsRefusal(a)
  if (words) return { ok: false, error: words }
  const found = a.runId ? await runOf(a.runId, op) : null
  if (found && 'ok' in found) return found
  const run = found as Exclude<typeof found, Refusal>
  const counts = await dayCounts(now)
  // A report without a start is a new run: it counts against the day's runs.
  const capped = run ? null : newRunRefusal(counts, 'report')
  if (capped) return { ok: false, error: capped }
  const named = new Set<string>()
  for (const m of a.markets ?? []) {
    if (named.has(m.market)) return { ok: false, error: `markets: ${m.market} is named twice; give each market one entry. Nothing was queued.` }
    named.add(m.market)
  }
  const [figures, approvals, autoUndo] = await Promise.all([
    named.size ? marketFigures() : Promise.resolve(new Map<string, MarketFigures>()),
    namedApprovals({ ranByRule: a.ranByRule ?? [], waiting: a.waiting ?? [], wouldDo: a.wouldDo ?? [] }),
    autoUndoLine(now),
  ])
  const unknown = [...named].filter((m) => !figures.has(m))
  if (unknown.length) {
    const own = [...figures.keys()].sort()
    return { ok: false, error: `Amazon market ${unknown.join(', ')} not found in this business (${own.length ? `its Amazon ad markets: ${own.join(', ')}` : 'it has no Amazon campaign'}). Nothing was queued.` }
  }
  if (approvals.missing.length) {
    return { ok: false, error: `Approval ${approvals.missing.slice(0, 5).join(', ')} not found in this business: name only the approval ids this run's own requests answered with. Nothing was queued.` }
  }
  const tally = approvalCounts(approvals.items)
  const problems = a.problems ?? []
  const danger = op === 'fail' || problems.length > 0
  const head = op === 'fail' ? 'Claude ads run failed' : 'Claude ads run'
  const title = [
    head,
    ...(problems.length ? [plural(problems.length, 'problem')] : []),
    `${tally.ranByRule} ran by rule`,
    `${tally.waitingForYou} wait for you`,
  ].join(' · ')
  return {
    op,
    runId: run?.runId ?? null,
    startRecorded: run?.startRecorded ?? false,
    started: run?.started ?? null,
    markets: (a.markets ?? []).map((m) => ({ market: m.market, lines: m.lines, figures: figures.get(m.market) ?? null })),
    approvals: approvals.items,
    counts: tally,
    problems,
    nextFocus: a.nextFocus ?? null,
    danger,
    severity: noticeSeverity(danger, counts),
    title,
    email: await emailPlan(a.email !== false, now),
    autoUndo,
  }
}

function reportPreview(p: ReportPlan) {
  const mismatches = p.approvals.filter((a) => a.mismatch).map((a) => `${a.approvalId}: ${a.mismatch}`)
  const notice = `one ${p.severity} notice to the business's bell${p.danger && p.severity !== 'danger' ? ` (a warning: the day had ${DANGER_NOTICES_PER_DAY} danger notices already)` : ''}`
  const mail = p.email.send ? `the day's e-mail to ${plural(p.email.recipients, 'recipient')}` : `no e-mail (${p.email.why})`
  return {
    action: TOOL,
    op: p.op,
    summary: `Reports the daily Claude ads run${p.op === 'fail' ? ' as failed' : ''}: ${p.counts.ranByRule} ran by rule, `
      + `${p.counts.waitingForYou} wait for you${p.problems.length ? `, ${plural(p.problems.length, 'problem')}` : ''}. Sends ${notice} and ${mail}. Nexus only.`,
    // MATERIAL_PREVIEW_FIELDS: the run, and whether it is over — another report of it since makes this a different one.
    run: { runId: p.runId, finished: false },
    startRecorded: p.startRecorded,
    started: p.started,
    markets: p.markets,
    approvals: p.approvals,
    counts: p.counts,
    problems: p.problems,
    nextFocus: p.nextFocus,
    notice: { severity: p.severity, title: p.title },
    email: p.email,
    ...(p.autoUndo ? { autoUndo: p.autoUndo } : {}),
    totals: { markets: p.markets.length, ranByRule: p.counts.ranByRule, waitingForYou: p.counts.waitingForYou, wouldHaveRun: p.counts.wouldHaveRun, problems: p.problems.length },
    ...(mismatches.length ? { warnings: mismatches.slice(0, 10) } : {}),
  }
}

// ── The notice and the e-mail ──────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** The bell's text: with each market's figures for those who may see the ad money, without them (`money` false) for the rest. */
function noticeBody(p: ReportPlan, money: boolean): string {
  const parts = [
    ...p.problems.slice(0, 3).map((problem) => `Problem: ${problem}`),
    ...p.markets.map((m) => (m.figures && money ? figuresLine(m.figures) : m.market)),
    ...(!money && p.markets.some((m) => m.figures) ? ['The figures are shown to people who may see the ad spend.'] : []),
    ...(p.nextFocus ? [`Next: ${p.nextFocus}`] : []),
  ]
  const body = parts.join('\n')
  return body.length > 1000 ? `${body.slice(0, 999)}…` : body
}

/** The Approvals page of one request (mcp-tool-call.ts approvalsPageUrl), or null when Nexus has no public origin set. */
async function approvalLink(workspaceId: string, approvalId: string): Promise<string | null> {
  try {
    const { approvalsPageUrl } = await import('../../mcp/mcp-tool-call.js')
    return approvalsPageUrl(workspaceId, approvalId)
  } catch {
    return null
  }
}

/**
 * W4-5 — the watch-week table for the day's e-mail, only while watch mode is on (null otherwise). A comparison that
 * cannot be read never holds the e-mail back: it says so in one line.
 */
async function watchSection(now: Date): Promise<{ html: string; text: string } | null> {
  try {
    if (!(await watchModeOn(now))) return null
    return watchWeekSummary(await watchWeek({ days: DAYS, now }))
  } catch (error) {
    logger.warn('[ads-manager-run] the watch-week comparison could not be read for the e-mail', { error: String(error).slice(0, 140) })
    const text = 'Watch week: the comparison could not be read for this e-mail; ads-manager-runs has it.'
    return { html: `<p style="margin:16px 0 0;color:#5b6573;font-size:13px">${esc(text)}</p>`, text }
  }
}

async function renderEmail(p: ReportPlan, business: string | null, runId: string, now: Date, watch: { html: string; text: string } | null = null) {
  const workspaceId = workspaceIdForQuery()
  const subject = `Claude ads${business ? ` · ${business}` : ''} — ${p.counts.ranByRule} ran, ${p.counts.waitingForYou} wait for you${p.problems.length ? ` · ${plural(p.problems.length, 'problem')}` : ''}`
  const links = new Map<string, string | null>()
  for (const a of p.approvals) links.set(a.approvalId, await approvalLink(workspaceId, a.approvalId))
  const item = (a: NamedApproval) => {
    const link = links.get(a.approvalId)
    const name = esc(a.title ?? a.tool)
    const watch = a.watch ? ` — at watch: ${a.watch.wouldRun ? 'would have run by rule' : `would not have run (${esc(a.watch.why ?? 'held')})`}` : ''
    return `<li>${link ? `<a href="${esc(link)}">${name}</a>` : name} — ${esc(FATE_WORDS[a.fate])}${watch}</li>`
  }
  const group = (heading: string, rows: NamedApproval[]) => (rows.length ? `<h3 style="margin:16px 0 4px;font-size:14px">${heading}</h3><ul style="margin:0;padding-left:18px">${rows.map(item).join('')}</ul>` : '')
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#1c2530;max-width:680px">
  <h2 style="margin:0 0 2px;font-size:17px">Claude ads run — ${esc(operatorDay(now))}</h2>
  <p style="margin:0 0 14px;color:#5b6573;font-size:13px">${p.counts.ranByRule} ran by rule · ${p.counts.waitingForYou} wait for you${p.counts.wouldHaveRun ? ` · ${p.counts.wouldHaveRun} would have run (watch)` : ''}</p>
  ${p.problems.length || p.op === 'fail' ? `<div style="padding:12px 14px;border-left:3px solid #a3342b;background:#fdf6f5;margin:0 0 16px">
    <b>${p.op === 'fail' ? 'The run reported a failure.' : `${plural(p.problems.length, 'problem')} to look at.`}</b>
    ${p.problems.map((problem) => `<div style="margin-top:3px">${esc(problem)}</div>`).join('')}
  </div>` : ''}
  ${p.markets.map((m) => `<h3 style="margin:16px 0 4px;font-size:14px">${esc(m.market)}</h3>
  ${m.figures ? `<p style="margin:0 0 4px;color:#5b6573;font-size:13px">${esc(figuresLine(m.figures))}</p>` : ''}
  ${m.lines.length ? `<ul style="margin:0;padding-left:18px">${m.lines.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>` : ''}`).join('')}
  ${group('Ran by rule', p.approvals.filter((a) => a.byRule))}
  ${group('Waits for you', p.approvals.filter((a) => a.fate === 'waiting' || a.fate === 'handed_back'))}
  ${group('Decided by a person', p.approvals.filter((a) => !a.byRule && (a.fate === 'ran' || a.fate === 'approved')))}
  ${group('Not run', p.approvals.filter((a) => !['ran', 'approved', 'waiting', 'handed_back'].includes(a.fate)))}
  ${watch?.html ?? ''}
  ${p.autoUndo ? `<p style="margin:16px 0 0;color:#5b6573;font-size:13px">${esc(p.autoUndo)}</p>` : ''}
  ${p.nextFocus ? `<p style="margin:16px 0 0"><b>Next:</b> ${esc(p.nextFocus)}</p>` : ''}
  <p style="margin:20px 0 0;color:#8a93a1;font-size:12px">Run ${esc(runId)}. Every figure here is Nexus's own, read when the report was made; the words are Claude's.</p>
</div>`
  const text = [
    subject,
    ...p.problems.map((problem) => `Problem: ${problem}`),
    ...p.markets.flatMap((m) => [m.figures ? figuresLine(m.figures) : m.market, ...m.lines.map((line) => `  - ${line}`)]),
    ...p.approvals.map((a) => `${a.title ?? a.tool} (${a.approvalId}): ${FATE_WORDS[a.fate]}`),
    ...(watch ? [watch.text] : []),
    ...(p.autoUndo ? [p.autoUndo] : []),
    ...(p.nextFocus ? [`Next: ${p.nextFocus}`] : []),
  ].join('\n')
  return { subject, html, text }
}

// ── report-ads-run ─────────────────────────────────────────────────────────────────────────────────

const START_NEXT = 'Pass the runId of this answer to finish (or fail) when the run ends.'

async function startPreview() {
  const facts = await startFacts()
  return {
    action: TOOL,
    op: 'start' as const,
    summary: `Records that the daily Claude ads run began (mode: ${facts.mode}). Nexus only; no notice, no e-mail; the answer gives the runId.`,
    run: null,
    mode: facts.mode,
    facts,
    next: START_NEXT,
  }
}

async function withdrawPreview(runId: string | undefined): Promise<{ ok: true; preview: unknown } | Refusal> {
  if (!runId) return { ok: false, error: 'withdraw needs runId: the run whose report to take back. Nothing was queued.' }
  const run = await runOf(runId, 'withdraw')
  if ('ok' in run) return run
  return {
    ok: true,
    preview: {
      action: TOOL,
      op: 'withdraw',
      summary: `Takes back the bell notice of run ${runId} and marks the run withdrawn. An e-mail already sent stays in the inbox. Nexus only.`,
      run: { runId, finished: run.status !== 'running' },
    },
  }
}

/** A start may record a new run now, or why not: one is still open, or the day's runs are used up. */
async function startRefusal(): Promise<Refusal | null> {
  const refusal = newRunRefusal(await dayCounts(), 'start')
  return refusal ? { ok: false, error: refusal } : null
}

/**
 * The dry run of one call. `journal`: start, finish and fail are journal entries (AgentTool.journal: Claude's door runs
 * them at once); a withdraw is not — it takes a report back, so a person approves it.
 */
async function plan(args: Record<string, unknown>): Promise<{ ok: true; preview: unknown; journal: boolean } | Refusal> {
  const a = args as Args
  if (a.op === 'start') {
    if (a.runId) return { ok: false, error: 'start takes no runId: the answer gives the new run its runId. Nothing was recorded.' }
    const refused = await startRefusal()
    if (refused) return refused
    return { ok: true, preview: await startPreview(), journal: true }
  }
  if (a.op === 'withdraw') {
    const withdraw = await withdrawPreview(a.runId)
    return withdraw.ok === false ? withdraw : { ...withdraw, journal: false }
  }
  const report = await planReport(a)
  if ('ok' in report) return report
  return { ok: true, preview: reportPreview(report), journal: true }
}

/**
 * C2 — undo: the report's bell notice taken back and the run marked withdrawn (op withdraw). undo-change reads an
 * AgentChange, which only an approved run of this tool leaves: a withdraw a person approved (its undo is refused: a
 * withdrawn report is not sent again), or a report a business's own tool policy made wait for a person. Its request is
 * a withdraw, which waits for a person like any withdraw.
 */
export const REPORT_UNDO: ToolUndo = {
  async current(change) {
    return runStateOf((change.after as RunState).runId)
  },
  request(change) {
    const after = (change.after ?? {}) as Partial<RunState>
    if (!after.runId) return { refusal: 'This change names no run.' }
    if (after.withdrawn || after.status === 'cancelled') return { refusal: 'This put a report back already: a withdrawn report is not sent again.' }
    return { tool: TOOL, args: { op: 'withdraw', runId: after.runId } }
  },
}

async function execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const a = args as Args
  const userId = ctx.userId ?? null
  if (a.op === 'start') {
    const refused = await startRefusal()
    if (refused) return refused
    const facts = await startFacts()
    // A journal runs at once (no approval: a fresh runId); a business whose own policy made it wait keeps the approvalId.
    const started = await recordStart(ctx.approvalId ?? null, facts, userId)
    return {
      ok: true,
      data: { runId: started.runId, status: 'running', recorded: started.created, mode: facts.mode, facts, next: START_NEXT },
      change: { before: { runId: started.runId, status: null, withdrawn: false } satisfies RunState, after: await runStateOf(started.runId) },
    }
  }
  if (a.op === 'withdraw') {
    const checked = await withdrawPreview(a.runId)
    if (checked.ok === false) return checked
    const before = await runStateOf(a.runId!)
    const withdrawn = await withdrawRun(a.runId!)
    return { ok: true, data: { runId: a.runId, status: 'cancelled', noticesRemoved: withdrawn.noticesRemoved }, change: { before, after: await runStateOf(a.runId!) } }
  }
  const now = new Date()
  const report = await planReport(a, now)
  if ('ok' in report) return report
  const output: RunOutput = {
    v: 1,
    op: report.op,
    reportedAt: now.toISOString(),
    markets: report.markets,
    approvals: report.approvals,
    counts: report.counts,
    problems: report.problems,
    nextFocus: report.nextFocus,
  }
  // On record first: a notice or an e-mail that fails never loses the run.
  const recorded = await recordFinish(report.runId, report.op, output, userId)
  const notice = await noticeRun({
    runId: recorded.runId, op: report.op, severity: report.severity, title: report.title,
    body: noticeBody(report, true), plainBody: noticeBody(report, false), waiting: report.counts.waitingForYou,
  })
  const email: EmailOutcome = report.email.send
    ? await sendRunEmail(await renderEmail(report, await businessName(workspaceIdForQuery()), recorded.runId, now, await watchSection(now)), now)
    : { status: 'skipped', on: null, recipients: report.email.recipients, why: report.email.why }
  await storeRunOutput(recorded.runId, { ...output, notice, email })
  return {
    ok: true,
    data: { runId: recorded.runId, status: report.op === 'finish' ? 'done' : 'failed', started: report.started, counts: report.counts, notice, email },
    change: { before: { runId: recorded.runId, status: recorded.before, withdrawn: false } satisfies RunState, after: await runStateOf(recorded.runId) },
  }
}

const reportAdsRun: AgentTool = {
  name: TOOL,
  title: 'Report the daily ads run',
  category: 'advertising',
  description:
    'Report the daily Claude ads run to Nexus: the scheduled run\'s own record, Nexus only (nothing reaches Amazon). '
    + 'start, finish and fail are journal entries, not changes of the business, so they need no approval: they run at '
    + 'once, also on a connection without "run by rule" and during a Pause (no product, listing, price, stock, ad or '
    + 'order changes). op start when the run begins: Nexus records it and answers with the runId and what the business '
    + 'set — the run\'s mode (paused, act, watch or ask), each ad tool\'s level, the Pause, the daily cap and each '
    + 'market\'s strategy version. A start is refused while a run that started in the last 2 hours is still open, and '
    + `after ${RUNS_PER_DAY} runs in a day. op finish (or fail) when the run ends, with that runId: per market up to 5 lines `
    + 'in plain words — no amounts, percentages or numbers next to a metric (spend, sales, ACoS, bids, clicks, orders …) '
    + 'and no links; Nexus adds each market\'s figures itself from the read ads-overview answers from — the approval ids '
    + 'this run asked for (ranByRule, waiting, wouldDo), problems and the next focus. Nexus reads what each approval '
    + 'became and states the counts itself, sends one notice to the business\'s bell (a danger notice when there is a '
    + `problem or the run failed, at most ${DANGER_NOTICES_PER_DAY} a day) and at most one e-mail a day (to the Monday ads `
    + 'digest\'s recipients, else to this business\'s own people who may see its ad money). op withdraw asks to take a '
    + 'report\'s bell notice back and mark the run withdrawn: a person approves it in Nexus; an e-mail already sent stays '
    + 'in the inbox.',
  surfaces: ['mcp'],
  input: INPUT,
  requires: [F.adsView, FIELDS.financialsAdspendView],
  riskTier: 'low',
  readOnly: false,
  openWorld: false,
  // W4-1 — Claude's own record, no change of the business: start, finish and fail run at once (AgentTool.journal); a
  // withdraw waits for a person. Offered or not (ask).
  journal: true,
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  undo: REPORT_UNDO,
  async handler(args): Promise<ToolResult> {
    const planned = await plan(args)
    if (planned.ok === false) return planned
    return { ok: true, preview: planned.preview, ...(planned.journal ? { journal: true as const } : {}) }
  },
  execute,
}

// ── ads-manager-runs ───────────────────────────────────────────────────────────────────────────────

/** W4-5 — the comparison, or one sentence when it cannot be read now (the run history still answers). */
async function watchWeekOrNote(days: number): Promise<WatchWeek | { unavailable: string }> {
  try {
    return await watchWeek({ days })
  } catch (error) {
    logger.warn('[ads-manager-runs] the watch-week comparison could not be read', { error: String(error).slice(0, 140) })
    return { unavailable: 'Nexus could not read the watch-week comparison just now; the run history above is complete.' }
  }
}

const adsManagerRuns: AgentTool = {
  name: 'ads-manager-runs',
  title: 'Daily ads runs',
  category: 'insights',
  riskTier: 'low',
  readOnly: true,
  requires: [F.adsView],
  input: z.object({
    days: z.coerce.number().int().min(1).max(30).default(DAYS).describe(`the runs of the last N days (default ${DAYS}, max 30)`),
  }),
  description:
    'The daily Claude ads runs of the last days (report-ads-run), newest first: each run\'s status (started, finished, '
    + 'reported a failure, withdrawn) and mode, per market the run\'s lines and the figures Nexus stated, each approval '
    + 'the run named with what it is now (ran, approved, waits for a person, declined, expired …) and what it was when '
    + 'reported, the problems, the next focus, and whether the bell notice and the e-mail went. A run that started and '
    + 'never reported its end shows as started. watchWeek (W4-5): every ad change asked at watch in the same days — the '
    + 'entity, the action, the value it would have set, the verdict (would have run by rule, or would have waited and '
    + 'why) and what a person did with the request; then, over the next 72 hours, what happened to the entity (an engine '
    + 'moved it the same way, the opposite way or otherwise; a person or another request changed it; an engine suggested '
    + 'it), and its spend, sales, clicks, orders and ACoS in the 3 and 7 days after against the days before, next to '
    + 'comparable entities nothing changed — observed, not proof of cause; and a table per kind of ad action (would have '
    + 'run by rule, would have waited, agreed with an engine, conflicted with an engine, held by limits, outcome). '
    + 'Amounts are minor units of each campaign\'s own currency, never converted; a person without the ad-spend money '
    + 'permission gets the same answer without them (a watched request\'s reason as the rule gave it, ruleWhy — in the '
    + 'watch week and on each approval a run named — may state an amount: they read its check\'s words, meaning). Read only.',
  // W4-5 — the value a watched item would have set, a verdict's reason and a suggestion's full key (WATCH_WEEK_MONEY,
  // written out here: a tool file reads no imported constant while it loads). Spend, sales and ACoS are restricted
  // everywhere.
  restrictedFields: {
    wantedFromCents: FIELDS.financialsAdspendView,
    wantedToCents: FIELDS.financialsAdspendView,
    wantedFromPct: FIELDS.financialsAdspendView,
    wantedToPct: FIELDS.financialsAdspendView,
    ruleWhy: FIELDS.financialsAdspendView,
    proposedKey: FIELDS.financialsAdspendView,
  },
  async handler(args): Promise<ToolResult> {
    const days = Number((args as { days: number }).days)
    const since = new Date(Date.now() - days * 86_400_000)
    const rows = await runsSince(since)
    const named = [...new Set(rows.flatMap((row) => (outputOf(row)?.approvals ?? []).map((a) => a.approvalId)))]
    const now = named.length
      ? await prisma.agentApproval.findMany({ where: { id: { in: named } }, select: { id: true, status: true, reason: true, ruleVerdict: true } })
      : []
    const fateNow = new Map(now.map((row) => [row.id, fateOf(row)]))
    const checkOf = new Map(now.map((row) => [row.id, ((row.ruleVerdict as { check?: RuleCheck | null } | null)?.check ?? null)]))
    const tally: Record<string, number> = {}
    const runs = rows.map((row) => {
      const out = outputOf(row)
      const start = (row.input as { start?: StartFacts } | null)?.start ?? null
      const approvals = (out?.approvals ?? []).map((a) => {
        const fate = fateNow.get(a.approvalId) ?? 'other'
        tally[fate] = (tally[fate] ?? 0) + 1
        // W4-5 — a watched request's reason as the rule wrote it may state an amount (a limit's): it sits under the
        // money key ruleWhy, as in the watch week; everyone reads it in its check's words (meaning).
        const check = checkOf.get(a.approvalId) ?? null
        const watch = a.watch ? { wouldRun: a.watch.wouldRun, check, meaning: verdictMeaning({ wouldRun: a.watch.wouldRun, check }), ruleWhy: a.watch.why } : null
        return { approvalId: a.approvalId, listedAs: a.listedAs, tool: a.tool, title: a.title, fate, meaning: FATE_WORDS[fate], whenReported: a.fate, byRule: a.byRule, watch }
      })
      const status = row.status as RunStatus
      return {
        runId: row.id,
        status,
        meaning: RUN_STATUS_WORDS[status] ?? row.status,
        startedAt: row.createdAt.toISOString(),
        endedAt: row.endedAt?.toISOString() ?? null,
        mode: start?.mode ?? null,
        strategyVersions: start?.markets ?? null,
        markets: (out?.markets ?? []) as MarketReport[],
        counts: out?.counts ?? null,
        approvals,
        problems: out?.problems ?? [],
        nextFocus: out?.nextFocus ?? null,
        notice: out?.notice ?? null,
        email: out?.email ?? null,
        ...(out?.withdrawnAt ? { withdrawnAt: out.withdrawnAt } : {}),
      }
    })
    return {
      ok: true,
      data: {
        window: { days },
        runs,
        total: runs.length,
        unfinished: runs.filter((r) => r.status === 'running').length,
        fatesNow: tally,
        // W4-2 — by when the watchdog expects the day's report (null: the missing-report check is off).
        expectedReport: await expectedNow(),
        // W4-5 — each watched ad step against what then happened to its entity.
        watchWeek: await watchWeekOrNote(days),
        ...(runs.length ? {} : { empty: `No daily Claude ads run reported in the last ${days} days.` }),
      },
    }
  },
}

// ── set-ads-report-time (W4-2) ─────────────────────────────────────────────────────────────────────

const REPORT_TIME_TOOL = 'set-ads-report-time'

async function expectedNow(): Promise<ExpectedReport | null> {
  const now = await readExpectedReport()
  return now ? { time: now.time, timeZone: now.timeZone } : null
}

const words = (e: ExpectedReport | null) => (e ? `${e.time} (${e.timeZone})` : 'off')

async function planReportTime(args: Record<string, unknown>) {
  const a = args as { time: string | null; timeZone?: string }
  const timeZone = a.time === null ? null : knownTimeZone(a.timeZone ?? 'Europe/Rome')
  if (a.time !== null && !timeZone) return { ok: false as const, error: `timeZone: "${a.timeZone}" is not a time zone Nexus knows (use an IANA name such as Europe/Rome). Nothing was queued.` }
  const to: ExpectedReport | null = a.time === null ? null : { time: a.time, timeZone: timeZone! }
  const from = await expectedNow()
  return { ok: true as const, from, to }
}

/** C2 — undo: the time it replaced, set again (off, when there was none). */
export const REPORT_TIME_UNDO: ToolUndo = {
  async current() {
    return { expected: await expectedNow() }
  },
  request(change) {
    const before = (change.before as { expected: ExpectedReport | null } | null)?.expected ?? null
    return { tool: REPORT_TIME_TOOL, args: before ? { time: before.time, timeZone: before.timeZone } : { time: null } }
  },
}

const setAdsReportTime: AgentTool = {
  name: REPORT_TIME_TOOL,
  title: 'Set the daily report time',
  category: 'advertising',
  description:
    'Set by when the daily Claude ads run reports its end (report-ads-run finish or fail), on the business\'s own clock: '
    + 'a time (HH:MM, 24-hour) and a time zone. Nexus\'s watchdog checks every hour: no report by that time plus 30 '
    + 'minutes sends one danger notice to the bell and one e-mail, to the Monday ads digest\'s recipients or, without '
    + 'them, to this business\'s own people who may see its ads. A run that started and reports no end in 2 hours does '
    + 'too, with or without this time. time null switches the missing-report check off. Nexus only. A person approves it '
    + 'in Nexus (Claude never changes its own watchdog alone); undo sets the time it replaced again.',
  input: z.object({
    time: z.string().trim().regex(REPORT_TIME, 'a time as HH:MM, 24-hour').nullable()
      .describe('HH:MM, 24-hour, by which the day\'s report arrives (e.g. 08:30); null switches the missing-report check off'),
    timeZone: z.string().trim().min(1).max(64).optional().describe('an IANA time zone for the time (default Europe/Rome)'),
  }),
  requires: [F.adsAutomationManage],
  riskTier: 'low',
  requiresApprovalDefault: true,
  readOnly: false,
  openWorld: false,
  reversibility: 'full',
  maxClaudeTrust: 'ask',
  undo: REPORT_TIME_UNDO,
  async handler(args): Promise<ToolResult> {
    const p = await planReportTime(args)
    if (p.ok === false) return p
    return {
      ok: true,
      preview: {
        action: REPORT_TIME_TOOL,
        summary: p.to
          ? `The daily Claude ads run reports by ${words(p.to)}; with no report by 30 minutes later, the watchdog alerts you. Nexus only.`
          : 'Switches the missing-report check of the daily Claude ads run off (a started run with no end still alerts). Nexus only.',
        changes: { 'expected report time': { from: words(p.from), to: words(p.to) } },
      },
    }
  },
  async execute(args, ctx): Promise<ToolResult> {
    const p = await planReportTime(args)
    if (p.ok === false) return p
    await writeExpectedReport(p.to, ctx.userId ?? null)
    return { ok: true, data: { expectedReport: p.to }, change: { before: { expected: p.from }, after: { expected: await expectedNow() } } }
  },
}

export const ADS_MANAGER_TOOLS: AgentTool[] = [reportAdsRun, adsManagerRuns, setAdsReportTime]
