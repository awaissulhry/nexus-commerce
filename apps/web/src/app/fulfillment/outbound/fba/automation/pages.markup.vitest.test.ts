/**
 * Outbound › FBA automation — the pages under it (U12 PR 3), server markup (Node, no clicks; the real clicks are
 * `smoke/outbound/fba-automation.spec.ts`, "FBA automation pages"):
 *
 *   New rule (F02)       every control held with the board's reason
 *   Review draft (F05)   Compare packing and See the placement step held; FBA shipments and FNSKU links
 *   Run log (F06)        the Today state, Export CSV held
 *   FBA settings (F07)   live values read-only, every write held
 *
 * Every held control carries its reason (aria-disabled + aria-description), never plain disabled. And the writes: the
 * new pages' files send nothing but GETs; the draft review writes only through FBA shipments' own draft editor.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { FBA_SEND_DEFAULTS } from '@nexus/shared/fba-send-qty'

vi.mock('next/navigation', () => ({ usePathname: () => '/fulfillment/outbound/fba/automation', useSearchParams: () => new URLSearchParams('') }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { RuleFooter, RuleStepCard, RuleTestCard } = await import('./rules/RuleEditorParts')
const { RULE_HELD, ruleSteps } = await import('./rules/ruleEditorModel')
const { RunLogActions, RunLogBody } = await import('./runs/RunLogParts')
const { RUNS_HELD } = await import('./runs/runLogModel')
const { OwnerSwitches, SettingsFooter, SettingsSectionCard } = await import('./settings/SettingsParts')
const { SETTINGS_HELD, bandsLine, settingsSections } = await import('./settings/settingsModel')
const { AfterSendCard, AtAmazonCard, BoxPlanCard, ComparePacking, TodayDraftBanner } = await import('./drafts/DraftReviewParts')
const { REVIEW_HELD } = await import('./drafts/draftReviewModel')
const { TodayBanner } = await import('./FbaAutoParts')
const { AutoTodayBanner, TODAY_TONE } = await import('./AutoTodayBanner')
type Answer = import('./fbaAutoModel').FbaSkuAnswer

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el)
const decode = (s: string) => s.replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

/** Every held control in the markup: its reason, and never a plain `disabled`. */
function heldReasons(out: string): string[] {
  expect(out).not.toMatch(/<button[^>]* disabled=""/)
  const tags = out.match(/<button[^>]*aria-disabled="true"[^>]*>/g) ?? []
  return tags.map((tag) => {
    const reason = tag.match(/aria-description="([^"]*)"/)?.[1]
    expect(reason, `held without a reason: ${tag}`).toBeTruthy()
    return decode(reason!)
  })
}

const answer: Answer = {
  from: { id: 'w1', code: 'IT-MAIN' }, market: 'IT', pool: { locationId: 'l1', code: 'AMAZON-EU-FBA', markets: ['IT', 'DE'] },
  settings: { ...FBA_SEND_DEFAULTS }, settingsSource: 'BUSINESS', speedWindowDays: 30, generatedAt: '2026-12-11T08:45:00Z', truncated: false, rows: [],
}

describe('New rule (F02): fully held', () => {
  it('five steps, each held with its reason; the values a new rule would start from', () => {
    const steps = ruleSteps(answer)
    expect(steps.map((s) => s.title)).toEqual(['When', 'How many', 'From', 'Pack', 'Then'])
    const out = decode(steps.map((step) => html(createElement(RuleStepCard, { step }))).join(''))
    for (const words of ['FBA cover ≤ 16 d', '9 d', '35 d', 'IT-MAIN', 'Case + loose', 'Round up', 'Level', 'Coming later']) expect(out).toContain(words)
    expect(heldReasons(out)).toEqual([RULE_HELD.when, RULE_HELD.howMany, RULE_HELD.from, RULE_HELD.pack, RULE_HELD.then])
    expect(ruleSteps(null)[1].items[0].value).toBe('—')
  })

  it('Cancel is a link back; Test on today\'s data and Save are held; Run the test is held', () => {
    const foot = html(createElement(RuleFooter))
    expect(foot).toContain('href="/fulfillment/outbound/fba/automation"')
    expect(heldReasons(foot)).toEqual([RULE_HELD.test, RULE_HELD.save])
    expect(heldReasons(html(createElement(RuleTestCard)))).toEqual([RULE_HELD.test])
  })
})

