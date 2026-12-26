/**
 * The file of eBay: a CSV with everything. The server reads each line as "set it to this", so a file that comes back whole asks
 * for all of it again; the page sends only the lines that change something, and says so. Pure.
 */
import { count, money, percent } from '../../campaigns/_manager/format'
import type { Change } from './look'
import type { AdsTaxPair } from '@nexus/shared/ads-places'
import { leavesWords, limitsFrom } from '../../_shared/leaves'

export interface EbayDiff { row: number; kind: string; target: string; from: string; to: string; note: string | null; error: string | null; campaign?: string | null; name?: string | null; currency?: string; was?: number | null; will?: number | null; earnsPct?: number | null; earnsPctTax?: AdsTaxPair }
export interface EbayLook { diff: EbayDiff[]; parseErrors: Array<{ row: number; error: string }> }
export interface EbayApplied { row: number; ok: boolean; mode: string; detail: string }

/** The lines as the server counts them: the head is line 1, empty lines do not count. */
export const csvLines = (text: string): string[] => text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim())
/** Pasted lines without their head get it: without it nobody knows which column is which. */
export const HEAD = 'entity,campaign_id,campaign_name,marketplace,strategy,status,listing_id,title,ad_rate_pct,break_even_pct,keyword_id,keyword_text,match_type,bid_eur,daily_budget_eur,action'
/** Excel copies its cells with tabs between them. */
export function pasted(text: string): string {
  const lines = csvLines(text), cells = (l: string) => (l.includes('\t') ? l.split('\t').map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',') : l), all = lines.map(cells)
  return (/^\s*"?entity"?\s*,/i.test(all[0] ?? '') ? all : [HEAD, ...all]).join('\n')
}

export type EbayFlag = 'limit' | 'end' | 'bad'
export interface EbayLine { row: number; name: string; change: Change; goes: 'goes' | 'limit' | 'bad'; end: boolean; budget: { currency: string | null; from: number; to: number } | null; says: string }
const KIND: Readonly<Record<string, string>> = { AD_RATE: 'Rate', AD_ADD: 'New in the campaign', AD_REMOVE: 'Out of the campaign', KEYWORD_BID: 'Bid', KEYWORD_STATUS: 'On or off', CAMPAIGN_ACTION: 'On or off', CAMPAIGN_BUDGET: 'Budget a day' }
const STATE: Readonly<Record<string, string>> = { ACTIVE: 'On', RUNNING: 'On', RESUME: 'On', PAUSED: 'Paused', PAUSE: 'Paused', END: 'Ended', ENDED: 'Ended', INACTIVE: 'Off', SCHEDULED: 'Planned', REMOVED: 'Out' }
const stateWords = (v: string) => STATE[v.toUpperCase()] ?? v
const ERROR: ReadonlyArray<[RegExp, string]> = [
  [/unknown campaign_id/, 'Nexus does not know this campaign'], [/no ad for this listing/, 'This listing is not in this campaign. Write “add” to put it in'], [/unknown keyword_id/, 'This keyword is not in this campaign'], [/bid must be/, 'A bid is from 0.02 to 100'], [/ad rate must be|rate is not a number/, 'A rate is from 2% to 100%'],
  [/campaign_id is required/, 'The number of the campaign is missing'], [/needs listing_id/, 'The number of the listing is missing'], [/needs keyword_id/, 'The number of the keyword is missing'], [/unknown entity/, 'The first column is AD, KEYWORD or CAMPAIGN'], [/no data rows/, 'There is no line under the head'],
]
export const errorWords = (e: string): string => ERROR.find(([r]) => r.test(e))?.[1] ?? e
/** The file as it was downloaded has lines without a number to set: they ask for nothing. */
const asksNothing = (e: string) => /needs (ad_rate_pct|bid_eur|action=pause\|resume\|end or daily_budget_eur)/.test(e)

const same = (d: EbayDiff): boolean => (d.kind === 'AD_RATE' || d.kind === 'KEYWORD_BID' || d.kind === 'CAMPAIGN_BUDGET' ? d.was != null && d.will != null && Math.abs(d.was - d.will) < 0.005
  : d.kind === 'KEYWORD_STATUS' || d.kind === 'CAMPAIGN_ACTION' ? stateWords(d.from) === stateWords(d.to) : false)

