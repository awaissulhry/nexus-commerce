/**
 * The Control room in words, and what a person has picked and not saved yet. Pure (`model.vitest.test.ts`): the server says what is
 * true (GET /advertising/room/helpers), this file says it in the words of the page.
 */
import type { AdsRoom, AdsRoomClosed, AdsRoomDial, AdsRoomHeld, AdsRoomHelper, AdsRoomJob, AdsRoomKind, AdsRoomNow, AdsRoomStep, AdsRoomTrouble } from '@nexus/shared/ads-room'
import { ADS_ROOM_JOBS, ADS_ROOM_STEPS, nowOf, roomRank } from '@nexus/shared/ads-room'
import type { ClaudeRule, ClaudeRules, ClaudeTrust } from '@/app/settings/ai/claude/claudeWords'
import { monthSpent } from '@nexus/shared/ads-ebay-stop'
import { plainWords } from '../../../_shared/serverWords'
import { dayWords } from '../../../campaigns/_manager/format'
import { plural } from '../../../_today/values'
import { CLAUDE_AD_TOOLS } from '../claudeKinds'

export const AI_HIDDEN = 'What Claude may do is hidden from you: you need the permission to see the AI'
export const ADS = '/marketing/ads', RULES = `${ADS}/rules-automation`, ROOM = `${RULES}/control-room`, LIMITS = `${ADS}/settings?tab=limits`
export const WORD: Readonly<Record<AdsRoomStep, string>> = { OFF: 'Off', WATCH: 'Watch', ASK: 'Ask me', AUTO: 'Auto' }
export const SAYS: Readonly<Record<AdsRoomStep, string>> = { OFF: 'It does nothing', WATCH: 'It writes down what it would do, and changes nothing', ASK: 'Each change waits for your yes', AUTO: 'It changes your ads by itself, inside its limits' }
/** The one that goes furthest first. */
export const ORDER: readonly AdsRoomStep[] = ['AUTO', 'ASK', 'WATCH', 'OFF']
export const SHOP = { amazon: 'Amazon', ebay: 'eBay' } as const

