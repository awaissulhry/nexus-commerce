/**
 * A file of Amazon before it is sent, and after: the lines in the words of the page, what stands in the yellow box, how many
 * go, and what became of them. The server decides what is sent (`bulk/import/:id/apply`); this file only says it. Pure.
 */
import { normalBackWords } from '../../_shared/normalBack'
import { startsLowWords } from '../../_shared/startsLow'
import { plural } from '../../_today/values'
import { count, money } from '../../campaigns/_manager/format'

// ── what the server says ─────────────────────────────────────────────────────

export interface WireRow { rowIndex: number; entity: string; operation: string; label: string; status: string; diffs: Array<{ field: string; current: string; next: string }>; note?: string; /** New, where a stop is on: it starts low. */ keptForAfterStop?: { bidCents: number; nowCents: number } }
export interface WireLook {
  /** Lines that change something and have no hidden column of Nexus: what changed at Amazon since cannot be seen. */
  noBaseline?: number
  planToken: string
  counts: { total: number; create: number; update: number; archive: number; unchanged: number; conflict: number; unresolved: number; unsupported: number; errorRows: number }
  blastRadius: { archives: number; pauses: number; bidChanges: number; largeBidChanges: number }
  rows: WireRow[]
  leaving: Array<{ rowIndex: number; label: string; from: string; to: string }>
  campaignPauses: number
  budgets: Array<{ currency: string | null; fromCents: number; toCents: number; campaigns: number }>
  money: Record<number, string>
}
/** The most lines one look holds; the numbers above them count all. */
export const MOST_LINES = 2000

// ── one line ─────────────────────────────────────────────────────────────────

export type Flag = 'big' | 'pause' | 'arch' | 'money' | 'type' | 'moved' | 'skip'
/** `goes`: it is sent. `moved`: changed at Amazon since. `type`: it waits for its own yes. `skip`: Nexus cannot send it. */
export type Goes = 'goes' | 'moved' | 'type' | 'skip'
export interface Change { field: string; words: string; now: string; next: string; big: boolean }
export interface Line { row: number; name: string; kind: string; changes: Change[]; goes: Goes; flags: Flag[]; says: string }

const FIELD: Readonly<Record<string, string>> = {
  'Daily budget': 'Budget a day', Bid: 'Bid', 'Ad Group Default Bid': 'Start bid', State: 'On or off', 'Campaign name': 'Name', 'Ad group name': 'Name', 'Portfolio name': 'Name', 'Portfolio ID': 'Portfolio',
  'Bidding strategy': 'Bidding type', 'Budget amount': 'Budget', 'Budget currency code': 'Money', 'Budget policy': 'Kind of budget', 'Budget start date': 'First day', 'Budget end date': 'Last day',
}
const NEW: Readonly<Record<string, string>> = {
  Campaign: 'New campaign', 'Ad group': 'New ad group', Keyword: 'New keyword', 'Negative keyword': 'New blocked word', 'Campaign negative keyword': 'New blocked word, whole campaign',
  'Product targeting': 'New product aimed at', 'Negative product targeting': 'New blocked product', 'Product ad': 'New product shown',
}
const KIND: Readonly<Record<string, string>> = {
  Portfolio: 'Portfolio', Campaign: 'Campaign', 'Ad group': 'Ad group', Keyword: 'Keyword', 'Negative keyword': 'Blocked word', 'Campaign negative keyword': 'Blocked word', 'Product targeting': 'Product aimed at',
  'Negative product targeting': 'Blocked product', 'Product ad': 'Product shown', 'Bidding adjustment': 'Place',
}
const MONEY = new Set(['Daily budget', 'Bid', 'Ad Group Default Bid', 'Budget amount']), BID = new Set(['Bid', 'Ad Group Default Bid'])
const STATE: Readonly<Record<string, string>> = { enabled: 'On', paused: 'Paused', archived: 'Archived' }
export const biddingWords = (v: string): string => (/down only/i.test(v) ? 'Down only' : /up and down/i.test(v) ? 'Up and down' : /fixed/i.test(v) ? 'Fixed' : v || '–')
export const kindWords = (entity: string): string => KIND[entity] ?? entity

