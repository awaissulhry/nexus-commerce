import { ebayLimitStoppedWords, ebayMarketStoppedWords, ebayStoppedWords } from '@nexus/shared/ads-ebay-stop'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { commandConflictMessage } from '@/lib/command-key'
import { NO_LINE, addedWords, codesWords, datesIn, limitsWords, plainWords, serverWords, notBackSaid } from './serverWords'

const eur = { currency: 'EUR' }
/** What a person must never read: a field, a snake_case code, an id, a cent sign, a bracket with code. */
const RAW = /¢|\b(?!eBay|iPhone|vCPM)[a-z]+[A-Z]\w*|\b[A-Za-z]+_[A-Za-z_]+|\bc[a-z0-9]{20,}\b|\bfx[a-z]+\d+|[{}<>=]|undefined|\bnull\b|T00:00/

describe('why a rule may not run alone yet', () => {
  it('no word of the engine is left in it', () => {
    const said = [
      '2 executions failed in the last 56 days. A rule that cannot complete its own runs is not a candidate for running them unattended.', '5 weeks of applied proposals, but you corrected the magnitude on 3 of them. Editing before applying is …',
      '4 clean weeks, but the last one was 70 days ago. Evidence older than 30 days describes an account that has since moved.', '1,204 matches across 4 weeks, no failures — and not one queued proposal. You have never seen …',
      '4 weeks of clean runs, and 3 proposals waiting on you. It works; you have not yet said whether you agree. Working the priced queue is what turns this into evidence.', '4 weeks of clean runs and nothing waiting. It has proposed 1 time in total — too little decided history to graduate on.',
      'Has not run inside the window. There is nothing to judge it on yet.', '1 of the 4 weeks needed, 2 proposals applied unchanged. 1 is waiting on you — deciding them is what builds the rest.',
    ].map((x) => plainWords(x))
    expect(said).toEqual(['2 looks of it failed in 56 days. It must work without a failure first', 'You said yes in 5 weeks, but 3 times with your own number. Alone it would send its number', 'Your last yes to it is more than 30 days old. Answer its next question first',
      'It never asked you anything, so nobody knows what it would do. Set it to “Ask me” first', 'It worked 4 weeks without a failure. Now answer its 3 questions: that shows if you agree with it', 'It worked 4 weeks without a failure, but asked you only once. That is too little to know if you agree with it',
      'It did not look yet in these weeks, so there is nothing to judge', 'You said yes to it in 1 of 4 weeks that it needs'])
  })
})

describe('a limit of the person', () => {
  it('says the two numbers in money, without the field and the id', () => {
    expect(serverWords('bid 935¢ exceeds the 190¢ ceiling (Campaign.maxBidCents on fxc00036)', eur)).toBe('€9.35 is over your highest bid, €1.90')
    expect(serverWords('bid 2¢ is below the 10¢ floor (Campaign.minBidCents on cmabcdefghij0123456789xyz)', { currency: 'GBP' })).toBe('£0.02 is under your lowest bid, £0.10')
    // Without the amounts, for somebody who may not see money: still words of a person, and no number.
    const bare = ['bid … exceeds the … ceiling (Campaign.maxBidCents on fxc00036)', 'bid … is below the … floor (Italy)', 'budget … exceeds Campaign.maxBudgetCents=…', 'payload value … exceeds cap …'].map((r) => serverWords(r, eur))
    expect(bare).toEqual(['The bid is over your highest bid', 'The bid is under your lowest bid', 'The budget is over your highest budget', 'It is over the most you allow in one change'])
    expect(serverWords('bid 200¢ exceeds the 120¢ ceiling (ads strategy: Helmets (IT), category, v3)', eur)).toBe('€2.00 is over your highest bid, €1.20 (from your ads strategy)')
    expect(serverWords('budget €30.00 exceeds Campaign.maxBudgetCents=€25.00 on fxc1', eur)).toBe('€30.00 is over your highest budget, €25.00')
    expect(serverWords("this would move today's budget on fxc1 from €20.00 to €10.00 — a 50% drop, past the 30%/day limit on total movement. Every writer shares this budget", eur)).toBe('From €20.00 to €10.00 is 50% less in one day. Your limit is 30% a day')
  })
  it('one line for many, each one once; no currency, no guess', () => {
    expect(limitsWords(['bid 935¢ exceeds the 190¢ ceiling (Campaign.maxBidCents on a)', 'bid 935¢ exceeds the 190¢ ceiling (Campaign.maxBidCents on b)', 'payload value 935¢ exceeds cap 500¢ (NEXUS_AMAZON_ADS_MAX_WRITE_VALUE_CENTS)'], eur)).toBe('€9.35 is over your highest bid, €1.90. €9.35 is over the most you allow in one change, €5.00')
    expect(plainWords('bid 935¢ exceeds the 190¢ ceiling (Campaign.maxBidCents on a)')).toBe('9.35 is over your highest bid, 1.90')
  })
})

