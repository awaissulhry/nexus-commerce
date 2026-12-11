/**
 * Outbound › FBA automation — the markup (boards F01FbaAutoHome, F01FbaAutoHomePhone, F08FbaStates): the header's held
 * buttons, the Status card with the Level shown locked, the tiles, the Rules tab's empty state, the phone's buttons and
 * the states. Every held control carries its reason (aria-disabled + aria-description), never plain disabled. And the
 * page writes nothing: no request in its files but a GET. Server markup only (Node, no clicks): the real clicks are
 * `smoke/outbound/fba-automation.spec.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs'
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

const { AutoActions, AutoTiles, PhoneActions, RulesEmpty, StateBanners, StatusCard, TodayBanner } = await import('./FbaAutoParts')
const { HELD, statusItems } = await import('./fbaAutoModel')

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

describe('the header and the phone', () => {
  it('Run now (dry run) · Emergency stop held with the board\'s reason; New rule opens the rule editor', () => {
    const out = html(createElement(AutoActions))
    for (const words of ['Run now (dry run)', 'Emergency stop', 'New rule']) expect(out).toContain(words)
    expect(heldReasons(out)).toEqual([HELD.runNow, HELD.stop])
    expect(out).toContain('href="/fulfillment/outbound/fba/automation/rules/new"')
  })

  it('phone: Dry run · Stop all, held', () => {
    const out = html(createElement(PhoneActions))
    expect(out).toContain('Dry run')
    expect(out).toContain('Stop all')
    expect(heldReasons(out)).toEqual([HELD.runNow, HELD.stop])
  })
})

describe('above the tabs', () => {
  it('the Today banner says what a person does now and that rules come later', () => {
    const out = decode(html(createElement(TodayBanner)))
    expect(out).toContain('Coming later: rules that make FBA drafts')
    expect(out).toContain('Today a person starts every send')
  })

  it('Status: Automation OFF with the Level shown locked, FBA settings a link to its page', () => {
    const out = html(createElement(StatusCard, { items: statusItems({ answer: null, restock: null, heldPlans: { count: 0, partial: false } }) }))
    for (const words of ['Status', 'Automation', 'OFF', 'Level: OFF', 'FBA settings', 'Sending to Amazon', 'No plan held', 'Restock report']) expect(out).toContain(words)
    expect(heldReasons(out)).toEqual([HELD.level])
    expect(out).toContain('href="/fulfillment/outbound/fba/automation/settings"')
  })

  it('tiles: Critical · High · Reorder point press (pressed state); a count not read yet is "—"; Last run on desktop only', () => {
    const desk = html(createElement(AutoTiles, {
      counts: { critical: 2, high: 3, reorder: 7 }, settings: { ...FBA_SEND_DEFAULTS }, drafts: 3, draftUnitsHint: '44 units, not sent',
      band: 'high', onBand: () => {}, onDrafts: () => {},
    }))
    for (const words of ['Critical', 'High', 'Reorder point', 'Drafts waiting', '44 units, not sent', 'Last run', 'cover ≤ 4.5 d']) expect(desk).toContain(words)
    expect(desk).toContain('href="/fulfillment/outbound/fba/automation/runs"')
    expect(desk.match(/aria-pressed="true"/g)).toHaveLength(1)
    const phone = html(createElement(AutoTiles, { counts: null, settings: null, drafts: null, draftUnitsHint: 'not sent to Amazon', band: null, phone: true }))
    expect(phone).not.toContain('Last run')
    expect(phone).not.toContain('aria-pressed')
    expect(phone).toContain('—')
  })

  it('a state names its cause and offers one next step (a link, or Read again)', () => {
    const out = html(createElement(StateBanners, {
      banners: [
        { tone: 'warning', title: 'Held: 1 plan waits', text: 'DE restock: Amazon writes are off for this business.' },
        { tone: 'warning', title: 'XAVIA-HLM-WHT-S skipped: data stale', text: 'Older than 48 h.' },
      ],
      onRetry: () => {},
      actionFor: (b: { title: string }) => (b.title.startsWith('Held') ? { label: 'FBA shipments', href: '/fulfillment/outbound/fba?view=active' } : null),
    }))
    expect(out).toContain('href="/fulfillment/outbound/fba?view=active"')
    expect(out).toContain('Read again')
  })
})

describe('the Rules tab', () => {
  it('no rule yet: the board\'s words, New rule a link to the editor', () => {
    const out = html(createElement(RulesEmpty))
    expect(out).toContain('No FBA rules')
    expect(out).toContain('New rules start OFF')
    expect(heldReasons(out)).toEqual([])
    expect(out).toContain('href="/fulfillment/outbound/fba/automation/rules/new"')
  })
})

describe('nothing on this page writes', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname)
  const sources = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes('.vitest.'))

  it('its files make GET requests only: no method, no keyed command, no FBA quantity', () => {
    expect(sources.sort()).toEqual(['AutoTodayBanner.tsx', 'FbaAutoClient.tsx', 'FbaAutoParts.tsx', 'fbaAutoModel.ts', 'page.tsx', 'useGet.ts'])
    for (const file of sources) {
      const text = readFileSync(path.join(dir, file), 'utf8')
      expect(text, file).not.toMatch(/method:\s*['"`]/)
      expect(text, file).not.toMatch(/\bsendCommand\b|\bCommandKey\b/)
      expect(text, file).not.toMatch(/\b(POST|PUT|PATCH|DELETE)\b/)
    }
  })
})