describe('Review draft (F05)', () => {
  it('the Today banner; Compare packing and See the placement step held; FBA shipments a link', () => {
    expect(decode(html(createElement(TodayDraftBanner)))).toContain('Today: drafts are made by a person')
    expect(heldReasons(html(createElement(ComparePacking)))).toEqual([REVIEW_HELD.comparePacking])
    const after = html(createElement(AfterSendCard, { fbaShipmentsHref: '/fulfillment/outbound/fba?view=drafts&plan=d1' }))
    expect(heldReasons(after)).toEqual([REVIEW_HELD.placement])
    expect(decode(after)).toContain('href="/fulfillment/outbound/fba?view=drafts&plan=d1"')
    expect(after).toContain('3 · A person confirms the placement')
  })

  it('the box plan and At Amazon (or why it cannot show)', () => {
    const boxes = html(createElement(BoxPlanCard, { boxes: [{ id: '0', title: '2 × sealed case', detail: '50 × 40 × 30 cm · 6 × GALE', weight: '9.6 kg each' }], count: 2 }))
    for (const words of ['Box plan · 2', '2 × sealed case', '9.6 kg each']) expect(boxes).toContain(words)
    const at = html(createElement(AtAmazonCard, { rows: [{ id: 'p1', sku: 'GALE', cover: '3 d', coverTone: 'danger', band: 'Critical', amazonSays: '40', ours: '12' }] }))
    for (const words of ['FBA cover', 'Amazon says', 'Ours', 'GALE', '3 d', '40', '12']) expect(at).toContain(words)
    expect(html(createElement(AtAmazonCard, { rows: [], note: 'You need the View replenishment permission.' }))).toContain('You need the View replenishment permission.')
  })
})

describe('Run log (F06): the Today state', () => {
  it('Rules is a link back, Export CSV held; the banner and the empty list link to FBA shipments and FBA stock', () => {
    const actions = html(createElement(RunLogActions))
    expect(actions).toContain('href="/fulfillment/outbound/fba/automation"')
    expect(heldReasons(actions)).toEqual([RUNS_HELD.exportCsv])
    const body = html(createElement(RunLogBody))
    for (const words of ['Today: there are no FBA runs', 'No runs yet', 'href="/fulfillment/outbound/fba"', 'href="/fulfillment/stock/fba-pan-eu"']) expect(body).toContain(words)
    expect(heldReasons(body)).toEqual([])
  })
})

describe('FBA settings (F07): read-only, every write held', () => {
  it('four sections with the live values; the level, the warehouses and the runs held', () => {
    const sections = settingsSections({ answer, restock: { staleDays: 7, markets: [{ market: 'IT', lastReadAt: '2026-12-10T06:00:00Z', fresh: true }] }, opts: { timeZone: 'UTC', now: Date.parse('2026-12-11T09:00:00Z') } })
    expect(sections.map((s) => s.title)).toEqual(['Business level', 'Days and cover', 'Warehouses that may feed FBA', 'Runs and limits'])
    const out = decode(sections.map((section) => html(createElement(SettingsSectionCard, { section }))).join(''))
    for (const words of ['Saved for this business', '9 d', '7 d', '35 d', '14 d', 'Round up', 'Case + loose', '30 days', 'IT-MAIN', 'AMAZON-EU-FBA', 'Pool markets: IT, DE', 'IT 1 d', bandsLine(answer.settings)]) expect(out).toContain(words)
    expect(heldReasons(out)).toEqual([SETTINGS_HELD.level, SETTINGS_HELD.warehouses, SETTINGS_HELD.runs])
    expect(settingsSections({ answer: null, restock: null })[1].items.every((i) => i.value === '—')).toBe(true)
  })

  it('the bands line from the settings; Reset and Save held; the Owner switches in words', () => {
    expect(bandsLine({ daysToAmazon: 9, safetyDays: 7 })).toBe('Days to Amazon 9 · reorder point = FBA cover ≤ 16 d · High ≤ 9 d · Critical ≤ 4.5 d.')
    const foot = html(createElement(SettingsFooter))
    expect(foot).toContain('No changes')
    expect(heldReasons(foot)).toEqual([SETTINGS_HELD.reset, SETTINGS_HELD.save])
    const owner = decode(html(createElement(OwnerSwitches)))
    for (const words of ['Owner only', 'Server stop', 'Amazon writes', 'Send without approval (AUTO)', 'Locked', 'Always a person']) expect(owner).toContain(words)
  })
})

