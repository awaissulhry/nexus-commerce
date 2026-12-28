/**
 * One press of "Build": the request, its key, and what the answer means. Pure, but for `sendLaunch`.
 *
 *   checks   the launch route answers `checks` for a body with `dryRun`: what the shop would refuse stops the start, a limit of
 *            the person's own only warns. The server checks again when it builds.
 *   the key  one for each press (lib/command-key.ts). When the answer is lost, the key and the body stay as they are: "Ask
 *            again" waits for the same run or reads its answer. Nothing is built twice.
 *   made     every campaign asked for is said: arrived, partly there (what is missing, and why), or refused (why); and what
 *            Amazon itself says about it. A read-back that could not be made is "not known", never "right".
 */
import { commandConflictMessage, keepsKey, sendCommand, type CommandKey } from '@/lib/command-key'
import type { AdsStartAt } from '@nexus/shared/ads-makers'

// ── the checks before it ─────────────────────────────────────────────────────

export interface Checks { refusals: string[]; warnings: string[] }
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [])
/** The checks of an answer; null when it carries none (which says nothing about the campaigns). */
export function readChecks(body: unknown): Checks | null {
  const c = (body as { checks?: unknown } | null)?.checks as { refusals?: unknown; warnings?: unknown } | undefined
  return c && typeof c === 'object' ? { refusals: strings(c.refusals), warnings: strings(c.warnings) } : null
}

// ── the answer ───────────────────────────────────────────────────────────────

type Step = 'campaign' | 'ad_group' | 'product_ad' | 'keyword' | 'product_target' | 'auto_targeting' | 'negative_keyword' | 'negative_product' | 'placement'
interface LaunchCampaign { name: string; campaignId: string | null; externalCampaignId: string | null; status: 'live' | 'partial' | 'failed'; reason: string | null; failed?: Array<{ step: Step; item: string; reason: string }> }
export interface LaunchResult { ok: boolean; campaigns: LaunchCampaign[] }
export interface ReadBackEntity { entityType: string; localId: string; label: string; verdict: 'VERIFIED' | 'MISMATCH' | 'MISSING_ON_AMAZON' | 'NOT_PUSHED'; deltas: Array<{ field: string; intended: string | null; observed: string | null }> }
export interface ReadBack { ok: boolean; entities: ReadBackEntity[]; errors: string[] }
export interface LaunchAnswer {
  ok?: boolean; error?: string; startId?: string
  launch?: LaunchResult | null; verification?: ReadBack | null
  created?: Array<{ name?: string; campaignId?: string | null; externalCampaignId?: string | null }>
  campaignId?: string | null; externalCampaignId?: string | null; rules?: Array<{ id: string; name: string }>
}

