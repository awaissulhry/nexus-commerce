/**
 * What the answer to a save tells a person who may change the ads and may not see their money. They know what they typed; what the server adds to
 * it (the bid of now, a limit, a cost) they get nowhere else, so it goes out of the answer to a save and of a refusal too. One guard in front of
 * every save of the ads, Amazon and eBay (index.ts): a new save is covered on its first day, and no route file has to think of it.
 *
 *   names      a number under a name of money goes ("maxBidCents", "budget"), and under "from", "to", "now" … where what stands around it is money
 *   sentences  "a bid of 142¢ is above your CPC ceiling of 70¢" → "a bid of … is above your CPC ceiling of …". Its counts, days and codes stay
 *   as it is   what a person named (a campaign, a keyword), because a page sends some of it back; and a rule: whoever may read the rules reads the
 *              limits that a person typed into them, here as in every read
 *
 * What a sale leaves (profit, margin, break-even) has a right of its own and goes the same way without it. Only the answer: what is written, sent
 * to a shop, logged or kept is not touched. The other lists (RESTRICTED_FIELDS, OLDER_HIDDEN, the money of one plugin) stay: they are for reads too.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { seesRight } from '../../lib/auth/sees-money.js'
import { OWN_LIMIT_LABEL, type OwnLimitKind } from './ads-write-gate.js'
import { withoutAmounts } from './one/history.js'

/** The addresses that the ads pages save to. */
const ADS = /^(\/api)?\/(advertising|ebay-ads|marketing\/os)\//
/**
 * What a person keeps for themselves comes back whole, as its read gives it: a draft, a template of a rule or of the hours, a report, a set of products,
 * a pick of shops. The page goes on with this answer and sends it once more, and a number that went out on the way would be gone from it. A refusal
 * there is a refusal like any other.
 */
export const OWN = /^(\/api)?\/advertising\/(makers\/drafts|rule-templates|rank-templates|product-sets|places\/picks|reporting\/(saved|views|schedules|custom-metrics|shares))(\/|$)/
/** `rates`: on eBay every percent of a sentence is the rate of an ad, which is what it costs ("It is back in “Lamps” at 3%"). */
export interface Sees { spend: boolean; left: boolean; rates?: boolean }

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v) as null)

// ── names ───────────────────────────────────────────────────────────────────────────────────────

const SPEND = /(^c|C)ents|Micros|Eur$|([bB]udget|[bB]udgetTotal|^bid|Bid|[sS]pend|^cost|Cost|^sales|Sales|[rR]evenue|^amount|Amount|^cpc|Cpc|^cpa|Cpa|^cpm|[aA]cos|[rR]oas|[aA]cosPct|[rR]oasPct|[rR]ate(?:Cap)?Pct|^bidPercentage)$|(^|:)(ACOS|ROAS|CPC|CPA)$/
/** The price in the shop: every buyer sees it. And a count that is named after money: `missingCost`, `outOfBudget`, `noMinBid`: how many there are. */
const OPEN = /^(price|basePrice|oldPrice|newPrice)(Cents|Eur)?$|^(?:missing|outOf|(?:no|with|without)(?=[A-Z]))(?!.*(?:Cents|Micros|Eur$))/
const LEFT = /profit|margin|^earns|losesOver|break_?even|cogs|productCost|grossRevenue|soldCents|^feesCents$/i
/** Names that say nothing by themselves: they are money inside of something that is. */
const PLAIN = new Set(['from', 'to', 'effectiveFrom', 'effectiveTo', 'now', 'next', 'was', 'before', 'after', 'old', 'new', 'oldValue', 'newValue', 'value', 'values', 'current', 'previous', 'proposed', 'suggested', 'min', 'max', 'low', 'high', 'floor', 'ceiling', 'limit', 'cap', 'delta', 'total', 'v'])
/** Beside a value: what it is. `{ unit: "bid", now, next }`, `{ field: "dailyBudget", to }`. */
const SAYS_WHAT = ['unit', 'field', 'fieldName', 'column', 'metric'] as const, IS_MONEY = /bid|budget|money|cents|eur|spend|cost|sales|acos|roas|cpc|cpa|rate|cap$/i
/** A person or a shop wrote it: a campaign, a search, a product. */
const NAMED = /^(name|label|text|term|terms|query|keyword|keywords|expression|sku|asin|title|titles|url|href|link|poll|apply|rollback|names|searches)$|(keyword|target|search|query|term)Text$|(Name|Names|Term|Keyword|Query|Title|Url|Id|Ids|Key|Stamp)$/