export const JOB: Readonly<Record<AdsRoomJob, { name: string; says: string; href: string | null }>> = {
  bids: { name: 'Bids', says: 'Raise and lower what you pay for a click', href: `${RULES}/bid` }, hours: { name: 'Hourly bids', says: 'Push in good hours, rest at night', href: `${RULES}/dayparting` },
  budgets: { name: 'Budgets', says: 'Move money to what sells, keep the month', href: `${RULES}/budget` }, places: { name: 'Placements', says: 'Pay more for the places that sell', href: `${RULES}/placement` },
  harvest: { name: 'Keyword harvest', says: 'Make good searches keywords of their own', href: `${RULES}/keyword-harvest` }, blocks: { name: 'Negative targeting', says: 'Block searches that only cost money', href: `${RULES}/negative-targeting` },
  goals: { name: 'AI goals', says: 'Give a product and a goal, Nexus does the rest', href: `${ADS}/ai-advertising` }, claude: { name: 'Claude', says: 'What Claude may do in a chat with you', href: null },
  guards: { name: 'Guards', says: 'They watch the others and stop them', href: LIMITS },
}
export const KIND: Readonly<Record<AdsRoomKind | 'claude', { one: string; many: string }>> = {
  rule: { one: 'Rule', many: 'Rules' }, plan: { one: 'Plan', many: 'Plans' }, nexus: { one: 'Nexus', many: 'Nexus itself' }, brain: { one: 'Brain', many: 'Brain' }, goal: { one: 'Goal', many: 'AI goals' }, claude: { one: 'Claude', many: 'Claude' }, seen: { one: 'Seen', many: 'Only seen in the log' },
}
/** The helpers that Nexus brings, as a person knows them. One that is not here keeps the name the server gives it. */
export const ENGINE: Readonly<Record<string, { name: string; says: string }>> = {
  'rank-defend': { name: 'Hourly plans, all together', says: 'Sets the bids and places of the hour you painted, every 15 minutes' }, dayparting: { name: 'Hours of the old kind', says: 'Turns campaigns on and off by the hour' },
  'budget-enforce': { name: 'Month budget', says: 'Spreads the money of the month over the days that are left' }, 'budget-schedules': { name: 'Budget schedules', says: 'Another budget on some days or hours' }, 'budget-pools': { name: 'Shared money', says: 'Moves money between campaigns that share it' },
  'auto-bid': { name: 'Goal keeper', says: 'Moves each bid to its target ACoS, every 6 hours' }, autopilot: { name: 'AI goals', says: 'Works for the goals you give it' }, 'tos-defense': { name: 'Guard top of search', says: 'Holds a place at the top, every 30 minutes' },
  'coverage-engine': { name: 'Seen on page one', says: 'Finds searches where buyers do not see you, every morning' }, 'anomaly-guard': { name: 'Emergency brake', says: 'Stops all when changes or spend jump' }, 'structural-reconcile': { name: 'Same as at the shop', says: 'Compares all with Amazon, and tells you what is different' },
  'write-delivery': { name: 'Send to Amazon', says: 'Sends the changes that you and your helpers made' }, 'fleet-analysts': { name: 'Night readers', says: 'Read your numbers at night and write down what they find' }, 'auto-undo': { name: 'Take back what made it worse', says: 'Judges each change after about a week' },
  'bid-brain': { name: 'Nexus Brain, bids', says: 'Sets the bids of its own campaigns' }, 'brain-money': { name: 'Nexus Brain, budgets', says: 'Sets the budgets of its own products' }, 'brain-state': { name: 'Nexus Brain, long pauses', says: 'Pauses for a stop of 3 days or more, and starts again' },
  'brain-negatives': { name: 'Nexus Brain, blocks', says: 'Blocks searches that waste money, and brings them back' }, 'brain-harvest': { name: 'Nexus Brain, harvest', says: 'Makes searches that sold keywords' }, 'brain-strategy': { name: 'Nexus Brain, way of bidding', says: 'Tests how Amazon may move your bids' },
  'brain-hours': { name: 'Nexus Brain, hours', says: 'Paints the best hours, and asks you' }, 'brain-structure': { name: 'Nexus Brain, new campaigns', says: 'Proposes campaigns for one keyword, and asks you' }, 'brain-cycle': { name: 'Nexus Brain, once a day', says: 'Runs the parts of the Brain one after the other' },
}
export const nameOf = (h: Pick<AdsRoomHelper, 'key' | 'name'>): string => (h.key && ENGINE[h.key]?.name) || h.name

/** "It paused 3 campaigns at the month limit, until 1 January". */
export const limitHeldWords = (h: { n: number; until: string }, stopped = false): string => `It paused ${plural(h.n, 'campaign')} at the month limit, ${stopped ? `and brings ${h.n === 1 ? 'it' : 'them'} back only after you press Start` : `until ${dayWords(h.until)}`}`
/** Under the name: what it reaches and how much it may do, or what it is. `bad`: it can do nothing. */
export function underName(h: AdsRoomHelper, of: number, stopped = false): { words: string; more?: string; bad?: true } {
  if (h.kind === 'seen') return { words: 'It wrote to your ads. It has no switch: we only see it in the log' }
  if (h.reach?.n === 0) return { words: '0 campaigns. It can do nothing', bad: true }
  const more = h.perDay != null ? `at most ${h.perDay.toLocaleString('en-GB')} a day` : undefined
  if (h.reach && h.key !== 'auto-undo') return { words: h.reach.of > 0 || of > 0 ? `${h.reach.n.toLocaleString('en-GB')} of ${(h.reach.of || of).toLocaleString('en-GB')} campaigns` : `${h.reach.n} campaigns`, ...(more ? { more } : {}) }
  if (h.holds) return { words: limitHeldWords(h.holds, stopped) }
  if (h.key) return { words: ENGINE[h.key]?.says ?? 'Part of Nexus' }
  return { words: h.channel === 'ebay' ? `eBay${h.market ? '' : ', all markets'}` : 'All campaigns', ...(more ? { more } : {}) }
}

// ── the steps ────────────────────────────────────────────────────────────────────────────────────────