describe('the writes', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname)
  const filesIn = (sub: string): string[] => readdirSync(path.join(dir, sub)).flatMap((f) => {
    const p = path.join(sub, f)
    return statSync(path.join(dir, p)).isDirectory() ? filesIn(p) : /\.tsx?$/.test(f) && !f.includes('.vitest.') ? [p] : []
  })
  const sources = ['rules', 'drafts', 'runs', 'settings'].flatMap(filesIn)

  it('the new pages send no request but a GET: no method, no keyed command, no FBA quantity', () => {
    expect(sources.length).toBeGreaterThanOrEqual(15)
    for (const file of sources) {
      const text = readFileSync(path.join(dir, file), 'utf8')
      expect(text, file).not.toMatch(/method:\s*['"`]/)
      expect(text, file).not.toMatch(/\bsendCommand\b|\bCommandKey\b|\bfetch\(/)
      expect(text, file).not.toMatch(/\b(POST|PUT|PATCH|DELETE)\b/)
    }
  })

  it('the draft review writes only through FBA shipments\' own draft editor (its routes, keys and unknown-outcome rule)', () => {
    const client = readFileSync(path.join(dir, 'drafts', 'DraftReviewClient.tsx'), 'utf8')
    expect(client).toContain("import { useFbaDraftEditor } from '../../FbaDraftEditor'")
    expect(client).toMatch(/editor\.sendNow\(\)/)
    expect(client).toMatch(/editor\.deleteNow\(\)/)
  })
})

describe('audit 12-11: one Today banner look across FBA automation (boards F01–F07: neutral)', () => {
  it('every page\'s Today banner draws neutral, never info', () => {
    expect(TODAY_TONE).toBe('neutral')
    for (const el of [createElement(TodayBanner), createElement(TodayDraftBanner), createElement(RunLogBody), createElement(AutoTodayBanner, { title: 'Today: x' })]) {
      const out = html(el)
      expect(out).toContain('class="nds-banner neutral"')
      expect(out).not.toContain('nds-banner info')
    }
  })

  it('no page draws its own Today banner: every one goes through AutoTodayBanner', () => {
    const files = ['FbaAutoParts.tsx', 'rules/RuleEditorClient.tsx', 'runs/RunLogParts.tsx', 'settings/SettingsClient.tsx', 'skus/FbaSkusClient.tsx', 'drafts/DraftReviewParts.tsx']
    for (const f of files) {
      const text = readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), f), 'utf8')
      expect(text, f).toMatch(/<AutoTodayBanner /)
      expect(text, f).not.toMatch(/<Banner[^>]*(todayTitle|TODAY_BANNER)/)
    }
  })

  it('the run log is a docked sheet page: banner at the 16 px inset, the list edge to edge (round 2, L1); no FBA automation words claim a read interval', () => {
    const here = path.dirname(new URL(import.meta.url).pathname)
    expect(readFileSync(path.join(here, 'runs/RunLogClient.tsx'), 'utf8')).toContain('className={s.sheetPage}')
    expect(readFileSync(path.join(here, 'runs/RunLogParts.tsx'), 'utf8')).toContain('dock={!phone}')
    expect(readFileSync(path.join(here, 'automationPages.module.css'), 'utf8')).toMatch(/\.sheetAbove \{[^}]*padding: var\(--nds-space-10\) var\(--nds-space-16\) 0/)
    const words = ['runs/runLogModel.ts', 'fbaAutoModel.ts', 'skus/fbaSkusModel.ts', 'settings/settingsModel.ts', 'drafts/draftReviewModel.ts', 'rules/ruleEditorModel.ts']
      .map((f) => readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), f), 'utf8')).join('\n')
    expect(words).not.toMatch(/every \d+ min/)
  })
})