/** A value of a cell. An amount without a known money stays a plain number: never a wrong sign before it. */
export function valueWords(field: string, v: string, currency?: string): string {
  if (!v) return '–'
  if (field === 'State') return STATE[v.toLowerCase()] ?? v
  if (field === 'Bidding strategy') return biddingWords(v)
  const n = Number(v)
  return MONEY.has(field) && currency && Number.isFinite(n) ? money(Math.round(n * 100), currency) : v
}
const jump = (now: string, next: string) => { const a = Number(now), b = Number(next); return a > 0 && Number.isFinite(b) ? b / a : null }
const isBig = (r: number | null) => r !== null && Math.abs(r - 1) > 0.5
const jumpWords = (r: number) => (r >= 2 ? `${r >= 10 ? Math.round(r) : Number(r.toFixed(1))} times higher` : r > 1 ? `${Math.round((r - 1) * 100)}% higher` : `${Math.round((1 - r) * 100)}% lower`)

function whySkipped(r: WireRow): string {
  if (r.entity === 'Bidding adjustment') return 'Places by a file are planned. Change them in the Ad Manager'
  if (r.entity === 'Portfolio') return 'Portfolios by a file are planned. Change them in the Ad Manager'
  if (r.entity === 'Campaign' && r.operation === 'Create') return 'A file cannot make a campaign. Use “New campaign”'
  if (r.status === 'UNRESOLVED') return r.operation === 'Create' ? 'Its campaign or ad group is not in Nexus. Send the file with that first' : 'Not found in Nexus: it is gone, or the number in the file was changed'
  return r.note ?? 'Nexus cannot send this kind of line'
}
const oneOf = (r: WireRow, field: string) => r.diffs.find((d) => d.field === field)?.next ?? ''

export function lineOf(r: WireRow, leaving: ReadonlySet<number>, currency?: string): Line {
  const name = r.label || '–', skip = r.status === 'UNRESOLVED' || r.status === 'UNSUPPORTED' || r.status === 'UNCHANGED', flags: Flag[] = [], says: string[] = []
  if (r.operation === 'Create') {
    const bid = oneOf(r, 'Bid') || oneOf(r, 'Ad Group Default Bid'), state = oneOf(r, 'State')
    const next = [oneOf(r, 'Match type').replace(/^negative /i, '').replace(/^./, (x) => x.toUpperCase()), bid && valueWords('Bid', bid, currency), state && state.toLowerCase() !== 'enabled' && valueWords('State', state)].filter(Boolean).join(', ') || 'New'
    return { row: r.rowIndex, name, kind: kindWords(r.entity), changes: [{ field: 'new', words: NEW[r.entity] ?? `New ${r.entity.toLowerCase()}`, now: '–', next, big: false }], goes: skip ? 'skip' : 'goes', flags: skip ? ['skip'] : [], says: skip ? whySkipped(r) : r.keptForAfterStop ? `New. ${startsLowWords(r.keptForAfterStop.nowCents, r.keptForAfterStop.bidCents, currency)}` : 'New. It goes to Amazon at once' }
  }
  const changes = r.diffs.map((d): Change => {
    const ratio = BID.has(d.field) ? jump(d.current, d.next) : null, big = isBig(ratio)
    if (big && r.status !== 'CONFLICT') { flags.push('big'); says.push(`${jumpWords(ratio!)}${ratio! >= 5 ? '. A wrong comma?' : ''}`) }
    if (d.field === 'Daily budget' && r.status !== 'CONFLICT') { flags.push('money'); says.push(Number(d.next) > Number(d.current) ? 'More money' : 'Less money') }
    if (d.field === 'State' && d.next === 'paused') { flags.push('pause'); says.push(r.entity === 'Campaign' ? 'Stops the ads. Better: let it sleep' : 'Stops it. Starting again can take an hour') }
    if (d.field === 'State' && d.next === 'archived') { flags.push('arch'); says.push('For ever') }
    return { field: d.field, words: d.field === 'State' && d.next === 'archived' ? kindWords(r.entity) : FIELD[d.field] ?? d.field, now: valueWords(d.field, d.current, currency), next: valueWords(d.field, d.next, currency), big }
  })
  if (skip) return { row: r.rowIndex, name, kind: kindWords(r.entity), changes: changes.length ? changes : [{ field: 'none', words: kindWords(r.entity), now: '–', next: '–', big: false }], goes: 'skip', flags: ['skip'], says: r.status === 'UNCHANGED' ? sameWords(r.note) : whySkipped(r) }
  if (leaving.has(r.rowIndex)) flags.push('type')
  if (r.status === 'CONFLICT') { flags.push('moved'); says.unshift(`At Amazon it is ${changes.map((c) => c.now).join(', ')} now`) }
  return { row: r.rowIndex, name, kind: kindWords(r.entity), changes, goes: leaving.has(r.rowIndex) ? 'type' : r.status === 'CONFLICT' ? 'moved' : 'goes', flags: [...new Set(flags)], says: says.join('. ') }
}
/** A line that asks for something a file cannot do, although nothing else in it changes. */
const sameWords = (note?: string) => (/immutable|match type|keyword text/i.test(note ?? '') ? 'The words and the match of a keyword never change: archive it and write a new one' : note ?? 'Nothing changes')
export const linesOf = (look: WireLook): Line[] => { const leaving = new Set(look.leaving.map((l) => l.rowIndex)); return look.rows.map((r) => lineOf(r, leaving, look.money[r.rowIndex])) }

