/**
 * Outbound › Removals — server markup (Node, no DOM) of board O28Removals: every action that would write is held with
 * its reason (aria-disabled + aria-description, never plain disabled), the words are the board's, the sample is MOSS,
 * and nothing in the folder reads or sends anything (no fetch).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { keyHintWords } from '@/design-system/grid/toolbars'

const fetchSpy = vi.fn(() => Promise.reject(new Error('Removals must not fetch')))
const realFetch = globalThis.fetch
beforeAll(() => { globalThis.fetch = fetchSpy as unknown as typeof fetch })
afterAll(() => { globalThis.fetch = realFetch })

const screen = await import('./RemovalsScreen')
const { RemovalsActions, RemovalsTitle, StepsBody, StepsFooter } = screen
const { ItemsCell, RemovalCell, RouteCell, WhereCell } = await import('./removalsColumns')
const {
  LATER_BANNER, NEW_REMOVAL_HELD, REMOVALS_KEY_HINTS, SAMPLE_REMOVALS, SEND_HELD, removalRows, removalSteps, whereSteps,
} = await import('./removalsModel')

const noop = () => {}
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
/** Every <button …> of a piece of markup. */
const buttons = (out: string) => out.match(/<button[^>]*>.*?<\/button>/g) ?? []
const held = (out: string, name: string) => buttons(out).find((b) => b.includes(name))

function expectHeld(button: string | undefined, reason: string) {
  expect(button).toBeDefined()
  expect(button).toContain('aria-disabled="true"')
  expect(button).toContain(`aria-description="${reason}"`)
  expect(button).not.toMatch(/\sdisabled=""/)
}

describe('header', () => {
  it('Removals with its "Coming later" tag', () => {
    expect(html(createElement(RemovalsTitle))).toMatch(/^Removals <span class="nds-tag neutral[^"]*">Coming later<\/span>$/)
  })
  it('How it will work opens the steps; New removal is held with its reason', () => {
    const out = html(createElement(RemovalsActions, { onSteps: noop }))
    expect(held(out, 'How it will work')).not.toContain('aria-disabled')
    expectHeld(held(out, 'New removal'), NEW_REMOVAL_HELD)
    expect(NEW_REMOVAL_HELD).toBe('Coming later: FBA removals have no service or route yet')
  })
})

describe('How it will work (the wizard)', () => {
  const footer = (step: number) => html(createElement(StepsFooter, { step, onClose: noop, onBack: noop, onNext: noop }))

  it('Close · Next step on the first step, Close · Back · Next step in the middle', () => {
    expect(buttons(footer(0)).map((b) => b.replace(/<[^>]+>/g, ''))).toEqual(['Close', 'Next step'])
    expect(buttons(footer(1)).map((b) => b.replace(/<[^>]+>/g, ''))).toEqual(['Close', 'Back', 'Next step'])
  })

  it('the last step: Send to Amazon is held with its reason, never plain disabled', () => {
    const out = footer(2)
    expect(buttons(out).map((b) => b.replace(/<[^>]+>/g, ''))).toEqual(['Close', 'Back', 'Send to Amazon'])
    expectHeld(held(out, 'Send to Amazon'), SEND_HELD)
    expect(SEND_HELD).toBe('Coming later: no route sends a removal yet')
  })

  it('the three steps in the board words: done, current, pending (a hollow ring, no "not yet")', () => {
    expect(removalSteps(1).map((s) => [s.label, s.tone, s.at])).toEqual([
      ['Draft: SKUs, units, Return or Dispose', 'success', undefined],
      ['Preview: Amazon checks the SKUs and units', 'info', undefined],
      ['A person sends it to Amazon', 'neutral', null],
    ])
    const out = html(createElement(StepsBody, { step: 0 }))
    expect(out).toContain('Return comes back to IT-MAIN as an Inbound arrival.')
    expect(out).toContain('Up to 200 lines; units must be free at FBA.')
    expect(out).toContain('Live Amazon change with removal fees. Never sent by a rule.')
    expect(out.match(/is-pending/g)).toHaveLength(2)
    expect(out).not.toContain('not yet')
  })
})