/** Why a step is closed: one line in the list, one sentence in the window. */
export function closedWords(c: AdsRoomClosed | null, h: Pick<AdsRoomHelper, 'kind'>): { short: string; why: string } | null {
  if (!c) return null
  if (c.why === 'proof') return c.daysLeft ? { short: `Auto opens in ${c.daysLeft} ${c.daysLeft === 1 ? 'day' : 'days'}`, why: 'Auto opens when it has shown what it does.' } : { short: 'Auto is still closed', why: 'It must run on Watch or Ask me first, and find something.' }
  if (c.why === 'cannot_ask') return { short: 'It cannot ask you', why: 'It makes no questions for you. It only looks, or it works alone.' }
  if (c.why === 'only_two') return { short: 'Only Off and Auto', why: 'It works, or it is off. It never asks.' }
  if (c.why === 'no_watch') return { short: 'eBay rules have no Watch', why: 'A rule of eBay is off, asks you, or works alone.' }
  if (c.why === 'no_words') return { short: 'No protected words yet', why: 'It may block searches. Protect your brand words first, then Auto can open.' }
  if (c.why === 'server') return { short: 'Nexus holds it here', why: 'All of Nexus holds it at this step. Only a new version of Nexus changes that.' }
  if (c.why === 'own_yes') return { short: 'Auto is not open yet', why: 'Auto for this one needs its own yes. It is not open on a page.' }
  if (c.why === 'plan_sets_it') return { short: 'An hourly plan sets this', why: 'An hourly plan sets the same thing, so this one may only ask.' }
  if (c.why === 'said') return { short: 'Auto is closed', why: c.said }
  return { short: 'A person says yes to each', why: h.kind === 'rule' ? 'What it does is hard to see later, so a person decides each one.' : 'A person always decides here.' }
}
/** What holds it now, under its switch. Null: it does what you set. */
export function heldWords(now: AdsRoomNow, shop: 'amazon' | 'ebay', set: AdsRoomStep): string | null {
  const say: Record<AdsRoomHeld, string> = {
    stopped: 'Now stopped', month_limit: 'Now stopped: its market reached the month limit', dial_off: `Now off: ${SHOP[shop]} is Off`, dial_ask: `Now it asks: ${SHOP[shop]} is on Ask me`, dial_watch: `Now it only watches: ${SHOP[shop]} is on Ask me`, server: `Now ${WORD[now.step]}: all of Nexus holds it there`,
  }
  return now.held && now.step !== set ? say[now.held] : null
}
export const TROUBLE: Readonly<Record<AdsRoomTrouble, { word: string; says: string }>> = {
  failed: { word: 'Many looks failed', says: 'More than one of five looks in 7 days failed. “Last runs” says why.' }, late: { word: 'It is late', says: 'It did not look when it should.' }, never_ran: { word: 'It never looked', says: 'It is on, and it has not looked once.' },
  no_campaign: { word: 'No campaign', says: 'It has no campaign, so it can do nothing.' }, product_gone: { word: 'Its product is gone', says: 'The product it was made for is not in Nexus any more. Choose another one, or archive it.' }, nothing_set_up: { word: 'Nothing to work on', says: 'It is on Auto, and nothing is set up for it.' },
}

// ── Claude: its kinds of change, in four lines ───────────────────────────────────────────────────────