export type Outcome<T> = { state: 'done'; body: T } | { state: 'lost' } | { state: 'refused'; words: string; /** False: something may stand, or stands. Never said as “nothing was built”. */ sure?: false }
/** What one answer says about the press. A launch that ran answers `launch`, also when something of it failed: that is a result. */
export function outcomeOf<T>(status: number, body: unknown, conflict: 'running' | 'reused' | null): Outcome<T> {
  if (conflict === 'running') return { state: 'lost' }
  if (conflict) return { state: 'refused', words: commandConflictMessage(conflict, 'start') }
  const b = (body ?? {}) as { ok?: unknown; error?: unknown; launch?: unknown; sure?: unknown }
  if ((status >= 200 && status < 300 && body != null && b.ok !== false) || (b.launch && typeof b.launch === 'object')) return { state: 'done', body: body as T }
  // The server knows what it did, also when the shop gave no answer: its own words, not "no answer".
  if (typeof b.sure === 'boolean' && typeof b.error === 'string') return { state: 'refused', words: b.error, ...(b.sure ? {} : { sure: false as const }) }
  if (keepsKey(status, body)) return { state: 'lost' }
  return { state: 'refused', words: typeof b.error === 'string' && b.error.trim() ? b.error : `Nothing was built (the server answered ${status}).` }
}
/** Never throws: no answer at all keeps the key, and the press can be asked again. */
export async function sendLaunch<T = LaunchAnswer>(key: CommandKey, url: string, body: unknown): Promise<Outcome<T>> {
  try {
    const a = await sendCommand(key, url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    return outcomeOf<T>(a.response.status, a.body, a.conflict)
  } catch { return { state: 'lost' } }
}

// ── what was made ────────────────────────────────────────────────────────────

/** `kept`: the test mode of a shop. It stands in Nexus and nothing went to the shop, so it is not built again. */
export type MadeState = 'arrived' | 'part' | 'refused' | 'unknown' | 'kept'
export interface MadeLine {
  key: string; name: string; channel: 'amazon' | 'ebay'; state: MadeState; says: string
  /** Its state comes from looking at Amazon after the start, so the next look can change it. */
  looked?: true
  /** Amazon took it and gave it a number, but did not show it when Nexus looked. */
  unseen?: true
}
export interface Made {
  name: string
  startId: string | null
  startAt: AdsStartAt
  lines: MadeLine[]
  /** The ids Nexus knows them by, of those the shop took. */
  ids: string[]
  /** null: the read-back did not run, or it could not read. */
  readBack: ReadBack | null
  dayCents: number | null
  currency: string
}
const STEP_WORDS: Readonly<Record<Step, string>> = { campaign: 'Campaign', ad_group: 'Ad group', product_ad: 'Product', keyword: 'Keyword', product_target: 'Product aimed at', auto_targeting: 'Automatic group', negative_keyword: 'Blocked word', negative_product: 'Blocked product', placement: 'Places' }
const failedWords = (f: NonNullable<LaunchCampaign['failed']>): string => { const [a] = f; return !a ? '' : `${STEP_WORDS[a.step] ?? a.step} ${a.item}: ${a.reason}${f.length > 1 ? `, and ${f.length - 1} more` : ''}` }
const FOUND: Readonly<Record<string, string>> = { CAMPAIGN: 'Campaign', AD_GROUP: 'Ad group', KEYWORD: 'Keyword', TARGET: 'Target', PRODUCT_AD: 'Product', NEGATIVE_KEYWORD: 'Blocked word', NEGATIVE_TARGET: 'Blocked product', PLACEMENT: 'Places' }

/** The read-back is only an answer when Amazon was read: errors and nothing else found say nothing. */
export const readable = (v: ReadBack | null | undefined): ReadBack | null => (v && !(v.errors?.length && v.entities.every((e) => e.verdict === 'VERIFIED')) ? v : null)
/** What Amazon has otherwise than asked: "Alfa - Auto, budget: asked 5, Amazon has 6". */
export function differences(v: ReadBack | null): Array<{ key: string; kind: string; what: string; says: string }> {
  return (v?.entities ?? []).filter((e) => e.verdict !== 'VERIFIED').map((e) => ({
    key: `${e.entityType}-${e.localId}`, kind: FOUND[e.entityType] ?? e.entityType, what: e.label,
    says: e.verdict === 'NOT_PUSHED' ? 'It never reached Amazon' : e.verdict === 'MISSING_ON_AMAZON' ? 'Amazon does not have it' : e.deltas.map((d) => `${d.field}: asked ${d.intended ?? 'nothing'}, Amazon has ${d.observed ?? 'nothing'}`).join('; '),
  }))
}

export function madeOf(a: LaunchAnswer, about: Pick<Made, 'name' | 'startAt' | 'dayCents' | 'currency'>): Made {
  const back = readable(a.verification), camps = a.launch?.campaigns ?? (a.created ?? (a.campaignId ? [a] : [])).map((c): LaunchCampaign => ({ name: ('name' in c && c.name) || about.name, campaignId: c.campaignId ?? null, externalCampaignId: c.externalCampaignId ?? null, status: c.externalCampaignId ? 'live' : 'failed', reason: null }))
  const lines = camps.map((c, i): MadeLine => {
    const base = { key: c.campaignId ?? `line-${i}`, name: c.name, channel: 'amazon' as const }
    if (c.status === 'failed') return { ...base, state: 'refused', says: c.reason ?? 'Amazon did not take it' }
    if (c.status === 'partial') return { ...base, state: 'part', says: c.failed?.length ? failedWords(c.failed) : c.reason ?? 'A part of it is missing' }
    return { ...base, state: 'arrived', says: '' }
  })
  return { ...about, startId: a.startId ?? null, lines: seenAt(lines, back), ids: camps.flatMap((c) => (c.campaignId && c.externalCampaignId ? [c.campaignId] : [])), readBack: back }
}
/** What Amazon shows, over what the start answered: only a line that arrived can be found otherwise. */
function seenAt(lines: readonly MadeLine[], back: ReadBack | null): MadeLine[] {
  const wrong = new Map((back?.entities ?? []).filter((e) => e.entityType === 'CAMPAIGN' && e.verdict !== 'VERIFIED').map((e) => [e.localId, e]))
  return lines.map((l) => {
    const e = l.state === 'arrived' ? wrong.get(l.key) : undefined
    if (!e) return l
    return e.verdict === 'MISSING_ON_AMAZON' ? { ...l, state: 'part', says: 'Amazon took it, but does not show it yet', looked: true, unseen: true } : { ...l, state: 'part', says: differences({ ok: false, entities: [e], errors: [] })[0]!.says, looked: true }
  })
}
/** After "Check again": the lines as Amazon shows them now. A look that could not read changes nothing. */
export const lookedAgain = (m: Made, back: ReadBack | null): Made => (back ? { ...m, readBack: back, lines: seenAt(m.lines.map((l): MadeLine => (l.looked ? { key: l.key, name: l.name, channel: l.channel, state: 'arrived', says: '' } : l)), back) } : m)
export const isKept = (l: Pick<MadeLine, 'state'>): boolean => l.state === 'kept'
/** At the shop, all of it or a part of it: its name is taken, so it is not built again. */
export const isThere = (l: Pick<MadeLine, 'state'>): boolean => l.state === 'arrived' || l.state === 'part'
/** Everything asked for is there, and Amazon says the same. */
export const allRight = (m: Made): boolean => m.lines.length > 0 && m.lines.every((l) => l.state === 'arrived') && (m.lines.every((l) => l.channel === 'ebay') || m.readBack?.ok === true)

// ── the start number ─────────────────────────────────────────────────────────

/** Used when nobody can say what a click costs here. */
export const PLAIN_BID = 0.75, CLICKS_A_DAY = 50
export interface StartNumber { bid: string; /** The middle price of a click in this market, from the business's own clicks; null when there is none. */ own: number | null; /** There may be one: this person may not see it. */ hidden?: true }
/** `GET /campaign-builder/auto-bid-suggestions`: the start bid, and whether it comes from own clicks. */
export function startNumber(answer: unknown): StartNumber {
  const a = answer as { baseCents?: unknown; accountMedianCpcCents?: unknown } | null
  const own = typeof a?.accountMedianCpcCents === 'number' && a.accountMedianCpcCents > 0 ? a.accountMedianCpcCents / 100 : null
  const base = typeof a?.baseCents === 'number' && a.baseCents > 0 ? a.baseCents / 100 : PLAIN_BID
  return { bid: base.toFixed(2), own, ...(a && !('accountMedianCpcCents' in a) ? { hidden: true as const } : {}) }
}
export const dayFor = (bid: number): string => (Math.max(1, bid * CLICKS_A_DAY)).toFixed(2)