describe('the list', () => {
  it('Open shows the one MOSS sample; Done is empty', () => {
    const open = removalRows('open')
    expect(open.map((r) => [r.id, r.typeText, r.sku, r.title, r.itemSub, r.route, r.statusText, r.source, r.created])).toEqual([
      ['RMV-2291', 'Return to our warehouse', 'MOSS-BAG-GRN-12', 'MOSS Tank Bag 12 L', ' · Green · × 4', 'Amazon IT FBA → IT-MAIN', 'In progress', 'Made in Seller Central', 'Thu 3 Dec'],
    ])
    expect(removalRows('done')).toEqual([])
  })

  it('MOSS only, never AIRMESH', () => {
    expect(SAMPLE_REMOVALS.every((r) => r.sku.startsWith('MOSS-') && r.title.startsWith('MOSS '))).toBe(true)
    expect(JSON.stringify(SAMPLE_REMOVALS)).not.toMatch(/airmesh/i)
  })

  it('cells: the id, the product with SKU · variant · units, the route chips, where it is', () => {
    const row = removalRows('open')[0]!
    const cell = { data: row } as never
    expect(html(createElement(RemovalCell, cell))).toBe('<span class="nds-cell-sku">RMV-2291</span>')
    const items = html(createElement(ItemsCell, cell))
    expect(items).toContain('MOSS Tank Bag 12 L')
    expect(items).toContain('<span class="nds-cell-sku">MOSS-BAG-GRN-12</span><span> · Green · × 4</span>')
    // Visual pass (board O28): From → to as two chips and an arrow, the words once for a screen reader.
    const route = html(createElement(RouteCell, cell))
    expect(route).toMatch(/>Amazon IT FBA<[^]*<svg[^]*>IT-MAIN</)
    expect(route).toContain('<span class="nds-vh">Amazon IT FBA → IT-MAIN</span>')
    // Where it is: the step line, "Shipped by Amazon", Step 2 of 4, in progress; no dates.
    const where = html(createElement(WhereCell, cell))
    expect(where).toContain('data-layout="compact"')
    expect(where).toContain('Shipped by Amazon')
    expect(where).toContain('Step 2 of 4')
    expect(where).toContain('in progress')
  })

  it('where it is per status: Requested · Shipped by Amazon · Received · Checked; a draft is at none', () => {
    expect(whereSteps('IN_PROGRESS').map((x) => x.state)).toEqual(['done', 'current', 'todo', 'todo'])
    expect(whereSteps('PENDING')[0]).toMatchObject({ state: 'current', since: 'pending at amazon' })
    expect(whereSteps('COMPLETED').map((x) => x.state)).toEqual(['done', 'done', 'done', 'current'])
    expect(whereSteps('DRAFT').every((x) => x.state === 'todo')).toBe(true)
    expect(LATER_BANNER.title).toBe('Coming later: removals are not read yet')
  })

  it('the ONE key hint', () => {
    expect(keyHintWords(REMOVALS_KEY_HINTS)).toBe('Keys: 1–2 Tabs')
  })
})

describe('reads and writes nothing', () => {
  it('rendering every part calls no fetch', () => {
    html(createElement(RemovalsActions, { onSteps: noop }))
    for (const step of [0, 1, 2]) {
      html(createElement(StepsFooter, { step, onClose: noop, onBack: noop, onNext: noop }))
      html(createElement(StepsBody, { step }))
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('no file of the screen fetches, calls the API or sends a command', () => {
    const dir = __dirname
    const sources = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !f.includes('.vitest.test.'))
    expect(sources.sort()).toEqual(['RemovalsScreen.tsx', 'removalsColumns.tsx', 'removalsModel.ts'])
    for (const f of [...sources.map((x) => join(dir, x)), join(dir, '..', 'page.tsx')]) {
      const text = readFileSync(f, 'utf8')
      expect([f, /\bfetch\(|apiFetch|sendCommand|getBackendUrl|useSWR|axios|XMLHttpRequest|EventSource/.test(text)]).toEqual([f, false])
    }
  })
})