it('🔴 the unit a tool counts in never comes onto a page', () => expect([plainWords('Raises the market strategy for IT: Lowest bid (cents) 5 to 30; it raises Lowest bid (cents), Most changes (actions)'), serverWords('Highest bid (cents) is too low.', eur)].filter((t) => /\((?:cents|actions|days|%)\)/.test(t))).toEqual([]))
describe('a refusal', () => {
  it('known ones have their own words', () => {
    expect(serverWords('Internal Server Error')).toBe('Nexus did not answer. Look at it again before you send it once more')
    expect(serverWords("Socks | SD | Remarketing | IT is not a Sponsored Products campaign (it is Sponsored Display). Nexus makes this change for Sponsored Products campaigns only, so nothing was sent to Amazon; make it in Amazon's advertising console")).toBe('Nexus cannot change this of Sponsored Display yet. Change it at Amazon')
    expect(serverWords('campaign fxc1 is not on the live-write allowlist (Campaign.liveBidWritesEnabled=false)')).toBe('“Nexus may write” is off for this campaign')
    expect(serverWords("A bid of €0.01 is below Amazon's minimum of €0.02 in IT, so nothing was sent to Amazon.", eur)).toBe('€0.01 is under Amazon’s lowest bid, €0.02')
    expect(serverWords('Changed since: now bid 45¢ (the screen showed bid 40¢). Nothing was written, so the newer value stands.', eur)).toBe('Somebody changed it meanwhile. It is €0.45 now, and that stays')
    // Who may not see money gets the sentence without its amounts.
    expect(serverWords('Changed since: now … (the screen showed …). Nothing was written, so the newer value stands.', eur)).toBe('Somebody changed it meanwhile, and that stays')
    const since = (now: string, by = '') => serverWords(`Changed since: now ${now}${by && `, set by ${by}`}. Undo would overwrite that newer change, so nothing was put back.`, eur)
    expect(since('normal bid €0.50', 'Lee')).toBe('Lee changed it meanwhile. The normal bid is €0.50 now, and that stays')
    expect(since('bid €0.45', 'the rule “Too dear”')).toBe('The rule “Too dear” changed it meanwhile. The bid is €0.45 now, and that stays')
    expect(since('daily budget €12.00', '“Hourly bid plans”')).toBe('“Hourly bid plans” changed it meanwhile. The budget a day is €12.00 now, and that stays')
    expect(since('normal bid €0.50', 'you')).toBe('You changed it meanwhile. The normal bid is €0.50 now, and that stays')
    const half = (mid: string, old: string) => serverWords(`Not put back: this press changed it more than once, and only its last step could go back, to ${mid}, not to ${old} from before it. Set the value that you want.`, eur)
    expect(half('bid €0.55', 'bid €0.35')).toBe('This press changed it more than once. Only its last step could go back, to €0.55, and not the value from before the press. Set the value you want'); expect(half('bid …', 'bid …')).toBe('This press changed it more than once. Only its last step could go back, and not the value from before the press. Set the value you want')
    expect(since('normal bid SEK\u00a012.00')).toBe('It was changed meanwhile. The normal bid is SEK\u00a012.00 now, and that stays')
    expect(since('ad rate 15%')).toBe('It was changed meanwhile. The ad rate is 15% now, and that stays')
    expect(since('bid €0.45, status paused', 'the Brain')).toBe('The Brain changed it meanwhile. What stands there now stays: bid €0.45, status paused')
    for (const hidden of ['…', 'normal bid …', 'something else']) expect(since(hidden, 'Lee')).toBe('Lee changed it meanwhile, and that stays')
    expect(serverWords('Changed since. Undo would overwrite that newer change, so nothing was put back.')).toBe('It was changed meanwhile, and that stays')
    expect(serverWords('1 of 3 changes not undone. Changed since: now bid €0.45. Undo would overwrite that newer change, so nothing was put back.')).toBe('It was changed meanwhile. The bid is €0.45 now, and that stays')
    expect(serverWords('rate 62% exceeds break-even 38% (pass an explicit override with a reason to force)')).toBe('62% is over what a sale earns, 38%. Say why you want it')
    expect(serverWords('dynamic cap: rate 62% exceeds break-even 38% (pass an explicit override with a reason to force)')).toBe('62% is over what a sale earns, 38%. Say why you want it')
    expect(serverWords('not_found')).toBe('It is not in Nexus any more. Read the page again')
  })
  it('🔴 the same for a person who may not see what a sale earns: the server leaves the number out, and the words stay', () => {
    expect(serverWords('rate 62% exceeds break-even (pass an explicit override with a reason to force)')).toBe('62% is over what a sale earns. Say why you want it')
    expect(serverWords('rate (hidden) exceeds break-even (pass an explicit override with a reason to force)')).toBe('It is over what a sale earns. Say why you want it')
    expect(plainWords('rate 20% is still over break-even 15.5%, but lower than the 30% it has now')).toBe('20% is still over what a sale earns, 15.5%, but lower than the 30% of now')
    expect(plainWords('rate 20% is still over break-even, but lower than the 30% it has now')).toBe('20% is still over what a sale earns, but lower than the 30% of now')
  })
  it('a bid of an hour that does not go back: one "not", and what to do', () => {
    const old = (stays: string) => `Not put back: this change is older than Nexus' note of the normal bid from before it, and it stands in an hour with bids of its own. Only the bid of this hour would go back; the normal bid would stay ${stays}. Set the bid you want, then both change.`
    expect(notBackSaid(serverWords(old('€0.45'), eur))).toBe('Not taken back: Nexus does not know the normal bid from before this change. Only the bid of this hour would go back, and your normal bid would stay €0.45. Set the bid you want by hand: then both change')
    expect(serverWords(old('…'))).toBe('Nexus does not know the normal bid from before this change. Only the bid of this hour would go back, and your normal bid would stay as it is. Set the bid you want by hand: then both change')
    expect(notBackSaid(serverWords('Not put back: a stop is on, and the Brain runs the bids of this campaign. It gives them back from its own log. Set the bid you want: the Brain keeps that one.'))).toBe('Not taken back: A stop is on, and the Brain runs the bids of this campaign: it gives them back itself. Set the bid you want: the Brain keeps that one')
    expect(notBackSaid(serverWords('Not put back: it was changed after this yes, now bid €0.60. Nothing was written.'))).toBe('Not taken back: it was changed after this yes, now bid €0.60. Nothing was written')
  })
  it('the server says a stopped eBay in these words already: they stay as they are', () => {
    for (const why of ['spend ceiling breached for EBAY_DE', 'Stopped with Stop all', 'eBay stopped in the Control room', 'Prices are wrong today (see the list)', null]) expect(serverWords(ebayStoppedWords(why))).toBe(ebayStoppedWords(why))
    expect(serverWords(ebayMarketStoppedWords('EBAY_GB'))).toBe('All ads of eBay United Kingdom are stopped by the switch of this market')
    for (const words of [ebayLimitStoppedWords('EBAY_IT'), ebayLimitStoppedWords('EBAY_GB', true)]) expect(serverWords(words)).toBe(words)
    expect(serverWords('month limit is reached for EBAY/EBAY_IT — ad writes in this market are halted until the 1st or a higher limit')).toBe(ebayLimitStoppedWords('EBAY_IT'))
    expect(serverWords('kill switch is ON for EBAY/EBAY_IT — all ad writes are halted')).toBe('All ads of eBay Italy are stopped by the switch of this market')
  })
  it('the stop of eBay says why, and where it starts again', () => {
    const said = (why: string | null) => serverWords(`eBay ads automation state is HALTED${why === null ? '' : ` (${why})`} — writes blocked`), room = 'Start it again in the Control room first'
    // The money of the month, with its market: it does not start in the Control room.
    expect(said('spend ceiling breached for EBAY_DE')).toBe('eBay ads automation stopped itself: the money of the month for eBay Germany is used up. Raise its limit in the eBay rules, then start it there')
    expect(said('spend ceiling breached for EBAY_IT (€1,012.40 ≥ €1,000.00)')).toBe('eBay ads automation stopped itself: the money of the month for eBay Italy is used up. Raise its limit in the eBay rules, then start it there')
    expect(said('Stopped with Stop all')).toBe(`eBay ads automation was stopped with “Stop all”. ${room}`)
    expect(said('eBay stopped in the Control room')).toBe(`eBay ads automation was stopped in the Control room. Start it again there first`)
    // A reason nobody gave words yet is shown as it is; one that is only code, or none, is told and not left out.
    expect(said('Prices are wrong today (see the list)')).toBe('eBay ads automation is stopped. The reason: “Prices are wrong today (see the list)”. Look at that first, then start it again in the Control room')
    expect(said('halt_code=17')).toBe('eBay ads automation is stopped, for a reason that Nexus has no plain words for. Look at it in the Control room first')
    for (const none of ['no reason recorded', 'operator halt', null]) expect(said(none)).toBe(`eBay ads automation is stopped, and nobody wrote down why. ${room}`)
  })
  it('an unknown one stands after who said no, never with code', () => {
    expect(serverWords('target group is busy (entityId=cmabcdefghij0123456789xyz)')).toBe('Nexus said no. Target group is busy')
    expect(serverWords('Amazon refused it: {"code":"MALFORMED_VALUE","details":"The name has a sign that is not allowed"}')).toBe('Amazon said no. The name has a sign that is not allowed')
    expect(serverWords('SOME_NEW_CODE')).toBe('Nexus said no, without a reason')
    expect(serverWords(undefined, { status: 400 })).toBe('Nexus said no, without a reason')
    expect(serverWords(undefined, { status: 502 })).toMatch(/did not answer/)
  })
  it('a sentence written for a person stays, with money and dates of a person', () => {
    expect(serverWords('The stock of “SP_AUTO_2026” comes on 2027-01-15T00:00:00.000Z.')).toBe('The stock of “SP_AUTO_2026” comes on 15 Jan 2027')
    expect(datesIn('from 2026-12-01 to 2027-01-15T00:00:00.000Z')).toBe('from 1 Dec 2026 to 15 Jan 2027')
  })
})

