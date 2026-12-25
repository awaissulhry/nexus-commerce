/**
 * Ads wave 4c — every write control that reaches Amazon on the bid, negatives, harvest and keyword-action pages (and
 * campaign detail and portfolios) is off on a market Nexus only reads, with the same keyboard-reachable reason: the
 * DS InfoTip beside it (`WriteBlockedTip`). A source check, because the tests run without a browser: a control that
 * loses its block, or a new write control added without one, fails here. The write gate stays the backstop.
 *
 * The Bid page (rebuilt 2026-10-10) holds its writes the DS way: the control stays focusable and says the market's reason
 * (`Button heldReason`, a held mode step or menu item) instead of `disabled` + a tip. Its rows guard the live files — the
 * parked `bid/BidEditing.tsx` this test read before is gone (use audit A1, A13).
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ads = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = (rel: string) => readFileSync(join(ads, rel), 'utf8')

const CONTROLS: Array<{ file: string; button: RegExp }> = [
  { file: 'rules-automation/keyword-tracker/BidAction.tsx', button: /disabled=\{loading \|\| !!blocked\}/ },
  { file: 'rules-automation/keyword-tracker/BidAction.tsx', button: /disabled=\{!p\.canPropose \|\| loading \|\| !!blocked\}/ },
]

/** The Bid page: each write control and the pattern that holds it with the market's reason. */
const BID = 'rules-automation/bid'
const BID_CONTROLS: Array<{ file: string; what: string; held: RegExp[] }> = [
  { file: `${BID}/bids/BidsView.tsx`, what: 'every row carries its market\'s reason; bulk Change bid and Apply suggested', held: [/const blockOf = useWriteBlockOf\(\)/, /writeBlock: blockOf\(\[market, r\.market\]\)/, /autoLock: r\.writeBlock \?\? autoHeld/, /heldReason=\{changeHeld\(selected, canBids\)\}/, /heldReason=\{applyHeld\(bulkPlan\)\}/] },
  { file: `${BID}/bids/suggestedModel.ts`, what: 'Apply leaves a held row out, with the reason', held: [/const skip = row\.writeBlock \? row\.writeBlock/] },
  { file: `${BID}/bids/adjustModel.ts`, what: 'Change bid leaves a held row out, with the reason, and its button says it', held: [/if \(row\.writeBlock\) return stay\(row\.writeBlock\)/, /rows\.map\(\(r\) => r\.writeBlock \|\|/] },
  { file: `${BID}/bids/bidsColumns.tsx`, what: 'row Apply; the Auto switch', held: [/heldReason=\{data\.writeBlock\}/, /disabledReason: \(r\) => r\.autoLock/] },
  { file: `${BID}/bids/BidDetail.tsx`, what: 'Change bid, Lock, Apply, Auto / Manual, Goal, History Undo', held: [/heldReason=\{changeHeld\(\[row\], canBids\)\}/, /: row\.writeBlock \? row\.writeBlock/, /heldReason=\{row\.writeBlock \?\? \(canBids/, /heldReason=\{row\.writeBlock \?\? autoHeld/, /row\.writeBlock \?\? goalHeld/, /canEdit \? row\.writeBlock/] },
  { file: `${BID}/bids/useBidReview.ts`, what: 'a review that opens anyway saves nothing', held: [/const blocked = a\.kind === 'apply' \|\| a\.kind === 'adjust' \? null : r\.writeBlock/] },
  { file: `${BID}/rules/RulesView.tsx`, what: 'mode, archive, New rule, bulk, the detail\'s writes', held: [/const pageBlock = useWriteBlock\(\[market\]\)/, /const blockOf = useWriteBlockOf\(\)/, /archiveHeld = canAutomation \? pageBlock/, /undoHeld = canCampaigns \? pageBlock/, /heldReason=\{archiveHeld\} onClick=\{openNew\}/, /heldReason=\{bulkArchiveHeld\}/, /modeHeld=\{modeHeld \?\? panelBlock\}/, /decideHeld=\{undoHeld \?\? panelBlock\}/, /editHeld=\{panelBlock\}/] },
  { file: `${BID}/rules/RulesTable.tsx`, what: 'the row\'s mode picker and its Archive / Restore', held: [/lockReason: \(g\) => modeLock\(g\.row\) \?\? g\.block/, /const held = h\.archiveHeld \?\? g\.block/] },
  { file: `${BID}/rules/RulePanel.tsx`, what: 'Archive / Restore, Edit all, Roll back', held: [/heldReason=\{p\.archiveHeld\} onClick=\{p\.onArchive\}/, /heldReason=\{p\.editHeld\}/, /heldReason=\{undoHeld\} onClick=\{\(\) => onRollback/] },
  { file: `${BID}/rules/WaitingTab.tsx`, what: 'Approve / Reject', held: [/heldReason=\{aHeld\}/, /heldReason=\{rHeld\}/] },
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
  for (const c of CONTROLS) {
    it(`${c.file}: disabled by the market's write block, reason in WriteBlockedTip`, () => {
      const s = src(c.file)
      expect(s).toMatch(c.button)
      expect(s).toMatch(/<WriteBlockedTip reason=\{/)
    })
  }

  // The Keyword Harvest page (2026-10-11) replaced the parked HvPromote / KeywordHarvestClient: what reaches Amazon (Harvest,
  // Approve, Undo) is HELD with the market's reason (DS Button `heldReason`, focusable), per row and in the bulk bar.
  it('the harvest page holds what reaches Amazon on a market Nexus only reads', () => {
    expect(src('rules-automation/keyword-harvest/terms/TermsView.tsx')).toMatch(/const a = writeAccess\(row\.market\); return a\.canWrite \? null : a\.reason/)
    expect(src('rules-automation/keyword-harvest/terms/termsColumns.tsx')).toMatch(/ctx\.current\.manageHeld \?\? ctx\.current\.writeHeld\(row\)/)
  })
})