export interface ClaudeLine { id: string; name: string; tools: ClaudeRule[]; week: number }
const CLAUDE_GROUPS: ReadonlyArray<{ id: string; name: string; tools: readonly string[] }> = [
  { id: 'c1', name: 'Change bids, budgets, places', tools: ['set-target-bid', 'bulk-ad-bid-change', 'set-campaign-budget', 'set-placement-multipliers', 'set-campaign-target-acos', 'suppress-campaign', 'restore-campaign'] },
  { id: 'c2', name: 'Block and add searches', tools: ['create-negative-keyword', 'graduate-keyword'] },
  { id: 'c3', name: 'New campaigns and rules', tools: ['create-ad-campaign', 'save-ad-rule', 'turn-up-automation', 'tune-ad-engine', 'decide-automation-suggestions'] },
  { id: 'c4', name: 'Pause, start, archive, take back', tools: ['set-campaign-live-writes', 'undo-ad-change', 'pause-ads', 'enable-ads', 'archive-ads'] },
]
/** Every kind stands in one of the four; a kind of the ads that nobody put in one stands in the last. */
export function claudeLines(rules: Pick<ClaudeRules, 'tools'> | null): ClaudeLine[] {
  if (!rules) return []
  const known = new Set(CLAUDE_GROUPS.flatMap((g) => g.tools)), ads = new Map(rules.tools.filter((t) => CLAUDE_AD_TOOLS.some((a) => a.tool === t.name)).map((t) => [t.name, t]))
  return CLAUDE_GROUPS.map((g, i) => ({ id: g.id, name: g.name, week: 0, tools: [...g.tools, ...(i === CLAUDE_GROUPS.length - 1 ? [...ads.keys()].filter((n) => !known.has(n)) : [])].flatMap((n) => ads.get(n) ?? []) })).filter((g) => g.tools.length > 0)
}
const CLAUDE_STEP: Readonly<Record<ClaudeTrust, AdsRoomStep>> = { off: 'OFF', ask: 'ASK', confirm: 'ASK', watch: 'ASK', auto: 'AUTO' }
/** What a kind of Claude may do now: paused, or a stop of the shop, turns Auto into a question. */
export const claudeNow = (t: Pick<ClaudeRule, 'level'>, held: boolean): AdsRoomStep => { const s = CLAUDE_STEP[t.level]; return s === 'AUTO' && held ? 'ASK' : s }
/** "6 ask you, 1 is watched". */
export function claudeSays(tools: ReadonlyArray<Pick<ClaudeRule, 'level'>>): string {
  const n = (l: ClaudeTrust) => tools.filter((t) => t.level === l).length, all = tools.length, off = n('off')
  if (off === all) return all === 1 ? 'It is off' : `All ${all} are off`
  return [n('auto') && `${n('auto')} on Auto`, n('ask') && `${n('ask')} ${n('ask') === 1 ? 'asks' : 'ask'} you`, n('confirm') && `${n('confirm')} with a code`, n('watch') && `${n('watch')} ${n('watch') === 1 ? 'is' : 'are'} watched`, off && `${off} off`].filter(Boolean).slice(0, 3).join(', ')
}

// ── the draft: what a person picked and has not saved ────────────────────────────────────────────────

export type Draft = Readonly<Record<string, AdsRoomStep>>
export const mayPick = (h: AdsRoomHelper, s: AdsRoomStep): boolean => h.steps.includes(s)
export function pick(draft: Draft, h: AdsRoomHelper, s: AdsRoomStep): Draft {
  if (!mayPick(h, s) && s !== h.step) return draft
  const { [h.id]: _was, ...rest } = draft
  return s === h.step ? rest : { ...rest, [h.id]: s }
}
export const pickMany = (draft: Draft, list: readonly AdsRoomHelper[], s: AdsRoomStep): Draft => list.reduce((d, h) => pick(d, h, s), draft)
/** After a new reading: what is saved already, or cannot be picked any more, leaves the draft. */
export const tidy = (draft: Draft, list: readonly AdsRoomHelper[]): Draft => {
  const by = new Map(list.map((h) => [h.id, h])), left = Object.entries(draft).filter(([id, s]) => { const h = by.get(id); return !!h && h.step !== s && mayPick(h, s) })
  return left.length === Object.keys(draft).length ? draft : Object.fromEntries(left)
}
/** One line of "Look and save". `raise`: it will change ads by itself, so it needs the tick. */
export function changeOf(h: AdsRoomHelper, to: AdsRoomStep, dial: AdsRoomDial | null): { id: string; where: string; what: string; now: string; next: string; note?: string; raise?: boolean } {
  const after = nowOf(h, to, dial), held = heldWords(after, h.channel, to), up = to === 'AUTO' && !h.onlyTells
  const does = up ? `Changes ${h.reach ? `${h.reach.n.toLocaleString('en-GB')} campaigns` : h.channel === 'ebay' ? 'your eBay ads' : 'your ads'} by itself${h.perDay != null ? `, at most ${h.perDay} times a day` : ''}` : to === 'OFF' ? BRAKE[h.key ?? ''] ?? 'What it changed before stays' : null
  return { id: h.id, where: nameOf(h), what: 'Step', now: WORD[h.step], next: WORD[to], ...(does || held ? { note: [does, held].filter(Boolean).join('. ') } : {}), ...(up && roomRank(to) > roomRank(h.step) ? { raise: true } : {}) }
}
/** Switched off, these let something happen that they hold back now. */
const BRAKE: Readonly<Record<string, string>> = {
  'budget-enforce': 'Nobody stops a month that goes over its money', 'rank-defend': 'The bids and places of this hour stay as they are, also the high ones', 'auto-undo': 'A change that made things worse stays as it is',
}