// ── the yellow box ───────────────────────────────────────────────────────────

const n = (k: number, one: string, many = `${one}s`) => `${count(k)} ${k === 1 ? one : many}`
const signed = (cents: number, currency: string | null) => `${money(Math.abs(cents), currency)} ${cents > 0 ? 'more' : 'less'}`
export interface Warning { flag: Flag | 'bad' | 'bare'; words: string }
export function warningsOf(l: WireLook): Warning[] {
  const b = l.blastRadius, others = b.pauses - l.campaignPauses, skipped = l.counts.unresolved + l.counts.unsupported, out: Warning[] = []
  if (b.largeBidChanges) out.push({ flag: 'big', words: `${n(b.largeBidChanges, 'bid moves', 'bids move')} more than 50%. A wrong comma?` })
  if (l.campaignPauses) out.push({ flag: 'pause', words: `${n(l.campaignPauses, 'campaign')} would be paused. Better: very low bids. Starting again can take an hour.` })
  if (others > 0) out.push({ flag: 'pause', words: `${n(others, 'ad group, keyword or product', 'ad groups, keywords or products')} would be paused.` })
  if (b.archives) out.push({ flag: 'arch', words: `${n(b.archives, 'line archives', 'lines archive')} something for ever. It cannot come back.` })
  for (const x of l.budgets) {
    const d = x.toCents - x.fromCents, pct = x.fromCents > 0 ? ` (${d > 0 ? '+' : '−'}${Math.abs(Math.round((d / x.fromCents) * 100))}%)` : '', many = n(x.campaigns, 'campaign')
    // No sign before an amount whose market is not known.
    out.push({ flag: 'money', words: x.currency ? `All budgets together: ${money(x.fromCents, x.currency)} → ${money(x.toCents, x.currency)} a day${d ? `, ${signed(d, x.currency)}${pct}` : ''}, in ${many}.` : `${many} get${x.campaigns === 1 ? 's' : ''} another budget, in a market whose money Nexus does not know.` })
  }
  if (l.noBaseline) out.push({ flag: 'bare', words: `${n(l.noBaseline, 'line has', 'lines have')} no hidden column of Nexus. If somebody changed ${l.noBaseline === 1 ? 'it' : 'them'} after your download, Nexus cannot see it, and your file goes over it.` })
  if (skipped) out.push({ flag: 'skip', words: `${n(skipped, 'line is', 'lines are')} skipped: each says why.` })
  if (l.counts.errorRows) out.push({ flag: 'bad', words: `${n(l.counts.errorRows, 'line has', 'lines have')} a mistake and ${l.counts.errorRows === 1 ? 'is' : 'are'} not sent. The checked file shows the cell in red.` })
  return out
}

