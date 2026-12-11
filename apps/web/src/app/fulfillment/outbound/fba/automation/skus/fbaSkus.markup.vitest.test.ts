/**
 * Outbound › FBA automation › SKU settings — the markup (boards F03FbaSkuSettings, F04FbaCalculator): the calculator's
 * body (twelve steps, Trigger marked Coming later, case only vs case + loose with one pressed) and the dialog's held
 * buttons, each with its reason, never plain disabled. And the page writes nothing: no request in its files but a GET.
 * Server markup only (Node, no clicks): the real clicks are `smoke/outbound/fba-automation.spec.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { FBA_SEND_DEFAULTS, fbaSendQty } from '@nexus/shared/fba-send-qty'

vi.mock('next/navigation', () => ({ usePathname: () => '/fulfillment/outbound/fba/automation/skus', useSearchParams: () => new URLSearchParams('') }))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))
vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))

const { CalcBody } = await import('./FbaCalcModal')
const { HELD, calcView } = await import('./fbaSkusModel')

const decode = (s: string) => s.replace(/&#x27;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

const settings = { ...FBA_SEND_DEFAULTS }
const result = fbaSendQty({
  fbaAvailable: 10, amazonInTransit: 4, amazonInTransitStale: false, markedShipped: 6, inOpenPlans: 5, inDrafts: 3, speed: 2,
  ownChannelsPerDay: 1, fromAvailable: 500, inOpenDraftsFromHere: 3, freeSealed: [{ unitsPerCase: 12, cases: 4 }, { unitsPerCase: 6, cases: 2 }],
  soldFbaAndFbm: false, settings,
})
const row = {
  ...result, productId: 'p1', sku: 'AIREON-VEST-YEL-L', name: 'Aireon vest yellow L', amazonSays: { qty: 40, market: 'IT', daysOfSupply: 12, asOf: '2026-12-10' },
  sendQty: result.ours?.units ?? null, amazonInTransit: 4, markedShipped: 6, fromAvailable: 500, fromFreeSealed: [{ unitsPerCase: 12, cases: 4 }, { unitsPerCase: 6, cases: 2 }],
  inOpenDraftsFromHere: 3, ownChannelsPerDay: 1,
}
const view = calcView(row, {
  from: { id: 'w1', code: 'IT-MAIN' }, market: 'IT', pool: { locationId: 'l1', code: 'AMAZON-EU-FBA', markets: ['IT', 'DE'] },
  settings, settingsSource: 'DEFAULTS', speedWindowDays: 30, generatedAt: '2026-12-11T08:45:00Z',
}, { now: Date.parse('2026-12-11T09:00:00Z'), timeZone: 'UTC' })

describe('the calculator body', () => {
  const out = decode(renderToStaticMarkup(createElement(CalcBody, { view, current: view.sides[1] })))

  it('twelve numbered steps with their results; Trigger is Coming later', () => {
    expect(out.match(/<li /g)).toHaveLength(12)
    for (const words of ['Amazon sales a day', 'FBA in transit', 'max(Amazon shipped + receiving 4, marked shipped 6)', 'Need', 'Warehouse free', 'Pack · Case + loose', '4 × 12 + 2 × 6 + 18 loose = 78']) {
      expect(out).toContain(words)
    }
    expect(out.match(/Coming later/g)?.length).toBeGreaterThanOrEqual(1)
  })

  it('Amazon says · Ours · IT-MAIN available; case only vs case + loose, one pressed', () => {
    for (const words of ['Amazon says (IT)', 'Ours', 'IT-MAIN available', 'Case only', 'Case + loose · FBA settings', '60 units', '78 units']) expect(out).toContain(words)
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(out.match(/aria-pressed="false"/g)).toHaveLength(1)
    expect(out).not.toMatch(/aria-disabled/)
  })
})

describe('a skipped SKU', () => {
  it('the packing panel says "Skipped: <words>"; no units, no cover after, nothing to choose', () => {
    const stale = fbaSendQty({
      fbaAvailable: 10, amazonInTransit: 0, amazonInTransitStale: true, markedShipped: 0, inOpenPlans: 0, inDrafts: 0, speed: 2,
      ownChannelsPerDay: 0, fromAvailable: 500, inOpenDraftsFromHere: 0, freeSealed: [], soldFbaAndFbm: false, settings,
    })
    const sv = calcView({ ...row, ...stale, sendQty: null }, {
      from: { id: 'w1', code: 'IT-MAIN' }, market: 'IT', pool: { locationId: 'l1', code: 'AMAZON-EU-FBA', markets: ['IT'] },
      settings, settingsSource: 'DEFAULTS', speedWindowDays: 30, generatedAt: '2026-12-11T08:45:00Z',
    })
    const out = decode(renderToStaticMarkup(createElement(CalcBody, { view: sv, current: null })))
    expect(out).toContain('Skipped: Amazon’s inbound numbers for this SKU are older than 48 h')
    expect(out).not.toContain('aria-pressed')
    expect(out).not.toContain('FBA cover once all arrives')
  })
})

describe('held reasons', () => {
  it('every held control of the page and the dialog has a "Coming later" reason', () => {
    for (const reason of [HELD.edit, HELD.customize, HELD.changeRule, HELD.use, HELD.level]) expect(reason).toMatch(/^Coming later: /)
  })

  it('the files pass every held button a reason (heldReason={HELD.…} or a sentence), never plain disabled', () => {
    const dir = path.dirname(new URL(import.meta.url).pathname)
    for (const file of ['FbaSkusClient.tsx', 'FbaCalcModal.tsx']) {
      const text = readFileSync(path.join(dir, file), 'utf8')
      expect(text, file).not.toMatch(/\sdisabled(=|\s|>)/)
      for (const m of text.matchAll(/heldReason=\{([^}]*)\}/g)) expect(m[1], file).toMatch(/^HELD\.\w+$|^answer \? null : '.+'$/)
    }
  })
})

describe('nothing on this page writes', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname)
  const sources = readdirSync(dir).filter((f) => /\.(tsx?|css)$/.test(f) && !f.includes('.vitest.'))

  it('its files make GET requests only: no method, no keyed command, no FBA quantity', () => {
    expect(sources.sort()).toEqual(['FbaCalcModal.tsx', 'FbaSkusClient.tsx', 'fbaSkus.module.css', 'fbaSkusModel.ts', 'page.tsx'])
    for (const file of sources.filter((f) => !f.endsWith('.css'))) {
      const text = readFileSync(path.join(dir, file), 'utf8')
      expect(text, file).not.toMatch(/method:\s*['"`]/)
      expect(text, file).not.toMatch(/\bsendCommand\b|\bCommandKey\b/)
      expect(text, file).not.toMatch(/\b(POST|PUT|PATCH|DELETE)\b/)
    }
  })
})

describe('audit 12-11: the grid and the dialog follow the boards (source checks)', () => {
  const src = (f: string) => readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), f), 'utf8')

  it('SKU settings: compact rows (32 px photos) and the Product cell title first, the SKU (mono) under it', () => {
    const client = src('FbaSkusClient.tsx')
    expect(client).toMatch(/<NexusGrid<SkuSettingRow>[\s\S]*?rows="media"\s+density="compact"/)
    expect(client).toMatch(/<IdentityCell image=\{data\.image\} title=\{data\.title !== data\.sku \? data\.title : [^\n]*sub=\{[^\n]*<span className="nds-cell-sku">\{data\.sku\}<\/span>/)
  })

  it('the calculator: a title that wraps, step numbers in round badges, formulas in mono, 44 px footer buttons on a phone', () => {
    expect(src('FbaCalcModal.tsx')).toMatch(/title=\{<span className=\{s\.titleWrap\}>/)
    const css = src('fbaSkus.module.css')
    expect(css).toMatch(/\.titleWrap \{[^}]*white-space: normal/)
    expect(css).toMatch(/\.stepN \{[^}]*border-radius: var\(--nds-radius-round\)/)
    expect(css).toMatch(/\.stepEq \{[^}]*font-family: var\(--nds-font-mono\)/)
    expect(css).toMatch(/@media \(max-width: 760px\) \{\s*\.footBtn \{\s*min-height: 44px/)
  })
})