// ── the list: search and filters ─────────────────────────────────────────────────────────────────────

export type Show = 'AUTO' | 'ASK' | 'quiet' | null
export interface Chosen { q: string; kind: string[]; market: string[]; now: AdsRoomStep[]; reach: '' | 'all' | 'part' | 'ready' | 'never' | 'trouble'; by: '' | 'person' | 'nexus' }
export const NONE: Chosen = { q: '', kind: [], market: [], now: [], reach: '', by: '' }
export const picksOn = (f: Chosen, show: Show): boolean => !!(show || f.q.trim() || f.kind.length || f.market.length || f.now.length || f.reach || f.by)
const fitsShow = (show: Show, now: AdsRoomStep, tells: boolean) => !show || (show === 'quiet' ? now === 'OFF' || now === 'WATCH' || (now === 'AUTO' && tells) : now === show && !(show === 'AUTO' && tells))
export function fits(h: AdsRoomHelper, now: AdsRoomStep, f: Chosen, show: Show): boolean {
  const words = `${nameOf(h)} ${h.name} ${h.key ? ENGINE[h.key]?.says ?? '' : ''} ${JOB[h.job].name} ${SHOP[h.channel]}`.toLowerCase(), whole = h.reach === null && h.kind !== 'seen'
  return fitsShow(show, now, h.onlyTells) && (!f.q.trim() || words.includes(f.q.trim().toLowerCase())) && (!f.kind.length || f.kind.includes(h.kind)) && (!f.market.length || h.market === null || f.market.includes(h.market)) && (!f.now.length || f.now.includes(now))
    && (!f.reach || (f.reach === 'all' ? whole : f.reach === 'part' ? !whole : f.reach === 'ready' ? h.ready : f.reach === 'never' ? !h.lastAt : h.trouble !== null)) && (!f.by || h.madeBy === f.by)
}
export function claudeFits(line: ClaudeLine, f: Chosen, show: Show, held: boolean): boolean {
  const nows = line.tools.map((t) => claudeNow(t, held))
  return (!show || nows.some((s) => fitsShow(show, s, false))) && (!f.q.trim() || `${line.name} claude`.toLowerCase().includes(f.q.trim().toLowerCase())) && (!f.kind.length || f.kind.includes('claude')) && (!f.now.length || nows.some((s) => f.now.includes(s))) && !f.reach && (!f.by || f.by === 'person')
}
export type Asked = Readonly<Record<'amazon' | 'ebay', { on: boolean; markets: readonly string[] | null }>>
const sameMarket = (m: string): string => (m === 'GB' ? 'UK' : m)
/** Does it work in the chosen places? One for all markets works in each of them; the guards of Nexus always stand there. */
export const inPlaces = (h: AdsRoomHelper, asked: Asked): boolean => { const a = asked[h.channel]; return a.on ? !a.markets || h.market === null || a.markets.some((m) => sameMarket(m) === sameMarket(h.market!)) : h.job === 'guards' && h.kind === 'nexus' }

/** The jobs in their order, each with the helpers that fit. A job without one is no line. */
export const byJob = (list: readonly AdsRoomHelper[]): Array<{ job: AdsRoomJob; rows: AdsRoomHelper[] }> => ADS_ROOM_JOBS.map((job) => ({ job, rows: list.filter((h) => h.job === job) })).filter((x) => x.rows.length > 0)
/** "2 Auto · 3 Ask me": how many stand where. */
export function mixOf(steps: readonly AdsRoomStep[]): Array<{ step: AdsRoomStep; n: number }> { return ORDER.map((step) => ({ step, n: steps.filter((s) => s === step).length })).filter((x) => x.n > 0) }

// ── the card on top ──────────────────────────────────────────────────────────────────────────────────