// ── how many go ──────────────────────────────────────────────────────────────

export type Moved = 'skip' | 'mine'
/** The yes for each campaign that would leave "down only", by its line. */
export type Yes = ReadonlySet<number>
export function goesCount(l: WireLook, moved: Moved, yes: Yes): number {
  const conflicts = new Set(l.rows.filter((r) => r.status === 'CONFLICT').map((r) => r.rowIndex)), stays = l.leaving.filter((x) => !yes.has(x.rowIndex))
  return l.counts.create + l.counts.update + l.counts.archive + (moved === 'mine' ? l.counts.conflict : 0) - stays.filter((x) => moved === 'mine' || !conflicts.has(x.rowIndex)).length
}
/** Everything of the file that asks for something. */
export const asksCount = (l: WireLook): number => l.counts.create + l.counts.update + l.counts.archive + l.counts.conflict + l.counts.unresolved + l.counts.unsupported
/** What stands behind "What" in the band of numbers: the most first. */
export function whatWords(l: WireLook): { value: string; hint: string } {
  const budgets = l.budgets.reduce((a, b) => a + b.campaigns, 0), parts = ([[l.blastRadius.bidChanges, 'bid'], [budgets, 'budget'], [l.counts.create, 'new thing'], [l.blastRadius.archives, 'archive'], [l.blastRadius.pauses, 'pause']] as Array<[number, string]>)
    .filter(([k]) => k > 0).sort((a, b) => b[0] - a[0]).map(([k, w]) => n(k, w))
  return { value: parts[0] ?? 'Other', hint: parts.slice(1).join(', ') || (parts.length ? 'Nothing else' : 'Names, on or off, portfolios') }
}
export function goesWords(line: Line, moved: Moved, yes: Yes): { words: string; tone: 'positive' | 'warning' | 'neutral' } {
  if (line.goes === 'skip') return { words: 'Skipped', tone: 'neutral' }
  if (line.goes === 'type' && !yes.has(line.row)) return { words: 'Needs your yes', tone: 'warning' }
  if (line.flags.includes('moved')) return moved === 'mine' ? { words: 'Takes yours', tone: 'warning' } : { words: 'Left out', tone: 'warning' }
  return line.goes === 'type' ? { words: 'Goes, not down only', tone: 'warning' } : { words: 'Goes', tone: 'positive' }
}
export const goesNow = (line: Line, moved: Moved, yes: Yes): boolean => line.goes !== 'skip' && (line.goes !== 'type' || yes.has(line.row)) && (moved === 'mine' || !line.flags.includes('moved'))

// ── the second question ──────────────────────────────────────────────────────