function lineOf(d: EbayDiff): EbayLine {
  // No sign before an amount whose market is not known.
  const cur = d.currency ?? null, amount = (v: number | null | undefined, unit: 'pct' | 'money') => (v == null ? '–' : unit === 'pct' ? percent(v, 1) : cur ? money(Math.round(v * 100), cur) : v.toFixed(2))
  const rate = d.kind === 'AD_RATE' || d.kind === 'AD_ADD', cash = d.kind === 'KEYWORD_BID' || d.kind === 'CAMPAIGN_BUDGET', now = rate ? amount(d.was, 'pct') : cash ? amount(d.was, 'money') : d.kind === 'AD_REMOVE' ? 'In' : stateWords(d.from || '–'), next = rate ? amount(d.will, 'pct') : cash ? amount(d.will, 'money') : d.kind === 'AD_REMOVE' ? 'Out' : stateWords(d.to)
  const over = !d.error && rate && d.will != null && d.earnsPct != null && d.will > d.earnsPct && !(d.was != null && d.will < d.was), leaves = limitsFrom(d.earnsPct, d.earnsPctTax), ratio = d.was && d.will ? d.will / d.was : 1, end = !d.error && d.kind === 'CAMPAIGN_ACTION' && d.to.toUpperCase() === 'END', says: string[] = []
  if (d.error) says.push(errorWords(d.error))
  else if (over) says.push(leavesWords(leaves!).replace(/\.$/, ''))
  // The server lets a rate through that goes down, also while it is still over.
  else if (rate && d.will != null && d.earnsPct != null && d.will > d.earnsPct) says.push(`Lower than now, and still over: ${leavesWords(leaves!).replace(/^A/, 'a').replace(/\.$/, '')}`)
  else if (rate && d.earnsPct == null) says.push('Nexus does not know what it earns')
  if (!d.error && end) says.push('For ever: eBay cannot start it again')
  if (!d.error && d.kind === 'CAMPAIGN_BUDGET') says.push(/not a CPC/.test(d.note ?? '') ? 'This campaign has no budget at eBay: eBay will refuse it' : 'eBay takes 15 budget changes a day')
  if (!d.error && d.kind === 'AD_ADD' && d.note) says.push('It is in already: only its rate changes')
  return { row: d.row, name: d.name || d.campaign || d.target, change: { field: d.kind, words: KIND[d.kind] ?? d.kind, now, next, big: over || Math.abs(ratio - 1) > 0.5 }, goes: d.error ? 'bad' : over ? 'limit' : 'goes', end, budget: !d.error && d.kind === 'CAMPAIGN_BUDGET' && d.was != null && d.will != null ? { currency: cur, from: d.was, to: d.will } : null, says: says.join('. ') }
}
export interface EbayRead { lines: EbayLine[]; /** Lines that ask for what is there already. */ same: number }
export function readLook(l: EbayLook): EbayRead {
  const asks = l.diff.filter((d) => d.error || !same(d)), bad = l.parseErrors.filter((e) => !asksNothing(e.error))
  const lines = [...asks.map(lineOf), ...bad.map((e): EbayLine => ({ row: e.row, name: `Line ${count(e.row)}`, change: { field: 'bad', words: '–', now: '–', next: '–', big: false }, goes: 'bad', end: false, budget: null, says: errorWords(e.error) }))].sort((a, b) => a.row - b.row)
  return { lines, same: l.diff.length - asks.length + l.parseErrors.length - bad.length }
}
export const goesNow = (l: EbayLine, anyway: ReadonlySet<number>): boolean => l.goes === 'goes' || (l.goes === 'limit' && anyway.has(l.row))

/** Only the lines that go, under their head. The server counts them new: `rows` says which line of the file each one is. */
export function toSend(csv: string, lines: readonly EbayLine[], anyway: ReadonlySet<number>): { csv: string; anyway: number[]; rows: number[] } {
  const all = csvLines(csv), rows = lines.filter((l) => goesNow(l, anyway)).map((l) => l.row).filter((r) => all[r - 1] !== undefined)
  return { csv: [all[0] ?? HEAD, ...rows.map((r) => all[r - 1]!)].join('\n'), anyway: rows.flatMap((r, i) => (anyway.has(r) ? [i + 2] : [])), rows }
}
export interface EbayResult { row: number; ok: boolean; try: boolean; says: string }
/** The answers, on the lines of the file. "sandbox": Nexus only tried it, eBay got nothing. */
export const resultsOf = (rows: readonly number[], applied: readonly EbayApplied[]): Map<number, EbayResult> => new Map(applied.flatMap((a): Array<[number, EbayResult]> => { const row = rows[a.row - 2]; return row === undefined ? [] : [[row, { row, ok: a.ok, try: a.ok && a.mode !== 'live', says: a.ok ? '' : errorWords(a.detail) }]] }))

/** "€2.00 more a day", one for each money. */
export function budgetWords(lines: readonly EbayLine[]): string[] {
  const by = new Map<string | null, number>()
  for (const l of lines) if (l.budget) by.set(l.budget.currency, (by.get(l.budget.currency) ?? 0) + l.budget.to - l.budget.from)
  return [...by].filter(([, d]) => Math.abs(d) >= 0.005).map(([cur, d]) => `All budgets together: ${cur ? money(Math.round(Math.abs(d) * 100), cur) : Math.abs(d).toFixed(2)} ${d > 0 ? 'more' : 'less'} a day.`)
}
export function ebayWhat(lines: readonly EbayLine[]): { value: string; hint: string } {
  const by = new Map<string, number>(), n = (k: number, w: string) => `${count(k)} ${w}${k === 1 ? '' : 's'}`, word = (l: EbayLine) => (l.change.field === 'AD_RATE' ? 'rate' : l.change.field === 'KEYWORD_BID' ? 'bid' : l.change.field === 'CAMPAIGN_BUDGET' ? 'budget' : l.change.field === 'AD_ADD' ? 'new listing' : l.change.field === 'AD_REMOVE' ? 'listing out' : l.change.next === 'Paused' ? 'pause' : l.change.next === 'Ended' ? 'end' : l.change.next === 'On' ? 'start' : '')
  for (const l of lines) { const w = word(l); if (w) by.set(w, (by.get(w) ?? 0) + 1) }
  const parts = [...by].sort((a, b) => b[1] - a[1]).map(([w, k]) => (w === 'listing out' ? `${count(k)} out` : n(k, w)))
  return { value: parts[0] ?? '–', hint: parts.slice(1).join(', ') || 'Nothing else' }
}