export type Shop = 'amazon' | 'ebay'
/** What a stop means there. On eBay it holds everything, also a person's own change; on Amazon the guards may still put a bid low. */
const STOPPED: Readonly<Record<Shop | 'both', string>> = {
  amazon: 'Nothing raises or adds to your ads there. Bids may still go down. Low bids come back after you press Start.',
  ebay: 'Nothing changes on eBay until you press Start, not even by you. The ads go on.',
  both: 'Nothing raises or adds to your ads. On Amazon bids may still go down, and low bids come back after you press Start. On eBay nothing changes until then, not even by you.',
}
export interface Head { tone: 'on' | 'held' | 'stopped' | 'unread'; title: string; says: string }
/** What the whole of Nexus does now, in one line. It never says "on" about something that nobody could read. */
export function headOf(r: Pick<AdsRoom, 'amazon' | 'ebay'> | null, n: { alone: number; ask: number; today: number | null } | null, since: string | null): Head {
  if (!r) return { tone: 'unread', title: 'Reading the switches', says: '' }
  const { amazon: a, ebay: e } = r
  if (!a || !e) return { tone: 'unread', title: a || e ? `Not sure if ${a ? 'eBay' : 'Amazon'} is on` : 'Not sure if Nexus is on', says: 'The state could not be read. Until it can, Nexus acts as if it is on Ask me.' }
  if (a.serverStop) return { tone: 'stopped', title: 'Everything is stopped for all of Nexus', says: 'The emergency switch of the server is on. Nobody can start it from a page.' }
  const both = a.stopped && e.stopped, one = a.stopped ? a : e.stopped ? e : null, counts = n ? `${n.today != null ? `${n.today.toLocaleString('en-GB')} ${n.today === 1 ? 'change' : 'changes'} today. ` : ''}${n.alone} ${n.alone === 1 ? 'helper works' : 'helpers work'} alone, ${n.ask} ${n.ask === 1 ? 'asks' : 'ask'} you first.` : 'How many work now is not known yet.'
  if (one) return { tone: both ? 'stopped' : 'held', title: both ? 'Everything is stopped' : a.stopped ? 'Amazon is stopped, eBay is on' : 'eBay is stopped, Amazon is on', says: `${stopWords(one, since)} ${STOPPED[both ? 'both' : a.stopped ? 'amazon' : 'ebay']}` }
  const low = (['amazon', 'ebay'] as const).filter((c) => (c === 'amazon' ? a : e).step !== 'AUTO')
  if (a.test) return { tone: 'held', title: 'Nexus is on, in the test account', says: counts }
  if (!low.length) return { tone: 'on', title: 'Nexus is on', says: `${counts} No helper goes further than these three switches.` }
  const said = low.map((c) => `${SHOP[c]} ${(c === 'amazon' ? a : e).step === 'OFF' ? 'is Off' : 'asks you first'}`).join(', ')
  return { tone: 'held', title: `Nexus is on. ${said}`, says: a.step === 'ASK' ? 'Rules ask you. Plans and the month budget cannot ask, so they only watch. Low bids still come back.' : counts }
}
export const stopWords = (d: AdsRoomDial, since: string | null): string => `${d.bySelf ? 'Nexus stopped it by itself' : d.by ? `By ${d.by}` : 'Stopped'}${since ? `, ${since}` : ''}${d.why && !/^Stopped with Stop all$|^operator halt$/i.test(d.why) ? `: ${monthSpent(d.why) ?? d.why.replace(/\.$/, '')}` : ''}.`