describe('what else the shop says', () => {
  it('codes of the shop, and what was added', () => {
    expect(codesWords(['CAMPAIGN_PAUSED', 'PORTFOLIO_OUT_OF_BUDGET', 'CAMPAIGN_PAUSED', 'SOMETHING_NEW'])).toBe('the campaign is paused, the cap of the portfolio is reached')
    expect([addedWords({ added: true }), addedWords({ added: false, savedOnly: true, reason: null }), addedWords({ added: false, reason: 'not_found' })]).toEqual(['–', 'Amazon does not have it yet', 'It is not in Nexus any more. Read the page again'])
    expect(['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'].map((x) => serverWords(x))).toEqual(Array(3).fill(NO_LINE))
    expect([commandConflictMessage('running', 'add'), commandConflictMessage('reused', 'add')].map((x) => serverWords(x))).toEqual(['It is on its way already. Wait a little, then look at the list', 'Not sent: another one was on its way. Look at the list, then try again'])
    expect(['No local ad group for externalAdGroupId=fxg00335', 'No adTarget.id in context', 'No ad group in context to scope the negative to — set scope:"CAMPAIGN" explicitly to negate campaign-wide'].map((x) => serverWords(x))).toEqual(Array(3).fill('What it asks about is not in Nexus any more. Say No, and the rule looks again'))
    expect(serverWords(serverWords('target group is busy'))).toBe('Nexus said no. Target group is busy')
  })
})