/** A rule as it is kept (Amazon: conditions and actions; eBay: a trigger and an action), and in words. */
const isRule = (v: Record<string, unknown>): boolean => ('conditions' in v || 'trigger' in v) && ('actions' in v || 'action' in v)

// ── sentences ───────────────────────────────────────────────────────────────────────────────────

/** What is counted, not paid: "a budget for 3 campaigns", "a limit of 20 changes". */
const COUNTED = 'of \\d|campaigns?|(?:ad )?groups?|ads?\\b|bids?|rates?|budgets?|limits?|days?|hours?|minutes?|weeks?|months?|clicks?|orders?|keywords?|targets?|searches|terms?|products?|listings?|parts?|rules?|changes?|steps?|lines?|rows?|files?|times?|people|persons?|questions?|words?|places?|markets?|profiles?|writes?|actions?|plans?|entit'
/** "5000c", the short form of a log. Not a piece of an id: "542f8956-6d47-473c-…". */
const SHORT = /(?<![\w.,-])\d[\d.,]*c\b(?!-)/g
const DECIMALS = /(?<![\w.,:])\d+[.,]\d{2}(?![\w%]|\s?%|[.,:]\d)/g
/** "35 → …¢" and "35–…": the sign stands only behind the second one. */
const BESIDE = /(?<![\w.,])\d+(?:[.,]\d+)?(?=\s?(?:→|->|–|to|and|or|\/)\s?…)|(?<=…\s?(?:→|->|–|to|and|or|\/)\s?)\d+(?:[.,]\d+)?(?![\w%]|\s?%|[.,]\d)/g
const BARE = new RegExp(`(\\b(?:bids?|budgets?|caps?|ceilings?|floors?|spend|spent|costs?|sales|cents|price|minor units|\\w*Cents)\\b[^.;!?\\d"“”]{0,40}?)(?<!HTTP |code )(?<![\\w.,-])\\d+(?:[.,]\\d+)?(?![\\w%:-]|\\s?%|[.,]\\d|\\s(?:${COUNTED}))`, 'gi')
/** The rate of an ad on eBay is what it costs. */
const RATE = /(\b(?:ad )?rates?\b[^.;!?"“”]{0,60}?)(?<![\w.,])\d+(?:[.,]\d+)?\s?%/gi
/** What the ads cost for what they sold: the number under `acos` goes, and so does this one. */
const RATIO = /(\b(?:acos|roas)\b[^.;!?"“”%]{0,40}?)(?<![\w.,])\d+(?:[.,]\d+)?(?:\s?%|x\b)/gi, RATIO_FIRST = /(?<![\w.,])\d+(?:[.,]\d+)?\s?%(?=\s(?:target\s)?(?:acos|roas)\b)/gi
const PERCENT = /(?<![\w.,])\d+(?:[.,]\d+)?\s?%/g
const LEAVES = /(\b(?:[Bb]reak-?even|[Mm]argins?|[Pp]rofits?|[Ee]arns?|[Ll]eaves?|BE)\b[^.;!?"“”]{0,40}?)(?:[€£$]\s?\d+(?:[.,]\d+)?|(?<![\w.,€£$])\d+(?:[.,]\d+)?\s?[%¢€])/g
/** What says itself that everybody may know it: the smallest bid that Amazon takes, the bounds of a field. In quotes stands a name, and a name may hold a number: “Budget 2027”. */
const ASIDE = /("[^"]*"|“[^”]*”|Amazon['’]s (?:own )?(?:minimum|maximum|smallest|largest|lowest|highest|floor)\b[^.;,:()"“”]{0,30}?[€£$]?\d+(?:[.,]\d+)?[¢€]?|(?<=^\w{1,40} )must be (?:<=|>=|[≤≥<>]|at least|at most) ?[€£$]?\d[\d.,]*\d?(?: ?(?:¢|cents))?)/
/** The same word once more: "rate 9.5% → 7%". */
const again = (text: string, find: RegExp): string => { let out = text; for (let i = 0; i < 4; i++) { const next = out.replace(find, '$1…'); if (next === out) break; out = next } return out }

const LONG = 5_000
/** Pure. A sentence of the server as this person may read it. */
export function sentenceFor(text: string, sees: Sees): string {
  if (!/\d/.test(text)) return text
  // No sentence is this long. A text that somebody sent and that comes back must not keep the server busy.
  if (text.length > LONG) return text.replace(/\d[\d.,]*/g, '…')
  return text.split(ASIDE).map((part, i) => {
    if (i % 2) return /^["“]/.test(part) && !sees.spend ? withoutAmounts(part) : part
    let out = sees.left ? part : again(part, LEAVES)
    if (sees.spend) return out
    out = withoutAmounts(out).replace(SHORT, '…').replace(DECIMALS, '…').replace(BESIDE, '…')
    out = again(again(again(out, BARE), RATE), RATIO).replace(RATIO_FIRST, '…')
    return (sees.rates ? out.replace(PERCENT, '…') : out).replace(/…[¢€£$]/g, '…')
  }).join('')
}

/**
 * A change that goes past a limit of the business is asked about, and the sentence is made of the very amounts. They still have to know what they
 * say yes to: which limit it is. `{ limits: [{ limit, reason }] }`, or a list of these, one for each keyword of a press.
 */
type Limit = { limit?: unknown; reason?: unknown }
const pastWords = (limit: unknown): string => OWN_LIMIT_LABEL[limit as OwnLimitKind] ?? 'a limit of yours'
const limitsIn = (asks: unknown): Limit[] => (isPlain(asks) && Array.isArray(asks.limits) ? (asks.limits as Limit[]).filter(isPlain) : [])
/** No money at all: which product the ads strategy protects. Who may add a block has to know it, whatever they may see. */
const NO_MONEY: ReadonlySet<unknown> = new Set<OwnLimitKind>(['product_protected'])
const SAID = new Set(['error', 'reason', 'message', 'words', 'summary'])

// ── the answer ──────────────────────────────────────────────────────────────────────────────────

/** A number, also as a text and as the exact number of the database. A date is none. */
const isNumber = (v: unknown): boolean => typeof v === 'number' || (typeof v === 'string' && /^\s*[-+]?\d+(?:[.,]\d+)?\s*$/.test(v)) || (!!v && typeof v === 'object' && !Array.isArray(v) && !isPlain(v) && !(v instanceof Date) && Number.isFinite(Number(String(v))))
const GONE = Symbol('gone')

function walk(v: unknown, key: string, money: boolean, sees: Sees): unknown {
  const paid = !OPEN.test(key) && ((!sees.spend && (SPEND.test(key) || (money && PLAIN.has(key)))) || (!sees.left && LEFT.test(key) && !(sees.rates && key === 'feesCents')))
  if (paid && isNumber(v)) return GONE
  if (typeof v === 'string') return NAMED.test(key) || key === 'sentence' ? v : sentenceFor(v, sees)
  // A list has the name of its lines: `exampleBidCents: [35, 40]`.
  if (Array.isArray(v)) return v.map((x) => walk(x, key, money, sees)).filter((x) => x !== GONE)
  if (!isPlain(v) || isRule(v)) return v
  // The part more for a place is a percent, and no money.
  const inside = money || paid || ((key === 'changed' || key === 'changedSince') && v.unit !== 'place') || SAYS_WHAT.some((k) => typeof v[k] === 'string' && IS_MONEY.test(v[k])), out: Record<string, unknown> = {}
  const lines = sees.spend ? [] : limitsIn(v.needsConfirmation), past = [...new Set(lines.map((l) => pastWords(l.limit)))], open = lines.length > 0 && lines.every((l) => NO_MONEY.has(l.limit)), hides = (x: unknown): boolean => typeof x === 'string' && !sees.spend && sentenceFor(x, sees) !== x
  for (const [k, x] of Object.entries(v)) {
    if (k === 'limits' && Array.isArray(x)) { const said = x.map((l) => (isPlain(l) && NO_MONEY.has(l.limit) ? l : isPlain(l) && 'limit' in l && hides(l.reason) ? { ...l, reason: `It is past ${pastWords(l.limit)}` } : walk(l, k, inside, sees))); out[k] = said.filter((l, n) => said.findIndex((o) => JSON.stringify(o) === JSON.stringify(l)) === n); continue }
    // What a yes would do now, when that moved: without the two values, and without a sentence in their place. The page reads the list again.
    if (key === 'changed' && (k === 'now' || k === 'next') && hides(x)) { out[k] = null; continue }
    if (open && SAID.has(k)) { out[k] = x; continue }
    if (past.length && SAID.has(k) && hides(x)) { out[k] = `This goes past ${past.join(' and ')}. It is your own limit, so you can send it anyway.`; continue }
    const kept = walk(x, k, inside, sees); if (kept !== GONE) out[k] = kept
  }
  return out
}
/** Pure, on a copy: the answer of a save for a person who sees only these parts. */
export const savedFor = (answer: unknown, sees: Sees): unknown => (sees.spend && sees.left ? answer : walk(answer, '', false, sees))

/**
 * The net below. A fault in here must never turn a save that counted into "not saved", and never hand out the answer as it was. Then the answer keeps
 * its form, its yes and no and its ids; its counts go too, and every number in a sentence. If not even that works, it says if it was done.
 */
/** An id, a word of a program, an address: no "bid=35", no "4000c", no "EUR12.50". */
const ID = /^(?!\d+c$|(?:EUR|GBP|USD|SEK|PLN)\d)(?=.*[A-Za-z_])[\w:|~@/-]+$/i
function bare(v: unknown, key = ''): unknown {
  if (typeof v === 'number') return key === 'status' || key === 'httpStatus' ? v : GONE
  if (typeof v === 'string') return ID.test(v) || /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(v) ? v : v.replace(/\d[\d.,]*/g, '…')
  if (Array.isArray(v)) return v.map((x) => bare(x)).filter((x) => x !== GONE)
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => { const kept = bare(x, k); return kept === GONE ? [] : [[k, kept]] })) : v
}
export const NO_WORDS = { yes: 'It is done. The rest of the answer could not be shown: read the page again.', no: 'It was not done. Why could not be shown: read the page again.' }
/** Never throws. `went`: the status of the answer is one of success. */
export function safelyFor(answer: unknown, sees: Sees, went: boolean, shape: typeof savedFor = savedFor, broke: () => void = () => {}): unknown {
  try { return shape(answer, sees) } catch { try { broke() } catch { /* the answer comes first */ } }
  try { return bare(JSON.parse(JSON.stringify(answer))) } catch { return went ? { ok: true, note: NO_WORDS.yes } : { ok: false, error: NO_WORDS.no } }
}

const READS = new Set(['GET', 'HEAD', 'OPTIONS'])
/** Null: this answer is no save of the ads, or this person may read all of it. */
function seesOf(request: FastifyRequest, status: number): Sees | null {
  const at = request.routeOptions?.url ?? request.url
  if (READS.has(request.method) || !ADS.test(at) || (status < 400 && OWN.test(at))) return null
  const may = seesRight(request), sees = { spend: may(FIELDS.financialsAdspendView), left: may(FIELDS.financialsMarginsView), rates: at.includes('/ebay-ads/') }
  return sees.spend && sees.left ? null : sees
}
/** `shape`: what shapes the answer; a test gives one that breaks. */
export function installAdsSavesForReader(app: FastifyInstance, shape: typeof savedFor = savedFor): void {
  const shaped = (request: FastifyRequest, status: number, answer: unknown, sees: Sees) => safelyFor(answer, sees, status < 400, shape, () => request.log.error({ route: request.routeOptions?.url }, 'ads: the answer to a save could not be shaped for a person without the right to see money; it went out without its numbers'))
  app.addHook('preSerialization', async (request, reply, payload) => { const sees = seesOf(request, reply.statusCode); return sees ? shaped(request, reply.statusCode, payload, sees) : payload })
  // An error that a route threw becomes a text before any other hook sees it.
  app.addHook('onSend', async (request, reply, payload) => {
    if (reply.statusCode < 400 || typeof payload !== 'string') return payload
    const sees = seesOf(request, reply.statusCode); if (!sees) return payload
    let body: unknown; try { body = JSON.parse(payload) } catch { return shaped(request, reply.statusCode, payload, sees) }
    return JSON.stringify(shaped(request, reply.statusCode, body, sees))
  })
}