/** What a new place of a switch means, before it is saved. */
export const DIAL_MEANS: Readonly<Record<Shop, Partial<Record<AdsRoomStep, ReadonlyArray<readonly [string, string]>>>>> = {
  amazon: {
    OFF: [['Rules, plans, month budget, Brain', 'Stop. Nothing changes your ads by itself'], ['Bids that go down', 'Still possible: a switch never holds a bid high'], ['Low bids of now', 'Stay low until you raise this switch']],
    ASK: [['Rules and goals on Auto', 'Ask you before each change'], ['Plans, month budget', 'Only watch: they cannot ask'], ['Bids that are low now', 'Still come back to the old bid']],
    AUTO: [['Rules, plans, month budget, Brain', 'Work alone if they are on Auto, inside your limits'], ['Helpers on Off, Watch or Ask me', 'Stay where they are']],
  },
  ebay: { OFF: [['Rules of eBay', 'Stop. Rates and bids stay as they are']], ASK: [['Rules of eBay on Auto', 'Ask you before each change']], AUTO: [['Rules of eBay on Auto', 'Work alone, inside your limits'], ['Rules on Off or Ask me', 'Stay where they are']] },
}
/** What begins when one shop alone is started again: at the step its switch has. */
export const startSays = (shop: Shop, step: AdsRoomStep): ReadonlyArray<readonly [string, string]> => [
  [shop === 'amazon' ? 'Rules, plans, month budget, Brain' : 'Rules of eBay', step === 'AUTO' ? 'Work alone if they are on Auto' : step === 'OFF' ? 'Stay quiet: the switch is on Off' : 'Ask you, or only watch: the switch is on Ask me'],
  ...(shop === 'amazon' && step !== 'OFF' ? [['Bids that are low now', 'Go back to the old bid'] as const] : []), ...(shop === 'ebay' ? [['Your own changes on eBay', 'Work again'] as const] : []), ['Questions that wait', 'Still wait for you'],
]
/** The word of a step at the shop's own switch. */
export const DIAL_WORD: Readonly<Record<'OFF' | 'ASK' | 'AUTO', 'OFF' | 'SUGGEST' | 'AUTO'>> = { OFF: 'OFF', ASK: 'SUGGEST', AUTO: 'AUTO' }

/** The lines of the change log that this helper wrote; null: the log does not say which one it was. */
export function logOf(h: Pick<AdsRoomHelper, 'id' | 'key' | 'kind' | 'channel' | 'name'>): { query: string; exact: boolean } {
  if (h.channel === 'ebay') return { query: 'channels=ebay&maker=rule', exact: false }
  if (h.kind === 'rule') return { query: `by=${encodeURIComponent(h.id.slice('rule:'.length))}`, exact: true }
  if (h.kind === 'brain') return { query: 'maker=brain', exact: h.key === null }
  if (h.key === 'budget-enforce') return { query: 'maker=budget', exact: true }
  if (h.key === 'rank-defend' || h.key === 'dayparting') return { query: 'maker=plan&hourly=1', exact: true }
  return { query: `by=${encodeURIComponent((h.key ?? h.name).replace(/-/g, ' '))}`, exact: true }
}
/** These gave something away before and take it back also while their shop only asks; a stop still lets their bids go down. */
const GIVES: Readonly<Record<string, { ask: string; stopped: string | null }>> = {
  'rank-defend': { ask: 'It still gives back the bids that it had put low', stopped: 'It may still put bids to the lowest' }, dayparting: { ask: 'It still gives back the bids and places that it had put low', stopped: 'It may still put bids to the lowest' },
  'budget-enforce': { ask: 'It still gives back the bids that it had put low', stopped: 'It may still put bids to the lowest, and pause Brands, when the money of the month is spent' }, 'budget-schedules': { ask: 'It still gives back a budget that it had changed', stopped: null },
}
/** What "Run now" does to the ads, and if it needs the tick. `step`: its own step; `now`: how far it goes now. */
export function runSays(h: Pick<AdsRoomHelper, 'key' | 'onlyTells'>, step: AdsRoomStep, now: AdsRoomNow): { says: string; ask: boolean } {
  if (now.step === 'AUTO' && !h.onlyTells) return { says: 'Each change still stays inside your limits and your switches.', ask: true }
  const g = step === 'AUTO' && h.key ? GIVES[h.key] : undefined, still = g && (now.held === 'stopped' ? g.stopped : now.held === 'dial_ask' || now.held === 'dial_watch' ? g.ask : null)
  return still ? { says: `It changes nothing new by itself now. ${still}.`, ask: true } : { says: 'It does not change your ads by itself.', ask: false }
}
export const NOT_TAKEN = 'Nexus did not take it'
/** What the server said, in words. A sentence that only names a setting of the server has no words of its own: then `or`, never the name. */
export const told = (said: string | null | undefined, or = 'The server keeps it off'): string => plainWords(said ?? '') || or
export { ADS_ROOM_STEPS }