export interface Breach { metric: string; value: number; limit: number; message: string }
const TOO: Readonly<Record<string, (v: string, l: string) => string>> = {
  changedRows: (v, l) => `${v} lines change something. More than ${l} is a lot for one file.`, archives: (v, l) => `${v} things are archived for ever. More than ${l} at once is a lot.`,
  pauses: (v, l) => `${v} things are paused. More than ${l} at once is a lot.`, largeBidChanges: (v, l) => `${v} bids move more than 50%. More than ${l} looks like a wrong comma.`,
}
const SAVE_NEW = 'Open it in Excel, choose “Save as”, keep it as a new .xlsx file, and upload that one'
const NOT_OURS = 'This is not the file that Nexus made. Download it here, change that one, and upload it'
const FILE_SAYS: ReadonlyArray<[RegExp, string]> = [
  [/ZIP header|not_xlsx/i, `This is not a file of Excel. ${SAVE_NEW}`], [/\.xlsm\b/i, `A file with macros (.xlsm) cannot come back. ${SAVE_NEW}`],
  [/exceeds the .*limit|over 50 MB/i, 'The file is over 50 MB. Download less at once, for example one market'], [/\brows\b.*(limit|split)/i, 'The file has too many lines: 100,000 at most. Download less at once, for example one market'],
  [/bulksheet: no "Entity" column|No data sheet/i, NOT_OURS], [/ZIP directory|ZIP64|internal entries|streaming reader|Validation failed|cannot read this file|^Refused\b/i, `Nexus cannot read this file. ${SAVE_NEW}`],
]
/** Why a file was not taken, in words for the person who saved it. What nobody knew before stays as the server says it. */
export const fileSays = (words: string): string => FILE_SAYS.find(([re]) => re.test(words))?.[1] ?? words
/** The same words when the box says no by itself: of another kind, or too big. */
export const DROP_SAYS = { unsupported: () => `This is not an .xlsx file. ${SAVE_NEW}.`, tooLarge: () => `${fileSays('over 50 MB')}.` }
export const tooMuch = (list: readonly Breach[]): string[] => list.map((b) => TOO[b.metric]?.(count(b.value), count(b.limit)) ?? b.message)

/** What Nexus noticed while it read the file. Its own sheets are in every file, and the mistakes stand in the yellow box. */
export function noteWords(note: string | null | undefined): string | null {
  const said = (note ?? '').split(' · ').flatMap((x) => {
    if (!x || /^\d+ row\(s\) with errors$/.test(x) || /^(?:README|Dictionary|_meta) sheet not read/i.test(x)) return []
    const columns = /^ignored unknown columns: (.+)$/.exec(x)?.[1], sheet = /^(.+?) sheet not read/.exec(x)?.[1], most = /^issue list capped at (\d+)$/.exec(x)?.[1]
    if (columns) return [`Nexus does not know these columns and did not read them: ${columns}`]
    if (sheet) return [`Nexus did not read the sheet “${sheet}”`]
    if (most) return [`Only the first ${count(Number(most))} mistakes are listed`]
    if (/^File was produced with schema/.test(x)) return ['The file comes from an older download. Nexus finds the columns by their names, so look at the changes well']
    return [x]
  })
  return said.length ? `${said.join('. ')}.` : null
}
/** How many lines of a file ask for something: known from its look until it is sent. */
export const askedOf = (j: FileJob): number => (j.status === 'PENDING_PREVIEW' && j.planSummary?.counts ? (j.planSummary.counts.total ?? 0) + (j.planSummary.counts.errorRows ?? 0) : j.successRows + j.failedRows + (j.open ?? 0))

// ── after ────────────────────────────────────────────────────────────────────

export type JobStatus = 'PROCESSING' | 'PENDING_PREVIEW' | 'APPLYING' | 'COMPLETED' | 'FAILED_PARTIAL' | 'FAILED' | 'ROLLED_BACK'
export interface Way { waits: number; arrived: number; refused: number; stopped: number; made: number; back: number }
export interface WireJob { id: string; filename: string | null; status: string; totalRows: number; successRows: number; failedRows: number; skippedRows: number; errorSummary: string | null; createdAt: string; completedAt: string | null; way: Way | null; /** Lines that ask for something and were not sent: a stop came first, or they wait for a yes. */ open?: number }
export interface FileJob extends WireJob { by: { name: string | null; you: boolean } | null; /** What the look found. */ planSummary?: { counts?: { total?: number; errorRows?: number } } | null }
export interface SentRow { rowIndex: number; status: string; errorMessage: string | null; before: Record<string, string> | null; after: Record<string, string> | null; went: { state: 'made' | 'arrived' | 'back' | 'stopped' | 'waits' | 'refused'; why?: string } | null; entity: string; operation: string; values?: Record<string, string> }
export interface SentLine { row: number; name: string; kind: string; changes: Change[]; words: string; tone: 'positive' | 'warning' | 'danger' | 'neutral'; says: string }

