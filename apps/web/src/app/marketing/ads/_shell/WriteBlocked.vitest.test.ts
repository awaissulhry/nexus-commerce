/**
 * Ads wave 4c — every write control that reaches Amazon on the bid, negatives, harvest and keyword-action pages (and
 * campaign detail and portfolios) is off on a market Nexus only reads, with the same keyboard-reachable reason: the
 * DS InfoTip beside it (`WriteBlockedTip`), or the control's own `heldReason`. A source check, because the tests run without a browser: a control that
 * loses its block, or a new write control added without one, fails here. The write gate stays the backstop.
 *
 * The page Bids holds its writes the DS way: the control stays focusable and says the market's reason (`Button heldReason`,
 * a held mode step or menu item) instead of `disabled` + a tip. Its rows guard the files that draw or send a write.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { actsOf, lockOf, rowOf, sendHeld } from '../rules-automation/keyword-harvest/searches/searchModel'
import type { HarvestCandidateRow } from '../rules-automation/keyword-harvest/_shared/types'

const ads = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = (rel: string) => readFileSync(join(ads, rel), 'utf8')

/** Rank & share: everything that sends or answers a bid is held with the market's reason, in the list, in the window of a search, in its history and in "Set all bids to…". */
const RANK = 'rules-automation/keyword-tracker'
const RANK_CONTROLS: Array<{ file: string; what: string; held: RegExp[] }> = [
  { file: `${RANK}/RankShare.tsx`, what: 'every search carries the reason of its market; the rules theirs', held: [/block = market \? blockOf\(market\) : null/, /useRank\(\{[^}]*block,/, /heldFor = \(r: BidRuleRow\) => mayRules \?\? \(r\.market \? blockOf\(r\.market\) : pageBlock\)/, /newHeld=\{mayRules \?\? pageBlock\}/, /decideHeld=\{decideHeldFor\(rule\)\}/] },
  { file: `${RANK}/RankList.tsx`, what: 'a row offers only the way to open its market; its menu and the bar of many say why', held: [/if \(r\.block\) return \[v\(`Open \$\{marketName\(r\.market\)\}…`, opens\.accounts/, /no = r\.block \?\? p\.bidHeld/, /\.\.\.shut\(no\), onSelect: \(\) => opens\.bids\(r\)/, /bid\[0\]!\.block\)\} onClick=\{\(\) => opens\.bids/] },
  { file: `${RANK}/TermWindow.tsx`, what: 'Set all bids, Yes and No, Take back', held: [/\{r\.block \? <Button variant="primary" onClick=\{p\.opens\.accounts\}>/, /no = held \?\? r\.block \?\?/, /heldReason=\{l\.undo \? held \?\? r\.block \?\?/] },
  { file: `${RANK}/BidWindow.tsx`, what: 'a window that opens anyway sends nothing', held: [/const why = held \?\? r\.block \?\?/, /heldReason=\{why\} onClick=\{\(\) => void send\(\)\}/, /heldReason=\{why\} onClick=\{\(\) => void later\(\)\}/] },
]

/** The Bid page: each write control and the pattern that holds it with the market's reason. */
const BID = 'rules-automation/bid', RULES = 'rules-automation/_rules'
const BID_CONTROLS: Array<{ file: string; what: string; held: RegExp[] }> = [
  { file: `${BID}/Bids.tsx`, what: 'every rule carries its market\'s reason; the windows, the questions, the order and a new rule are held with it', held: [/blockOf = useWriteBlockOf\(\)/, /pageBlock = useWriteBlock\(\[market\]\)/, /blockOf\(\[market, r\.market\]\)/, /held = mayRules \?\? pageBlock/, /newHeld = onlyEbay \? mayRules : held/, /newHeld=\{newHeld\}/, /heldFor = \(r: BidRuleRow\) => mayRules \?\? blockOfRule\(r\)/, /held=\{heldFor\(rule\)\} decideHeld=\{decideHeldFor\(rule\)\}/, /heldOf: decideHeldFor/, /<OrderWindow[^\n]*held=\{held\}/, /<BrainWindow[^\n]*held=\{held\}/] },
  { file: `${BID}/bids/KeywordsList.tsx`, what: 'every row carries its market\'s reason; Change bid, Amazon\'s idea and Nexus may, for one and for many', held: [/blockOf = useWriteBlockOf\(\)/, /blockOf\(\[market, r\.market\]\)/, /autoLock: b\.writeBlock \?\? autoHeld/, /const shut = r\.writeBlock \?\?/, /if \(r\.auto === 'NONE' \|\| !r\.auto \|\| r\.writeBlock\) continue/, /open = rs\.filter\(\(r\) => !r\.writeBlock/, /heldReason=\{shut\}/, /heldReason=\{shut \?\? idea\}/, /heldReason=\{none\}/] },
  { file: `${BID}/bids/suggestedModel.ts`, what: 'Amazon\'s idea leaves a held row out, with the reason', held: [/const skip = row\.writeBlock \? row\.writeBlock/] },
  { file: `${BID}/bids/adjustModel.ts`, what: 'Change bid leaves a held row out, with the reason, and its button says it', held: [/if \(row\.writeBlock\) return stay\(row\.writeBlock\)/, /rows\.map\(\(r\) => r\.writeBlock \|\|/] },
  { file: `${BID}/bids/keywordCells.tsx`, what: 'Use in a row; the switch Nexus may', held: [/heldReason=\{r\.writeBlock \?\? doing\.mayIdea\}/, /disabledReason: \(r\) => r\.autoLock/] },
  { file: `${BID}/bids/KeywordWindow.tsx`, what: 'Change bid, Use, Nexus may, Lock, Goal, Take back', held: [/heldReason=\{changeHeld\(\[r\], canBids\)\}/, /autoHeld\(r, canBids\) \?\? r\.writeBlock/, /canEdit \? r\.writeBlock \?\? \(known/, /heldReason=\{shut\}/, /r\.writeBlock \?\? plainWhy\(goalHeld/, /canEdit \? r\.writeBlock \?\? null/, /heldReason=\{held\}/] },
  { file: `${BID}/bids/useBidTasks.tsx`, what: 'a look that opens anyway saves nothing', held: [/first\.writeBlock \?\? \(t\.kind === 'goal'/, /problems = shut \? \[shut\]/, /items = t\.items\.filter\(\(i\) => !i\.row\.writeBlock\)/] },
  { file: `${RULES}/RulesList.tsx`, what: 'mode, archive, bring back, change, New rule, for one and for many', held: [/held = p\.held \?\? l\.block/, /shut = p\.held \?\? ls\.find\(\(l\) => l\.block\)/, /lockReason: \(l\) =>[^\n]*l\.block/, /if \(!l\.block\) p\.setDraft/, /heldReason=\{p\.newHeld\}/, /heldReason=\{shut\}/] },
  { file: `${RULES}/RuleFrame.tsx`, what: 'Archive, Bring back, Change the rule, mode and place', held: [/heldReason=\{p\.held\} onClick=\{\(\) => p\.tasks\.askArchive/, /heldReason=\{p\.held\} onClick=\{\(\) => p\.tasks\.askRestore/, /<Button size="sm" heldReason=\{p\.held\}>/, /held=\{p\.held\} onMode/, /held=\{p\.held \?\? \(r\.archived/] },
  { file: `${BID}/rules/RuleWindow.tsx`, what: 'the questions, Take back, Change… of the settings', held: [/<AskFoot[^>]*held=\{p\.decideHeld\}/, /<Past[^>]*held=\{p\.decideHeld\}/, /headerAction=\{r\.archived \|\| held \?/] },
  { file: `${RULES}/RuleParts.tsx`, what: 'the four modes, the place, Take back in the history', held: [/off = held \?\?/, /if \(!held\) onDraft/, /heldReason=\{held\} onClick=\{\(\) => onBack\(\[x\]/, /heldReason=\{held\} onClick=\{\(\) => onBack\(free/] },
  { file: `${RULES}/AskWindow.tsx`, what: 'Yes and No', held: [/why = held \?\? a\.busy/, /heldReason=\{why \?\? \(c\.picked\.length/, /heldReason=\{why \?\? \(c\.bad/] },
  { file: `${RULES}/useWaiting.ts`, what: 'a question of a held rule cannot get a yes, with the reason on its line', held: [/ruleApproveHeld\(rule, heldOf\(rule\)\)/] },
  { file: `${RULES}/OrderWindow.tsx`, what: 'the order of the rules', held: [/heldReason=\{held \?\?/, /disabled=\{!!held/] },
]

describe('🔴 the Bid page — every write control is held with the market\'s reason on a reading-only market (A1)', () => {
  for (const c of BID_CONTROLS) {
    it(`${c.file}: ${c.what}`, () => {
      const s = src(c.file)
      for (const re of c.held) expect(s).toMatch(re)
    })
  }

  it('no Bid file switches a write off with `disabled` (a disabled control never says why)', () => {
    for (const c of BID_CONTROLS) expect(src(c.file)).not.toMatch(/<Button[^>]*\sdisabled=\{/)
  })
})

describe('🔴 4c — write controls on a reading-only market are off, with a focusable reason', () => {
  it('the Ad Manager: the server gives each line its reason; a held line keeps its menu and says why', () => {
    const page = src('campaigns/_manager/LevelList.tsx'), rules = src('campaigns/_manager/changes.ts')
    expect(page).toMatch(/const why = heldWhy\(l\), held = why \? \{ disabled: true, description: why \}/)
    expect(page).toMatch(/off = heldWhy\(l\), held = off \? \{ disabled: true, description: off \}/)
    expect(rules).toMatch(/export const heldWhy|export function heldWhy/)
  })
  it('the settings of one campaign: a line that goes to the shop, and one that stays in Nexus, are each held with their reason', () => {
    const s = src('campaigns/_one/Settings.tsx')
    expect(s).toMatch(/why = to \? \(to === 'Nexus' \? held\.nexus : held\.shop\) : null/)
    expect(s).toMatch(/<fieldset disabled title=\{why\}/)
    expect(s.match(/<Held\.Provider value=\{\{ shop: (why|shopHeldWhy)/g)).toHaveLength(2)
    const page = src('campaigns/_one/OneCampaign.tsx')
    expect(page).toMatch(/const off = line \? shopHeldWhy\(line\)/)
  })
  for (const c of RANK_CONTROLS) {
    it(`${c.file}: ${c.what}`, () => {
      const s = src(c.file)
      for (const re of c.held) expect(s).toMatch(re)
      expect(s).not.toMatch(/<Button[^>]*\sdisabled=\{/)
    })
  }

  // The Keyword Harvest page: what reaches Amazon (Harvest, Yes, Take back, Finish it, Bring back, a rule for an ad group) is
  // HELD with the market's reason (DS Button `heldReason`, focusable), in the list, in the window and for many at once.
  it('the harvest page asks the market of each search, and hands the reason to its rows', () => {
    const page = src('rules-automation/keyword-harvest/Harvest.tsx'), list = src('rules-automation/keyword-harvest/searches/SearchesList.tsx')
    expect(page).toMatch(/blocks = useWriteBlockOf\(\)/)
    expect(page).toMatch(/useSearches\(\{[^}]*\bblockOf\b/)
    expect(page).toMatch(/useSources\(\{[^}]*\bblockOf\b/)
    expect(list).toMatch(/actsOf\(r, held, mine\)\.map\(\(a\) => v\(a\.label, .*, a\.held, a\.long\)\)/)
    expect(list).toMatch(/rows\.filter\(\(r\) => !r\.block && !backHeld\(r\.c\)\)/)
    expect(src('rules-automation/keyword-harvest/searches/SearchWindow.tsx')).toMatch(/lock = lockOf\(r, held\)/)
    expect(src('rules-automation/keyword-harvest/sources/windows.tsx')).toMatch(/no = held \?\? r\.block/)
  })
  it('the harvest page: no button of a search on a market that is only read can send, and it says why', () => {
    const only = 'Nexus may only read Amazon Spain', search = (over: Partial<HarvestCandidateRow>) => rowOf({ id: 'ES|p|a', market: 'ES', term: 'a', state: 'READY', ...over } as HarvestCandidateRow, 'only read')
    for (const state of ['READY', 'NEEDS_CAMPAIGN', 'NEEDS_DESTINATION', 'WAITING', 'HELD', 'HARVESTED', 'SKIPPED'] as const) {
      const r = search({ state })
      expect(lockOf(r, null)).toBe(only)
      expect(sendHeld(r)).toBe(only)
      for (const a of actsOf(r, null)) expect([state, a.kind, a.held]).toEqual([state, a.kind, a.kind === 'accounts' ? null : only])
    }
  })
})
