/**
 * ads-room.ts — the Control room: everything that may change the ads by itself, in one list, for both shops, and how far each one
 * may go now. The API answers with these types (GET /api/advertising/room/…); `nowOf` is pure, so the page can say at once what a
 * new step would mean, before it is saved.
 *
 * The same rules as in ads-today.ts: a number nobody read is null, never 0.
 */
import type { AdsTodayStep } from './ads-today.js'

export type AdsRoomStep = AdsTodayStep
/** From the least to the most. */
export const ADS_ROOM_STEPS: readonly AdsRoomStep[] = ['OFF', 'WATCH', 'ASK', 'AUTO']
export const roomRank = (s: AdsRoomStep): number => ADS_ROOM_STEPS.indexOf(s)

/** What a helper is there for: the groups of the list. */
export const ADS_ROOM_JOBS = ['bids', 'hours', 'budgets', 'places', 'harvest', 'blocks', 'goals', 'claude', 'guards'] as const
export type AdsRoomJob = (typeof ADS_ROOM_JOBS)[number]

/**
 * Who it is. `rule`: made by a person, here or for eBay. `plan`: an hourly plan, a budget schedule, shared money. `nexus`: a helper
 * that Nexus brings. `seen`: something that wrote and has no switch.
 */
export type AdsRoomKind = 'rule' | 'plan' | 'nexus' | 'brain' | 'goal' | 'seen'

/** Where its step is saved. `own`: on its own page (`href`), here it is only shown. `fixed`: it protects, nobody switches it off. */
export type AdsRoomSwitch = 'rule' | 'ebay' | 'engine' | 'own' | 'fixed'

/** Why a step cannot be picked, as a word of the server; the page has the sentences. `said`: the server's own sentence. */
export type AdsRoomClosed = { why: 'proof'; daysLeft: number | null } | { why: 'cannot_ask' | 'person_decides' | 'no_words' | 'plan_sets_it' | 'server' | 'only_two' | 'no_watch' | 'own_yes'; said?: string } | { why: 'said'; said: string }

export type AdsRoomTrouble = 'failed' | 'late' | 'never_ran' | 'no_campaign' | 'product_gone' | 'nothing_set_up'

export interface AdsRoomHelper {
  /** `rule:<id>` · `ebay:<id>` · `engine:<key>` · `plan:<id>` · `schedule:<id>` · `pool:<key>` · `goal:<id>` · `seen:<actor>` */
  id: string
  job: AdsRoomJob
  kind: AdsRoomKind
  channel: 'amazon' | 'ebay'
  name: string
  /** A helper of Nexus: its key, for the words of the page. */
  key: string | null
  /** The step a person set. */
  step: AdsRoomStep
  /** The steps a person may pick here now. Empty: it is not switched here. */
  steps: AdsRoomStep[]
  switchedAt: AdsRoomSwitch
  /** Why Auto (or a lower step) is closed; null: all its steps are open. */
  closed: AdsRoomClosed | null
  /** What the server of Nexus lets it do at most; a step above it does not work. Null: nothing holds it. */
  atMost: AdsRoomStep | null
  /** It only tells somebody: on Auto it still changes no ad. */
  onlyTells: boolean
  /** It can make a question for a person. Without it "Ask me" of the account means that it only watches. */
  canAsk: boolean
  /** Campaigns it reaches; null: it works on the whole account, or nobody counted. */
  reach: { n: number; of: number } | null
  /** "IT", or null for all markets. */
  market: string | null
  /** At most so many changes a day; null: no limit of its own is known. */
  perDay: number | null
  lastAt: string | null
  /** Changes in 7 days; null: not counted for it. */
  week: number | null
  waits: number
  trouble: AdsRoomTrouble | null
  /** The budget guard: the campaigns that it paused at a month limit, and the day they come back by themselves (`2027-01-01`). Only there while it holds one. */
  holds?: { n: number; until: string }
  /** Its proof is there, and it stands on Ask me. */
  ready: boolean
  madeBy: 'person' | 'nexus'
  /** Rules: the lower number goes first. */
  order: number | null
  /** Its own page. */
  href: string | null
  /** Rules: what they do, for one sentence. */
  rule: { trigger: string; conditions: unknown; actions: unknown } | null
}

export interface AdsRoomDial { step: AdsRoomStep; stopped: boolean; why: string | null; by: string | null; since: string | null; /** Nexus itself stopped it (the emergency brake, the money of the month). */ bySelf: boolean; /** eBay: the markets that their own month limit holds; the others go on. */ markets?: ReadonlyArray<{ market: string; since: string }> }

export interface AdsRoomJobLine { job: AdsRoomJob; /** Changes of each of the last 7 days, the oldest first; null: not read. */ days: number[] | null }

export interface AdsRoom {
  at: string
  /** Null: it could not be read. Then nobody may say that Nexus is on. */
  amazon: (AdsRoomDial & { test: boolean; serverStop: boolean }) | null
  ebay: AdsRoomDial | null
  campaigns: number
  helpers: AdsRoomHelper[]
  jobs: AdsRoomJobLine[]
  /** No word is protected: rules that block or harvest stay on Ask me. Null: not read. */
  noWords: boolean | null
  unread: string[]
}

/** Why something may do less now than the step a person set. */
export type AdsRoomHeld = 'stopped' | 'month_limit' | 'dial_off' | 'dial_ask' | 'dial_watch' | 'server'
export interface AdsRoomNow { step: AdsRoomStep; held: AdsRoomHeld | null }