const NAME = ['Keyword text', 'Product targeting expression', 'SKU', 'ASIN (Informational only)', 'Ad group name', 'Campaign name', 'Portfolio name'] as const
const nameIn = (r: SentRow): string => {
  const v = r.values ?? {}, own = r.entity === 'Campaign' ? 'Campaign name' : r.entity === 'Ad group' ? 'Ad group name' : r.entity === 'Portfolio' ? 'Portfolio name' : null
  return (own ? v[own] || r.before?.[own] : NAME.map((k) => v[k]).find(Boolean)) || v['Campaign name (Informational only)'] || kindWords(r.entity)
}
const WENT: Readonly<Record<NonNullable<SentRow['went']>['state'], [string, SentLine['tone'], string]>> = {
  made: ['Made', 'positive', ''], arrived: ['Arrived', 'positive', ''], back: ['Went back', 'neutral', ''], stopped: ['Stopped', 'neutral', 'Nothing of it was sent'], waits: ['Waits', 'neutral', ''], refused: ['Refused', 'danger', 'Amazon did not take it'],
}
/** A line that was sent, in the words of now: it was a bid of €0.72, and what became of it. */
export function sentLine(r: SentRow, currency?: string): SentLine {
  const name = nameIn(r), fields = Object.keys(r.after ?? {}), create = r.operation === 'Create'
  const line = lineOf({ rowIndex: r.rowIndex, entity: r.entity, operation: r.operation, label: name, status: create ? 'CREATE' : 'UPDATE', diffs: fields.map((f) => ({ field: f, current: r.before?.[f] ?? '', next: r.after![f] ?? '' })) }, new Set(), currency)
  if (r.status === 'FAILED') return { row: r.rowIndex, name, kind: kindWords(r.entity), changes: line.changes, words: 'Not sent', tone: 'danger', says: r.errorMessage ?? 'The server did not say why' }
  // A bid that Nexus only had to write down: a new thing is "Made", this one is saved.
  const [words, tone, says] = r.went?.state === 'made' && !create ? ['Saved', 'positive' as const, 'Nothing had to be sent'] : r.went ? WENT[r.went.state] : ['Sent', 'neutral' as const, 'Nexus does not know any more if it arrived']
  const kept = line.flags.includes('arch') && r.went?.state !== 'stopped'
  return { row: r.rowIndex, name, kind: kindWords(r.entity), changes: line.changes, words, tone, says: r.went?.why ?? (says || (kept ? 'For ever' : '')) }
}