// The sentences are read from the code of the API: a new one can never come to the page as it is.
const api = join(__dirname, '../../../../../../api/src'), there = existsSync(api)
const SOURCES = ['services/advertising/ads-write-gate.ts', 'services/advertising/ads-mutation.service.ts', 'services/advertising/ads-create.service.ts', 'services/advertising/rollback.service.ts', 'services/advertising/ads-negative-kw.service.ts', 'services/advertising/ads-portfolio.service.ts', 'services/advertising/campaign-guardrail.service.ts', 'services/marketing/ebay-ads-write.service.ts', 'services/marketing/ebay-campaign-policy.service.ts', 'routes/ebay-ads.routes.ts', 'routes/advertising-one.routes.ts']
const said = (file: string): string[] => [...readFileSync(join(api, file), 'utf8').matchAll(/\b(?:reason|error|blocked|message): *(`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*')/g)].map((m) => m[1]!.slice(1, -1).replace(/\\'/g, "'").replace(/\$\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '42'))
it.runIf(there).each(SOURCES)('%s: nothing of it is shown raw', (file) => {
  const all = said(file)
  expect(all.length).toBeGreaterThan(0)
  expect(all.map((s) => serverWords(s, eur)).filter((s) => RAW.test(s))).toEqual([])
})

it('says what kept the yes to a question from going', () => {
  expect(serverWords('Refused by "protect converting search terms": "blue lamp" converted 3 orders (€78.39) in IT, DE in the last 30 days. Negating it would block a term that is earning.', eur)).toBe('“blue lamp” sold 3 times in the last 30 days (€78.39), counted over all your campaigns, so it is not blocked')
  expect(serverWords('This change can no longer be applied: Blue lamps (a test) is Off, and a rule that is Off changes nothing. Switch it back on; if the change still holds, it will propose it again.', eur)).toBe('Its rule “Blue lamps (a test)” is off, and a rule that is off changes nothing. Switch the rule on. It asks again if it still fits')
  expect(serverWords('This change can no longer be applied: Blue lamps is archived. Restore it on the Bid page; if the change still holds, it will propose it again.', eur)).toMatch(/^Its rule “Blue lamps” is archived/)
  expect(serverWords('This change can no longer be applied: the rule that proposed it (Blue lamps) was deleted. Dismiss it.', eur)).toBe('Its rule “Blue lamps” is not there any more. Say No')
  expect(serverWords("Skipped, nothing was written: its campaign's bids are suppressed: the next restore would overwrite the change", eur)).toMatch(/^Its campaign is on very low bids now/)
  expect(serverWords('Skipped, nothing was written: its target sits at the floor bid (suppressed)', eur)).toMatch(/^It is on a very low bid now/)
  expect(serverWords('Skipped, nothing was written: the hourly bid plans hold this campaign', eur)).toMatch(/^An hourly plan sets this/)
})

it('what a start says beside “Checked for you” is in the words of a person', () => {
  const say = (s: string) => plainWords(s, eur)
  expect(say('Your bid policy "Italy" keeps bids between €0.25 and €0.70; this launch has 18 bids outside it (€0.75 to €0.75). They are created as you set them; after launch, bid changes on these campaigns must stay inside the policy.')).toBe('Your bid limit “Italy” is €0.25 to €0.70, and 18 bids are outside of it (€0.75). They start as they stand here. After that a change must stay inside of the limit')
  expect(say('Your bid policy "Lamps" keeps bids at €0.80 or less; this launch has 1 bid outside it (€0.90 to €0.90). They are created as you set them; after launch, bid changes on these campaigns must stay inside the policy.')).toMatch(/^Your bid limit “Lamps” is €0\.80 or less, and 1 bid is outside of it \(€0\.90\)/)
  expect(say('This launch adds €1,300.00 a day of budget; with €40.00 of budget increases already authorised today that is more than your spend ceiling "Italy" of €100.00 a day. It is your ceiling, so the launch is not stopped.')).toBe('This adds €1,300.00 a day, after €40.00 more of today. Your limit “Italy” is €100.00 more a day. It does not stop this start')
  expect(say('"Blue lamps": a daily budget of €600.00 is above Nexus\'s limit of €500.00 for one change, so this campaign would be saved in Nexus only, not created on Amazon.')).toBe('“Blue lamps”: €600.00 a day is more than Nexus sends in one change, €500.00. This campaign would stand in Nexus only')
  expect(say('Nexus would not send this launch to Amazon now (ads writes are off). The campaigns would be saved in Nexus only.')).toMatch(/^Nothing would go to Amazon now, the campaigns would stand in Nexus only\. Why: /)
})