const lower = (a: AdsRoomStep, b: AdsRoomStep): AdsRoomStep => (roomRank(a) <= roomRank(b) ? a : b)

/**
 * How far a helper goes NOW: the lowest of its own step, what the server allows, and the switch of its shop. The switch of a shop
 * on "Ask me" turns Auto into a question; one that cannot ask then only watches. A guard goes on while everything else is
 * stopped. A rule of one eBay market stands still while the month limit of that market is used up. `dial` null: the switch could not be read,
 * and Nexus acts as on "Ask me".
 */
export function nowOf(h: Pick<AdsRoomHelper, 'switchedAt' | 'atMost' | 'canAsk'> & Partial<Pick<AdsRoomHelper, 'market'>>, step: AdsRoomStep, dial: AdsRoomDial | null): AdsRoomNow {
  const byServer = h.atMost ? lower(step, h.atMost) : step
  const own: AdsRoomNow = { step: byServer, held: byServer === step ? null : 'server' }
  if (h.switchedAt === 'fixed' || byServer === 'OFF') return own
  if (dial?.stopped) return { step: 'OFF', held: 'stopped' }
  if (h.market && dial?.markets?.some((m) => m.market === h.market)) return { step: 'OFF', held: 'month_limit' }
  const at = dial?.step ?? 'ASK'
  if (at === 'OFF') return { step: 'OFF', held: 'dial_off' }
  if (at !== 'AUTO' && byServer === 'AUTO') return h.canAsk ? { step: 'ASK', held: 'dial_ask' } : { step: 'WATCH', held: 'dial_watch' }
  return own
}

/** How many of the list work alone, ask, or only watch or are off, now. One that only tells somebody is not "alone". */
export function countRoom(helpers: readonly AdsRoomHelper[], dials: { amazon: AdsRoomDial | null; ebay: AdsRoomDial | null }): { alone: number; ask: number; watch: number; off: number } {
  const out = { alone: 0, ask: 0, watch: 0, off: 0 }
  for (const h of helpers) {
    const { step } = nowOf(h, h.step, dials[h.channel])
    if (step === 'AUTO' && !h.onlyTells) out.alone++
    else if (step === 'ASK') out.ask++
    else if (step === 'OFF') out.off++
    else out.watch++
  }
  return out
}

/** One look of a helper, in the window "Last runs". */
export interface AdsRoomRun { id: string; at: string; result: 'done' | 'failed' | 'nothing' | 'running'; tookMs: number | null; said: string | null; byHand: boolean }
/** How far a rule is on its way to Auto. */
export interface AdsRoomProof { days: number; daysNeeded: number; checks: number; checksNeeded: number; finds: number; findsNeeded: number; /** What else is missing, in the server's words. */ other: string[] }

/** GET /advertising/room/helper?id= — what the window of one helper shows beside its line. */
export interface AdsRoomOne {
  id: string
  /** A rule: what it does, in one sentence; null: nothing is known, or this person may not see its amounts. */
  says: string | null
  nextAt: string | null
  proof: AdsRoomProof | null
  runs: { list: AdsRoomRun[]; days: number; count: number; failed: number; byHand: number } | null
  /** Its own limits: `key` is what the page has words for. `edit`: a person may change it here. */
  limits: Array<{ key: string; value: number | string | null; unit: 'count' | 'money' | 'percent' | 'word'; edit: boolean }>
  scope: { market: string | null; portfolioId: string | null; campaignId: string | null; productId: string | null; picked: number | null } | null
  every: string | null
  next: string[]
  /** For a technician. */
  job: string | null
  server: string | null
  /** It can be started by hand; `held`: why not now. */
  run: { job: string; held: string | null } | null
}

/** GET /advertising/room/campaigns — by campaign: the limit for a person's own bids (times the usual price of a click), and who locked a part. */
export interface AdsRoomCampaigns {
  own: Record<string, number>
  locks: Record<string, { by: string | null; at: string | null; note: string | null }>
}

/** GET /advertising/room/next — the next 24 hours. Plans know their hour; rules only know when they look. */
export interface AdsRoomNextLine {
  id: string
  at: string
  /** `special`: a plan for one date stands over the week. `rules`: they look, nobody knows what they will find. `limit`: what was paused at a month limit comes back. */
  kind: 'plan' | 'special' | 'budget' | 'rules' | 'limit'
  job: AdsRoomJob
  name: string
  /** The level that begins; null: nothing holds the hour. */
  to: string | null
  /** Budget schedules: "incPct 50", "decPct 20", "set 30", "times 1.5"; null: the old budget comes back. */
  change: { how: 'incPct' | 'decPct' | 'set' | 'times'; value: number } | null
  /** Campaigns; for rules: how many of them look. */
  n: number
  /** Bids go very low, and until when. */
  low: boolean
  until: string | null
  /** The old bids or the old budgets come back. */
  back: boolean
  /** The level has no highest click price. */
  noCap: boolean
  href: string
}
/** When a helper looks: `id` is the one of AdsRoomHelper. */
export interface AdsRoomLooks { id: string; every: string | null; fires: number | null; next: string | null }
export interface AdsRoomNext {
  at: string
  timezone: string
  /** 24 of them, from the hour of now. */
  hours: Array<{ at: string; n: number }>
  lines: AdsRoomNextLine[]
  looks: AdsRoomLooks[]
  unread: string[]
}
