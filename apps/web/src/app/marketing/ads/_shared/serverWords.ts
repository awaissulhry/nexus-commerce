/**
 * THE ONE TABLE of what the server says when it says no, in the words of a person. The server writes for its log: field
 * names, ids, "935¢", a whole paragraph of where to look. A person reads "€9.35 is over your highest bid, €1.90".
 *
 *   plainWords    a sentence of the server in plain words: known ones from the table, others cleaned (money, dates, no code)
 *   serverWords   the same for a refusal: a sentence nobody gave words yet stands after "Amazon said no" or "Nexus said no"
 *
 * Pure (`serverWords.vitest.test.ts`). Nothing of it may show a field name, an id or a code in brackets.
 */
import { ebayLimitStoppedWords, ebayMarketStoppedWords, ebayStoppedWords, START_IN_ROOM } from '@nexus/shared/ads-ebay-stop'
import { formatMoney } from '../_shell/adsMarkets'
import { startsLowWords } from './startsLow'

export interface Told { /** The money of the line. None: a number without a sign. */ currency?: string | null; /** The shop this went to. */ shop?: 'Amazon' | 'eBay' }
type Say = (m: RegExpExecArray, o: Told) => string

const cents = (n: string, o: Told): string => (o.currency ? formatMoney(Number(n) / 100, o.currency, 2) : (Number(n) / 100).toFixed(2))
const euros = (n: string, o: Told): string => cents(String(Math.round(Number(n.replace(/,/g, '')) * 100)), { currency: o.currency ?? 'EUR' })
const shopOf = (o: Told) => o.shop ?? 'Amazon'
/** Where a limit stands: the person's own on the campaign, or in the ads strategy. */
const from = (source: string | undefined) => (source && !/^Campaign\./.test(source) ? ' (from your ads strategy)' : '')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** Dates as a person writes them: "15 Jan 2027". */
export const datesIn = (text: string): string => text.replace(/\b(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?/g, (all, y: string, m: string, d: string) => (MONTHS[Number(m) - 1] ? `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}` : all))

/** ", and that stays": the newer value, when the answer holds it ("normal bid €0.50"); several of them in a list. */
const standsNow = (now: string | undefined): string => {
  if (!now || now.includes('…') || now === 'something else') return ', and that stays'
  const one = /^([a-z][a-z ]*) (\S+(?:\s[\d.,]+)?)$/.exec(now)
  return one ? `. The ${one[1] === 'daily budget' ? 'budget a day' : one[1]} is ${datesIn(one[2]!)} now, and that stays` : `. What stands there now stays: ${datesIn(now)}`
}

/** The browser found no way to Nexus. */
export const NO_LINE = 'No answer from Nexus. Look at your internet, then try again'
const TABLE: ReadonlyArray<readonly [RegExp, string | Say]> = [
  // ── a question of a rule about something that is gone ──
  [/^No (?:local )?(?:ad ?group|ad ?target|campaign|keyword|product ad)\S*(?: \w+){0,3} (?:in context|for \w+=)|\bin context\b/i, 'What it asks about is not in Nexus any more. Say No, and the rule looks again'],
  // ── the line to Nexus, and the same press twice (`command-key.ts`) ──
  [/^(?:TypeError: )?(?:failed to fetch|load failed|networkerror\b.*|network request failed)\.?$/i, NO_LINE],
  [/^Your earlier \w+ is still running|^The same request is still running/, 'It is on its way already. Wait a little, then look at the list'],
  [/^This \w+ was not applied: an earlier attempt|^This Idempotency-Key was already used/, 'Not sent: another one was on its way. Look at the list, then try again'],
  [/^It is already an? (exact|phrase|broad|product) keyword of this product(?: in "(.+)")?: one owner per term/, (m) => `This product has it as ${m[1] === 'exact' ? 'an' : 'a'} ${m[1]} keyword already${m[2] ? `, in “${m[2]}”` : ''}. Two of them would bid against each other`],
  // ── why a rule may not run alone yet (`ads-graduation-readiness.service.ts`) ──
  [/^(\d+) executions? failed in the last (\d+) days\. A rule that cannot complete/, (m) => `${m[1] === '1' ? 'One look' : `${m[1]} looks`} of it failed in ${m[2]} days. It must work without a failure first`],
  [/^You applied its proposals unchanged in (\d+) separate weeks/, (m) => `You said yes to it in ${m[1]} weeks without changing a number, and nothing failed`],
  [/^(\d+) weeks of applied proposals, but you corrected the magnitude on (\d+) of them/, (m) => `You said yes in ${m[1]} weeks, but ${m[2] === '1' ? 'once' : `${m[2]} times`} with your own number. Alone it would send its number`],
  [/^\d+ clean weeks, but the last one was .+?\. Evidence older than (\d+) days/, (m) => `Your last yes to it is more than ${m[1]} days old. Answer its next question first`],
  [/^[\d.,\u00a0 ]+ matches across \d+ weeks?, no failures — and not one queued proposal/, 'It never asked you anything, so nobody knows what it would do. Set it to “Ask me” first'],
  [/^(\d+) weeks? of clean runs, and (\d+) proposals? waiting on you/, (m) => `It worked ${m[1]} weeks without a failure. Now answer its ${m[2] === '1' ? 'question' : `${m[2]} questions`}: that shows if you agree with it`],
  [/^(\d+) weeks? of clean runs and nothing waiting\. It has proposed (\d+) times? in total/, (m) => `It worked ${m[1]} weeks without a failure, but asked you only ${m[2] === '1' ? 'once' : `${m[2]} times`}. That is too little to know if you agree with it`],
  [/^Has not run inside the window\. There is nothing to judge it on yet/, 'It did not look yet in these weeks, so there is nothing to judge'],
  [/^(\d+) of the (\d+) weeks needed, (\d+) proposals? applied unchanged/, (m) => `You said yes to it in ${m[1]} of ${m[2]} weeks that it needs`],
  // ── the person's own limits ──
  // For somebody who may not see money the server leaves the amounts out: "bid … exceeds the … ceiling".
  [/bid … exceeds the … ceiling/, 'The bid is over your highest bid'], [/bid … is below the … floor/, 'The bid is under your lowest bid'], [/budget … exceeds Campaign\.maxBudgetCents/, 'The budget is over your highest budget'], [/budget … is below Campaign\.minBudgetCents/, 'The budget is under your lowest budget'],
  [/raising this budget by … would take/, 'Budgets may not go up by more today'], [/move today's budget on .*…/, 'The budget would move by more than your limit for one day'], [/payload value … exceeds cap/, 'It is over the most you allow in one change'], [/portfolio cap … exceeds/, 'It is over the highest cap you allow'],
  [/bid (\d+)¢ exceeds the (\d+)¢ ceiling(?: \((.*)\))?/, (m, o) => `${cents(m[1]!, o)} is over your highest bid, ${cents(m[2]!, o)}${from(m[3])}`],
  [/bid (\d+)¢ is below the (\d+)¢ floor(?: \((.*)\))?/, (m, o) => `${cents(m[1]!, o)} is under your lowest bid, ${cents(m[2]!, o)}${from(m[3])}`],
  [/budget €([\d.,]+) exceeds Campaign\.maxBudgetCents=€([\d.,]+)/, (m, o) => `${euros(m[1]!, o)} is over your highest budget, ${euros(m[2]!, o)}`],
  [/budget €([\d.,]+) is below Campaign\.minBudgetCents=€([\d.,]+)/, (m, o) => `${euros(m[1]!, o)} is under your lowest budget, ${euros(m[2]!, o)}`],
  [/raising this budget by €([\d.,]+) would take (.+?) past its €([\d.,]+)\/day ceiling — €([\d.,]+) of increases/, (m, o) => `Budgets may go up by ${euros(m[3]!, o)} a day in all. Today it was ${euros(m[4]!, o)} already, and this is ${euros(m[1]!, o)} more`],
  [/move today's budget on \S+ from €([\d.,]+) to €([\d.,]+) — a (\d+)% (drop|rise), past the (\d+)%\/day/, (m, o) => `From ${euros(m[1]!, o)} to ${euros(m[2]!, o)} is ${m[3]}% ${m[4] === 'drop' ? 'less' : 'more'} in one day. Your limit is ${m[5]}% a day`],
  [/move today's budget on \S+ to €([\d.,]+) — past the (\d+)%\/day/, (m, o) => `${euros(m[1]!, o)} is more than ${m[2]}% away from the budget of this morning. That is your limit for one day`],
  [/payload value (\d+)¢ exceeds cap (\d+)¢/, (m, o) => `${cents(m[1]!, o)} is over the most you allow in one change, ${cents(m[2]!, o)}`],
  [/portfolio cap (\d+)¢ exceeds .*?(\d+)¢ a month/, (m, o) => `${cents(m[1]!, o)} a month is over the highest cap you allow, ${cents(m[2]!, o)} a month`],
  [/bid of (\d+)¢ is above your CPC ceiling of (\d+)¢/, (m, o) => `${cents(m[1]!, o)} is over the most you pay for a click, ${cents(m[2]!, o)}`],
  // What a start that is looked at says beside "Checked for you". None of them stops it.
  [/^Nexus would not send this launch to Amazon now \((.+)\)\. The campaigns would be saved in Nexus only/, (m, o) => `Nothing would go to Amazon now, the campaigns would stand in Nexus only. Why: ${plainWords(m[1]!, o)}`],
  [/^"(.+)": a daily budget of (\S+) is above Nexus's limit of (\S+) for one change/, (m) => `“${m[1]}”: ${m[2]} a day is more than Nexus sends in one change, ${m[3]}. This campaign would stand in Nexus only`],
  [/^Your bid policy "(.+)" keeps bids (?:between (\S+) and (\S+)|at (\S+) or (more|less)); this launch has (\d+) bids? outside it \((\S+) to (\S+)\)/, (m) => `Your bid limit “${m[1]}” is ${m[2] ? `${m[2]} to ${m[3]}` : `${m[4]} or ${m[5]}`}, and ${m[6] === '1' ? '1 bid is' : `${m[6]} bids are`} outside of it (${m[7] === m[8] ? m[7] : `${m[7]} to ${m[8]}`}). They start as they stand here. After that a change must stay inside of the limit`],
  [/^This launch adds (\S+) a day of budget(?:; with (\S+) of budget increases already authorised today)? that is more than your spend ceiling "(.+)" of (\S+) a day/, (m) => `This adds ${m[1]} a day${m[2] ? `, after ${m[2]} more of today` : ''}. Your limit “${m[3]}” is ${m[4]} more a day. It does not stop this start`],
  [/protect(?:s|ed) (?:a )?product|a product your ads strategy protects/i, 'It is a product of yours, and your ads strategy protects it'],
  [/protected term|is protected from (?:being )?(?:negat|block)/i, 'It is one of your protected words: nothing may block it'],
  [/protect converting search terms": "(.+)" converted (\d+) orders? \((\S+)\)(?: in [\w, ]+)? in the last (\d+) days/, (m) => `“${m[1]}” sold ${m[2] === '1' ? 'once' : `${m[2]} times`} in the last ${m[4]} days (${m[3]}), counted over all your campaigns, so it is not blocked`],
  [/campaign's bids are suppressed/, 'Its campaign is on very low bids now, and the old bids come back later. End the low bids first'],
  [/target (?:is held at the floor bid|sits at the floor bid)/, 'It is on a very low bid now, and the old bid comes back later. End the low bid first'],
  [/hourly bid plans hold this/, 'An hourly plan sets this. Change the plan, or take the campaign out of it first'],
  [/ads strategy protects a product|a product's brain owns this lever/, (m) => (/brain/.test(m[0]) ? 'The Brain looks after this, or you locked it. Look at the Brain first' : 'It is a product of yours, and your ads strategy protects it')],
  [/can no longer be applied: (.+) is archived\./, (m) => `Its rule “${m[1]}” is archived. Take the rule back first. It asks again if it still fits`],
  [/can no longer be applied: the rule that proposed it(?: \((.+)\))? was deleted/, (m) => `Its rule${m[1] ? ` “${m[1]}”` : ''} is not there any more. Say No`],
  [/can no longer be applied: (.+) is Off, and a rule that is Off/, (m) => `Its rule “${m[1]}” is off, and a rule that is off changes nothing. Switch the rule on. It asks again if it still fits`],
  [/^This question asks for something else now/, 'Its rule looked again and asks for something else now. Nothing was sent. Look at it once more'],
  [/campaign is not one the rule's campaign picker selects|ad group is not in the rule's mappings/, 'The rule does not look after this campaign any more. Say No, and the rule looks again'],
  [/does not pass the rule's term filters/, 'The rule leaves this search out now. Say No, and the rule looks again'],
  [/have no campaign in common/, 'These choices have no campaign in common, so it could do nothing'],
  // ── the limits of the shop ──
  [/bid of (\d+)¢ is below Amazon's minimum of (\d+)¢/, (m, o) => `${cents(m[1]!, o)} is under Amazon’s lowest bid, ${cents(m[2]!, o)}`],
  [/A (daily budget|bid) of (\S+) is below Amazon's minimum of (\S+) in/, (m) => `${m[2]} is under Amazon’s lowest ${m[1] === 'bid' ? 'bid' : 'budget'}, ${m[3]}`],
  [/A (daily budget|bid) of (\S+) is above Amazon's maximum of (\S+) in/, (m) => `${m[2]} is over Amazon’s highest ${m[1] === 'bid' ? 'bid' : 'budget'}, ${m[3]}`],
  [/bid_below_floor_5_cents/, (_, o) => `The lowest bid Nexus takes is ${cents('5', { currency: o.currency ?? 'EUR' })}`],
  [/below Amazon's €1 floor/, 'The other campaign would have less than €1.00 left, and that is Amazon’s lowest budget'],
  [/Amazon's bid and budget limits for this market are not known yet|has no checked Amazon limits/, 'Nexus does not know the limits of Amazon in this market yet, so it changes nothing there'],
  [/lifetime budget at Amazon/, 'This campaign has one budget for its whole life. Change it at Amazon'],
  [/whether its budget is daily or for the campaign's lifetime|has not read from Amazon whether it pays/, 'Nexus has not read all of this campaign yet. Try again after the next reading, or change it at Amazon'],
  [/pays per thousand viewable impressions/, 'This campaign pays for views, not for clicks. Change its bids at Amazon'],
  [/is not a Sponsored Products campaign \(it is (Sponsored (?:Brands|Display))\)/, (m) => `Nexus cannot change this of ${m[1]} yet. Change it at Amazon`],
  [/is a (Sponsored (?:Brands|Display))[^.]*campaign\. Nexus changes/, (m) => `Nexus cannot change this of ${m[1]} yet. Change it at Amazon`],
  // ── what holds Nexus ──
  // Why eBay was stopped is never left out: a person must know it before they start it again.
  // The server says it in these words already; the line below is for the notes of older writes.
  [/^(?:eBay ads automation (?:is |was )?stopped\b|All ads of eBay .+ are stopped by the switch|eBay .+ stopped itself: it reached its month limit)/, (m) => m.input!],
  [/^month limit is reached for EBAY\/(\w+)/, (m) => ebayLimitStoppedWords(m[1]!)],
  [/^ebay ads automation state is halted(?: \((.*)\))?(?: [—-] |$)/i, (m, o) => ebayStoppedWords(m[1], (t) => clean(t, o))],
  [/^kill switch is ON for EBAY\/(\w+)/, (m) => ebayMarketStoppedWords(m[1]!)],
  [/ads automation is stopped|automation_halted/, `All ads automation is stopped. ${START_IN_ROOM}`],
  [/connection mode=|needs production|connection_mode_not_production/, 'This market runs in test mode: nothing goes to Amazon'],
  [/writes are not enabled for this Amazon Ads profile/, 'Nexus may not write to this market yet. You open it in Ads settings'],
  [/live-write allowlist|liveBidWritesEnabled|live bid writes are disabled/, '“Nexus may write” is off for this campaign'],
  [/no active (?:production )?Amazon ?Ads ?(?:profile|connection)|no_active_connection_for_marketplace|no (?:ads )?connection (?:for|context)|cannot resolve AmazonAdsConnection/i, 'This market is not connected to Amazon Ads'],
  [/no active eBay connection/i, 'eBay is not connected. You connect it in Settings'],
  [/^(bids|placements?|budget) (?:is|are) pinned/i, (m) => `You locked the ${/^place/i.test(m[1]!) ? 'places' : m[1]!.toLowerCase()} of this campaign. Unlock ${/^budget/i.test(m[1]!) ? 'it' : 'them'} first`],
  [/run by the brain|the brain owns|brain_owned/i, 'The Brain looks after this. Take it back from the Brain first'],
  [/Owner holds the/, 'You locked this value yourself. End the lock first'],
  [/kept[ _-]paused|kept off/i, 'You keep it off. Turn it on by itself, with the question'],
  [/automation_may_not_pause|engine_may_not_set/, 'Only a person may do this'],
  [/a stop holds campaign/, 'A stop holds this campaign now. Change its bidding type when the stop is over'],
  [/refusing (?:an )?unattributable write/, 'Nexus does not find the campaign of this change. Read the page again'],
  // ── it moved meanwhile, it is gone, it is the same ──
  [/Changed since: now (?:[a-z][a-z ]*? )?(\S+?) \(the screen showed/, (m, o) => (m[1] === '…' ? 'Somebody changed it meanwhile, and that stays' : `Somebody changed it meanwhile. It is ${/^\d+¢$/.test(m[1]!) ? cents(m[1]!.slice(0, -1), o) : datesIn(m[1]!)} now, and that stays`)],
  [/^(?:the )?(?:stop that held this bid low ended|stop was lifted meanwhile|not sent: the stop was lifted)/i, 'The stop that held this bid low has just ended. Nothing was changed: set it once more'],
  [/a stop only lowers a bid/, 'A stop only lowers a bid, and this one is low already'],
  [/^(?:no_changes)$/, 'It is like this already'],
  [/^entity_orphaned$|target_gone|no longer has this item/, (_, o) => `${shopOf(o)} does not have it any more`],
  [/^portfolio_not_found$|^portfolio not found/i, 'This portfolio is not in Nexus any more'],
  [/^(?:rule|template|schedule|version) not found/i, 'This rule is not there any more'],
  [/no ad for this listing in this campaign/, 'This listing is not in the campaign any more'],
  [/^that keyword does not exist/, 'This keyword is not in Nexus any more'],
  [/^product not found/i, 'This product is not in Nexus any more'],
  [/^listing not indexed/, 'Nexus has not read this listing yet. Try again after the next reading'],
  [/^nothing to promote/, 'None of these is for sale on eBay now'],
  [/keyword not found in this campaign/, 'This keyword is not in the campaign any more'],
  [/^(?:campaign(?: or ad group)?|ad group) not found$/i, 'It is not in Nexus any more. Read the page again'],
  [/^(?:not[ _]found|connection_not_found|job_not_found|scope_matched_nothing)$/i, 'It is not in Nexus any more. Read the page again'],
  [/^not_pending:|^grace_expired$/, 'It is too late to stop it. Take it back instead'],
  [/^stopped_again$/, 'A newer stop holds it'],
  // ── adding ──
  [/is an ASIN, a product|ASIN stored as keyword text/, 'This is a product number. Block or add it as a product, not as a word'],
  [/already holds this keyword at Amazon|already exists at Amazon|already belongs to another|duplicate/i, (_, o) => `${shopOf(o)} has it already in this ad group`],
  [/not a positive keyword/, 'This is a blocked word, not a keyword'],
  [/has no Amazon ids?|nowhere to push it|missing externalCampaignId/, 'Amazon does not know this campaign yet. Try again after the next reading'],
  [/returned no id/, 'Amazon took the request but gave no number for it. Nothing was made. You can send it again'],
  [/invalid keyword \(/, 'eBay takes at most 100 letters and 10 words'],
  // For a person who may not see what a sale earns, the server leaves the number out.
  [/(?:^rate ([\d.]+)% )?exceeds break-even(?: ([\d.]+)%)?/, (m) => `${m[1] ? `${m[1]}%` : 'It'} is over what a sale earns${m[2] ? `, ${m[2]}%` : ''}. Say why you want it`],
  [/^rate ([\d.]+)% is still over break-even(?: ([\d.]+)%)?, but lower than the ([\d.]+)% it has now/, (m) => `${m[1]}% is still over what a sale earns${m[2] ? `, ${m[2]}%` : ''}, but lower than the ${m[3]}% of now`],
  [/rate floor cannot exceed rate cap|min \d+¢ > max|is above max\w+Cents|lowest .* above .* highest/, 'The lowest must be under the highest'],
  [/Amazon's own floor is €1/, 'Amazon’s lowest budget is €1.00'],
  [/^budget requires amount/, 'Type how much first'],
  [/^costEur must be/, 'Type a cost over 0'],
  [/^rate discovery: need/, 'The lowest rate must be under the highest, with at least one day for each step'],
  [/match the listing to a product first/, 'Match the listing to a product first'],
  [/Priority is not available on eBay Spain/, 'eBay has no Priority ads in Spain'],
  // ── taking back ──
  // "Undo would overwrite …": who, and what stands there now. A normal bid stays named so: the bid of an hour can be another one.
  [/Changed since(?:: now (.+?))?(?:, set by (.+?))?\. Undo would overwrite/, (m) => `${m[2] ? `${m[2].replace(/^[a-z]/, (x) => x.toUpperCase())} changed it` : 'It was changed'} meanwhile${standsNow(m[1])}`],
  [/^Not put back: this press changed it more than once, and only its last step could go back, to (.+?), not to (.+?) from before it\./, (m) => `This press changed it more than once. Only its last step could go back${m[1]!.includes('…') ? '' : `, to ${m[1]!.replace(/^(?:default |daily )?(?:bid|budget) /, '')}`}, and not the value from before the press. Set the value you want`],
  [/^Not put back: this change is older than Nexus' note.*?the normal bid would stay (.+?)\. Set the bid/, (m) => `Nexus does not know the normal bid from before this change. Only the bid of this hour would go back, and your normal bid would stay ${m[1] === '…' ? 'as it is' : m[1]}. Set the bid you want by hand: then both change`],
  [/^Not put back: a stop is on, and the Brain runs the bids/, 'A stop is on, and the Brain runs the bids of this campaign: it gives them back itself. Set the bid you want: the Brain keeps that one'],
  [/Already undone|undone already/, 'It is taken back already'],
  [/^internal server error$/i, 'Nexus did not answer. Look at it again before you send it once more'],
  [/older than the (.+?) undo window|rollback_window_expired/i, (m) => (m[1] ? `It is too late: this can go back for ${m[1].replace(/^(\d+)-(hour|day)$/, '$1 $2s')}` : 'It is too late to take it back')],
  [/never reached Amazon|never landed/, 'It never came to Amazon, so nothing has to go back'],
  [/That change no longer exists|execution_not_found/, 'Nexus does not find this change any more'],
  [/payloadBefore missing/, 'Nexus did not keep the old value, so it cannot go back'],
  [/placement restore failed/, 'The old places could not be set. Nothing went back'],
  [/unsupported entityType|cannot invert a create/, 'This kind of change has no way back'],
  [/holds the way back from (\d+)¢ to (\d+)¢ at (\d+)¢/, (m, o) => `The largest step you allow in one change ends at ${cents(m[3]!, o)}, so ${cents(m[2]!, o)} cannot come back in one step. Set it by hand`],
  // The server's own word for "something broke": how far it came is not known.
  [/^internal server error$/i, 'Nexus did not answer. Look at it again before you send it once more'],
  // ── the shop itself ──
  [/\b429\b|throttl|too many requests|rate limit/i, (_, o) => `${shopOf(o)} is very busy now. Try again in a few minutes`],
  [/\b(?:500|502|503|504)\b|timed? ?out|ETIMEDOUT|ECONNRESET|fetch failed|socket hang up/i, (_, o) => `${shopOf(o)} did not answer. Look at it again before you send it once more`],
  [/\b(?:401|403)\b.*(?:unauthor|forbidden|token)|invalid_grant|expired token|NO_ACCOUNT/i, (_, o) => `${shopOf(o)} did not let Nexus in. Connect it again in Settings`],
  [/not eligible|ineligible|NOT_ELIGIBLE/i, (_, o) => `${shopOf(o)} does not take this product for ads now`],
  [/ARCHIVED|is archived/, (_, o) => `It is archived at ${shopOf(o)}, so it cannot be changed any more`],
  [/^(?:unauthorized|forbidden)$|you may not/i, 'You may not do this. Ask the owner of the business'],
  [/^(?:amazon_rejected|write_gate_denied|SUPPRESSED|unknown|the undo was refused|denied)$/, ''],
]

/** Names of fields, ids, codes. What stands in quotes is a name of the person's: it may look like anything. */
const CODE = /\b(?!eBay|iPhone|iPad|vCPM)[a-z]+[A-Z]\w*|\b[A-Za-z]+(?:_[A-Za-z0-9]+)+\b|\b\w+\.(?:min|max|live|pin)\w+|\b(?:c[a-z0-9]{20,}|fx[a-z]+\d\w*|\d{10,})\b|[{}]|\b\w+=\S|\bundefined\b|\bnull\b|\bNaN\b|\[\]/
const quoted = /“[^”]*”|"[^"]*"/g
const hasCode = (s: string) => CODE.test(s.replace(quoted, ''))
const WRAP = /^(?:Not sent to Amazon|write-gate closed|dynamic cap|Amazon refused it|Amazon said|eBay said|Error|ApiError)\s*:\s*/i

/** What an answer in JSON says in its own words. */
function fromJson(text: string): string {
  const at = text.indexOf('{')
  if (at < 0) return text
  const said = /"(?:message|details|description|reason|longMessage)"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(text.slice(at))?.[1]
  return `${text.slice(0, at)} ${said ? said.replace(/\\"/g, '"') : ''}`.trim()
}
/** Money, dates, no brackets with code, no part that still holds code. */
function clean(text: string, o: Told): string {
  // "Lowest bid (cents)": the unit a tool counts in, no word for a person.
  let s = datesIn(fromJson(text)).replace(/\s\((?:cents|actions|days|%)\)/g, '').replace(/(\d+)¢/g, (_, n: string) => cents(n, o))
  for (let i = 0; i < 3; i++) s = s.replace(/\s*[([][^()[\]]*[)\]]/g, (b) => (hasCode(b) ? '' : b))
  if (hasCode(s)) s = s.split(/(?<=[.;])\s+|\s+—\s+|:\s+/).filter((part) => !hasCode(part)).join('. ')
  s = s.replace(/\s+—\s+/g, ', ').replace(/\s{2,}/g, ' ').replace(/\s+([.,;])/g, '$1').replace(/[.;,:\s]+$/, '').trim()
  return s.length < 4 ? '' : s.replace(/^[a-z]/, (x) => (s.startsWith('eBay') ? x : x.toUpperCase()))
}
function known(text: string, o: Told): string | null {
  for (const [r, say] of TABLE) { const m = r.exec(text); if (m) return typeof say === 'string' ? say : say(m, o) }
  return null
}
const texted = (x: unknown): string => {
  let s = typeof x === 'string' ? x.trim() : ''
  for (let i = 0; i < 3 && WRAP.test(s); i++) s = s.replace(WRAP, '')
  return s
}

/** A sentence of the server in plain words; '' when it says nothing a person can read. */
export function plainWords(said: unknown, o: Told = {}): string {
  const text = texted(said)
  return text ? known(text, o) ?? clean(text, o) : ''
}
/** Why something was refused. `status`: the answer had no reason. */
export function serverWords(said: unknown, o: Told & { status?: number } = {}): string {
  const text = texted(said), found = text ? known(text, o) : null
  if (found) return found
  // Said in our own words already.
  if (/^(?:Nexus|Amazon|eBay) (?:said no|did not)|^No answer from Nexus/.test(text)) return text.replace(/\.$/, '')
  const who = /\b(?:amazon|ebay)\b[^.]{0,30}\b(?:refused|rejected|returned|answered|said|error)|amazon_rejected|HTTP \d{3}|"code"/i.test(String(said ?? '')) ? shopOf(o) : 'Nexus', rest = found === null ? clean(text, o) : ''
  if (!text && o.status && o.status >= 500) return 'Nexus did not answer. Look at it again before you send it once more'
  if (!rest) return `${who} said no, without a reason`
  // A whole sentence was written for a person; a note of the log was not.
  return /^[A-Z“"].*[.!?]$/.test(text) && !hasCode(text) ? rest : `${who} said no. ${rest}`
}
/** The reason behind "Not taken back": a sentence of the server that begins with "Not put back" says it only once. */
export const notBackSaid = (words: string): string => `Not taken back: ${words.replace(/^Not put back: /, '')}`
/** The answer to something new: added, kept in Nexus only (and why), or refused (and why). */
export const addedWords = (r: { added: boolean; savedOnly?: boolean; reason?: string | null; kept?: { bidCents: number; nowCents: number } }, o: Told = {}): string => (r.added ? (r.kept ? startsLowWords(r.kept.nowCents, r.kept.bidCents, o.currency) : '–') : r.savedOnly ? plainWords(r.reason, o) || `${shopOf(o)} does not have it yet` : serverWords(r.reason, o))
/** Why the shop shows an ad or not: Amazon gives a list of codes. */
const CODES: Record<string, string> = {
  CAMPAIGN_STATUS_ENABLED: 'the campaign is on', AD_GROUP_STATUS_ENABLED: 'the ad group is on', AD_STATUS_LIVE: 'the ad runs', TARGET_STATUS_LIVE: 'the keyword runs', CAMPAIGN_PAUSED: 'the campaign is paused', CAMPAIGN_ARCHIVED: 'the campaign is archived', CAMPAIGN_ENDED: 'the campaign has ended', ENDED: 'the campaign has ended',
  CAMPAIGN_INCOMPLETE: 'something is missing in the campaign', CAMPAIGN_OUT_OF_BUDGET: 'the budget of the day is used', PORTFOLIO_OUT_OF_BUDGET: 'the cap of the portfolio is reached', PORTFOLIO_ENDED: 'the dates of the portfolio are over', PORTFOLIO_PENDING_START_DATE: 'the portfolio has not started yet', ACCOUNT_OUT_OF_BUDGET: 'the budget of the account is used',
  ADVERTISER_PAYMENT_FAILURE: 'the payment to the shop failed', PENDING_START_DATE: 'it has not started yet', PENDING_REVIEW: 'the shop is still checking it', REJECTED: 'the shop did not allow it', AD_GROUP_PAUSED: 'the ad group is paused', AD_GROUP_ARCHIVED: 'the ad group is archived', AD_GROUP_LOW_BID: 'the bid is too low', TARGET_STATUS_PAUSED: 'the keyword is paused',
}
/** "the campaign is paused, the cap of the portfolio is reached". A code nobody knows is left out: it says nothing to a person. */
export const codesWords = (codes: readonly string[]): string => [...new Set(codes.flatMap((c) => CODES[c] ?? []))].join(', ')
/** Several limits in one line, each one once. */
export const limitsWords = (reasons: readonly string[], o: Told = {}): string => [...new Set(reasons.map((r) => plainWords(r, o) || 'It is past a limit of yours'))].join('. ')