export const BACK_HOURS = 24
/** Until when a file can go back; null: not at all, and why. */
export function backOf(j: Pick<WireJob, 'status' | 'successRows' | 'completedAt' | 'way'>, now = Date.now()): { until: number } | { why: string } {
  if (!j.successRows) return { why: 'Nothing was sent' }
  if (j.status === 'ROLLED_BACK') return { why: 'It is taken back' }
  const w = j.way
  if (w && w.waits) return { why: 'It is still on its way. You can take it back when it is at Amazon' }
  if (w && !w.arrived && !w.made && !w.refused) return { why: w.back ? 'It is taken back' : 'It was stopped: nothing went' }
  const until = j.completedAt ? Date.parse(j.completedAt) + BACK_HOURS * 3_600_000 : NaN
  return Number.isNaN(until) || until <= now ? { why: `Only for ${BACK_HOURS} hours` } : { until }
}
/** What "Take back" does with the lines that went: the old value, archived because it was new, or gone for ever. */
export function backParts(rows: readonly SentRow[]): { back: number; made: number; ever: number; /** Was on, and the file paused it: it runs again. */ woken: number } {
  const sent = rows.filter((r) => r.status === 'SUCCESS' && r.went?.state !== 'stopped' && r.went?.state !== 'back'), made = sent.filter((r) => r.operation === 'Create').length
  const ever = sent.filter((r) => r.operation !== 'Create' && r.after?.State === 'archived').length
  const woken = sent.filter((r) => r.operation !== 'Create' && r.after?.State === 'paused' && r.before?.State !== 'paused').length
  return { back: sent.length - made - ever, made, ever, woken }
}
/** What a "Take back" of a file did, in words: how many went back, how many somebody changed since, how many Nexus could not put back. */
export function backSaid(b: { reversed?: number; failed?: number; changedSince?: number; reason?: string }): string {
  const n = b.reversed ?? 0, since = b.changedSince ?? 0, bad = b.failed ?? 0, some = (x: number, one: string, more: string) => (x ? [`${count(x)} ${x === 1 ? one : more}`] : [])
  if (!n && !since && !bad) return b.reason ?? 'Nothing went back'
  return [`${n ? plural(n, 'change') : 'Nothing'} went back`, ...some(since, 'stays: somebody changed it since', 'stay: somebody changed them since'), ...some(bad, 'could not go back', 'could not go back'), ...[normalBackWords(b) ?? []].flat()].join('. ')
}
/** Lines that Nexus only had to write down: an hour had their bid in force already, so nothing of them was sent. A new thing is no such line. */
export const savedOnly = (rows: readonly SentRow[]): number => rows.filter((r) => r.status === 'SUCCESS' && r.operation !== 'Create' && r.went?.state === 'made').length
/** Over a file that is done. `saved`: savedOnly. "Sent" only for what was sent. */
export function doneTitle(j: Pick<WireJob, 'successRows' | 'way'>, saved: number): string {
  const w = j.way, sent = j.successRows - (w?.stopped ?? 0) - (w?.back ?? 0) - saved
  if (!j.successRows) return 'Nothing was sent'
  if (w && !w.waits && !w.arrived && !w.made && !w.refused) return w.back ? 'Taken back' : 'Stopped. Nothing was sent'
  if (w?.waits) return `${plural(w.waits, 'change')} wait${w.waits === 1 ? 's' : ''}`
  return sent > 0 ? `Sent: ${plural(sent, 'change')}${saved ? `, ${count(saved)} only saved` : ''}` : `Saved: ${plural(saved, 'change')}`
}
/** One word for a file of before, and its colour. */
export function resultOf(j: WireJob): { words: string; tone: 'positive' | 'warning' | 'danger' | 'neutral' | 'info' } {
  if (j.status === 'PROCESSING') return { words: 'Being read', tone: 'info' }
  if (j.status === 'APPLYING') return { words: 'Being sent', tone: 'info' }
  if (j.status === 'PENDING_PREVIEW') return { words: 'Not sent yet', tone: 'info' }
  if (j.status === 'FAILED') return { words: 'Not a file Nexus can read', tone: 'danger' }
  const w = j.way, open = j.open ?? 0, all = j.successRows + j.failedRows + open
  if (j.status === 'ROLLED_BACK') return { words: 'Taken back', tone: 'neutral' }
  if (!j.successRows) return { words: all ? 'Nothing sent' : 'Nothing to change', tone: j.failedRows ? 'danger' : all ? 'warning' : 'neutral' }
  if (!w) return { words: j.failedRows || open ? `${count(j.successRows)} of ${count(all)} sent` : 'All sent', tone: j.failedRows || open ? 'warning' : 'positive' }
  if (w.waits) return { words: open ? `${count(w.waits)} of ${count(all)} wait` : `${count(w.waits)} wait${w.waits === 1 ? 's' : ''}`, tone: 'info' }
  const there = w.arrived + w.made
  if (!there && !w.refused) return w.back ? { words: 'Taken back', tone: 'neutral' } : { words: 'Stopped', tone: 'neutral' }
  if (w.back) return { words: 'Partly taken back', tone: 'warning' }
  if (w.stopped) return { words: 'Partly stopped', tone: 'warning' }
  return !w.refused && !j.failedRows && !open ? { words: w.arrived ? 'All arrived' : 'All done', tone: 'positive' } : { words: `${count(Math.max(0, j.successRows - w.refused))} of ${count(all)} arrived`, tone: 'warning' }
}
export const byName = (j: FileJob): string => (j.by?.you ? 'You' : j.by?.name ?? 'Not known')
