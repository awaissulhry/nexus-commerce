import { describe, expect, it } from 'vitest'
import { createRequestBody } from '@nexus/factory-domain/product/changes/contracts'
import { COST_CODES, HISTORY_CODES } from '@nexus/factory-domain/product/history/rules'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { renderView, textOf } from '../../../../lib/record-thread/parts/testing'
import { DEMO_USER } from '../../../../shell/design-data'
import { CAN, recordModel, REVISIONS, StyleDesign } from '../demo/fixtures'
import { ASK_MAX, askBodyOf, askedCountOf, askLinesOf, askProblemOf, asksCan, markDoneOf, openAsksOf } from './asks-model'
import { ASK_ROWS, demoAsks, demoVersions, VERSIONS } from './fixtures'
import { revisionLinesOf, revisionLinesOfStyle } from './model'

/**
 * owr-s4-8 step 3 (G4, walks 64 and 66; design prototype prod.js, the Versions & changes branch and prodChanges) — the tab's face: the
 * answer line, Revisions, Changes asked ("What must change?" → "Ask for the change", "Mark as done" for today's change right mapped to
 * ACCEPTED, the yellow tone and the tab's count), today's parts in the closed "More", Sales' revisions-only view, and the walls (no
 * amount on the face; four eyes on one's own ask; the request the field sends is the API's own contract). Written, not run (Owner
 * rule: checks at the end).
 */

const ME = DEMO_USER.id
const owner = () => recordModel('owner', { tab: 'versions', versions: demoVersions(), asks: demoAsks() })
const sales = () => recordModel('sales', { tab: 'versions', asks: demoAsks({}, ['product.changes.view', 'product.changes.request']) })
const part = (html: string, id: string, next?: string) => {
  const from = html.indexOf(`id="${id}"`)
  const to = next ? html.indexOf(`id="${next}"`, from + 1) : -1
  return html.slice(from, to < 0 ? undefined : to)
}

describe('step 3 — who reads, asks and marks (no new right: today’s change right marks)', () => {
  it('product.changes.view reads, .request asks, .manage marks as done', () => {
    expect(asksCan(['product.changes.view', 'product.changes.request'])).toEqual({ view: true, request: true, manage: false })
    expect(asksCan(['product.changes.view', 'product.changes.request', 'product.changes.manage'])).toEqual({ view: true, request: true, manage: true })
    expect(asksCan(['product.bom.view', 'product.drafts.edit'])).toEqual({ view: false, request: false, manage: false })
  })
  it('"Mark as done": only on an open ask, only with the change right; one’s own ask is held (four eyes); a write on its way holds it', () => {
    const manage = { manage: true }
    expect(markDoneOf({ state: 'open', mine: false }, { manage: false }, false)).toBe('hidden')
    expect(markDoneOf({ state: 'done', mine: false }, manage, false)).toBe('hidden')
    expect(markDoneOf({ state: 'rejected', mine: false }, manage, false)).toBe('hidden')
    expect(markDoneOf({ state: 'open', mine: true }, manage, false)).toBe('own')
    expect(markDoneOf({ state: 'open', mine: false }, manage, true)).toBe('busy')
    expect(markDoneOf({ state: 'open', mine: false }, manage, false)).toBe('ready')
  })
})

describe('step 3 — the asks as rows', () => {
  it('newest first; Open for OPEN and IN_REVIEW, Done for ACCEPTED and DONE, Rejected said as it is; the office as You / A colleague', () => {
    const lines = askLinesOf(ASK_ROWS, ME)
    expect(lines.map((line) => line.at)).toEqual([...lines.map((line) => line.at)].sort().reverse())
    expect(lines.find((line) => line.text === 'Reflective tab on the left sleeve')).toMatchObject({ state: 'open', mine: true, who: { key: 'person.me' } })
    expect(lines.find((line) => line.text === 'A wider collar')).toMatchObject({ state: 'open', mine: false, who: { key: 'person.other' } })
    expect(askLinesOf([{ ...ASK_ROWS[0]!, status: 'IN_REVIEW' }], ME)[0]!.state).toBe('open')
    expect(askLinesOf([{ ...ASK_ROWS[0]!, status: 'ACCEPTED' }], ME)[0]!.state).toBe('done')
    expect(askLinesOf([{ ...ASK_ROWS[0]!, status: 'DONE' }], ME)[0]!.state).toBe('done')
    expect(askLinesOf([{ ...ASK_ROWS[0]!, status: 'REJECTED' }], ME)[0]!.state).toBe('rejected')
    // A customer's ask says who asked (the customer), a floor ask names no worker.
    const customer = ASK_ROWS.find((row) => row.source === 'CUSTOMER')!
    expect(askLinesOf([customer], ME)[0]!.who.key).toBe('raised.party')
    const floor = ASK_ROWS.find((row) => row.source === 'FLOOR')!
    expect(askLinesOf([floor], ME)[0]!).toMatchObject({ who: { key: 'source.FLOOR' }, mine: false })
  })
  it('the tab’s yellow count: the open asks; null while not read and when none is open (unknown is not zero)', () => {
    expect(openAsksOf(ASK_ROWS)).toBe(4)
    expect(askedCountOf(demoAsks())).toBe(4)
    expect(askedCountOf(demoAsks({ part: { status: 'loading' } }))).toBeNull()
    expect(askedCountOf(demoAsks({ part: { status: 'ready', value: { rows: ASK_ROWS.filter((row) => row.status === 'ACCEPTED'), complete: true } } }))).toBeNull()
    expect(askedCountOf(undefined)).toBeNull()
  })
  // owr-s4-6 (follow-up of owr-s4-8; prototype prodTabs): the count stands in the tab strip after "Versions & changes", the hint "A change
  // is asked" on the tab's name. owr-s4-14b (look C3; prototype prod.js:69 tone 'yellow', v2.css:115; pin moved, not loosened): the count
  // is the design's YELLOW mark (`fw-pd-tabmark`), never the grey DS tab count.
  it('the tab strip: Versions & changes carries the count of open asks and its hint; no other tab has a count', () => {
    const strip = (html: string) => html.slice(html.indexOf('nds-tabs'), html.indexOf('</nav>', html.indexOf('nds-tabs')))
    const html = renderView(StyleDesign, owner(), 'en')
    const tabs = strip(html)
    expect(tabs.match(/class="fw-pd-tabmark"/g)?.length).toBe(1)
    expect(tabs).not.toContain('nds-tab-count')
    expect(tabs).toContain('title="A change is asked"')
    expect(textOf(tabs)).toContain('Versions & changes 4')
    expect(strip(renderView(StyleDesign, owner(), 'it'))).toContain('title="È chiesta una modifica"')
    const none = strip(renderView(StyleDesign, recordModel('owner', { tab: 'versions', versions: demoVersions(), asks: demoAsks({ part: { status: 'ready', value: { rows: [], complete: true } } }) }), 'en'))
    expect(none).not.toContain('fw-pd-tabmark')
    expect(none).not.toContain('A change is asked')
  })
})

describe('step 3 — asking: one field, the reason (S4 lead), the API’s own contract', () => {
  it('nothing written → "Write what must change first."; more than 200 → its own words; else sent', () => {
    expect(askProblemOf('')).toBe('versions.asks.empty')
    expect(askProblemOf('   ')).toBe('versions.asks.empty')
    expect(askProblemOf('x'.repeat(ASK_MAX + 1))).toBe('versions.asks.long')
    expect(askProblemOf('A wider collar')).toBeNull()
    expect(ASK_MAX).toBe(200)
  })
  it('the words are the reason and the title; source OFFICE; about the product as it is; a style of every company is numbered in the page’s company', () => {
    const own = askBodyOf({ id: '0190f0e2-1111-7000-8000-000000000001', companyId: '0190f0e2-2222-7000-8000-000000000001' }, '0190f0e2-2222-7000-8000-000000000009', '  A wider collar  ')
    expect(own).toEqual({ styleId: '0190f0e2-1111-7000-8000-000000000001', source: 'OFFICE', title: 'A wider collar', reason: 'A wider collar' })
    const wide = askBodyOf({ id: '0190f0e2-1111-7000-8000-000000000001', companyId: null }, '0190f0e2-2222-7000-8000-000000000009', 'A wider collar')
    expect(wide.companyId).toBe('0190f0e2-2222-7000-8000-000000000009')
    expect('revisionId' in own).toBe(false)
    // Wall: the body the field sends is the API's own contract (factory-domain createRequestBody).
    expect(createRequestBody.safeParse(own).success).toBe(true)
    expect(createRequestBody.safeParse(wide).success).toBe(true)
  })
})

describe('step 3 — Revisions', () => {
  it('by name from the tab’s read: released → who released it and when; a draft → who made it', () => {
    const lines = revisionLinesOf(VERSIONS.revisions)
    expect(lines.map((line) => [line.revision, line.status])).toEqual([[3, 'DRAFT'], [2, 'RELEASED'], [1, 'OBSOLETE']])
    expect(lines[0]).toMatchObject({ who: { name: 'Alex Demo' }, at: VERSIONS.revisions[0]!.createdAt, note: VERSIONS.revisions[0]!.changeNote })
    expect(lines[1]).toMatchObject({ who: { name: 'Bianca Demo' }, at: VERSIONS.revisions[1]!.releasedAt })
  })
  it('from the product’s own read (sales): You / A colleague, never a name it does not have', () => {
    const lines = revisionLinesOfStyle(REVISIONS, ME)
    expect(lines.map((line) => line.revision)).toEqual([3, 2, 1])
    expect(lines.every((line) => line.who === null || 'key' in line.who)).toBe(true)
  })
})

describe('step 3 — the face on the page', () => {
  it('the owner: the answer line, Revisions with Draft / Released / Replaced, Changes asked (yellow, Open / Done, Mark as done), the field, More closed last', () => {
    const html = renderView(StyleDesign, owner(), 'en')
    const text = textOf(html)
    expect(text).toContain('Rev 2 released · Rev 3 draft. A released revision is frozen. A change goes into the next revision.')
    const revisions = textOf(part(html, 'pd-vr-revisions', 'pd-vr-asks'))
    for (const words of ['Revisions', 'Revision 3', 'Revision 2', 'Revision 1', 'Draft', 'Released', 'Replaced', 'Bianca Demo']) expect(revisions).toContain(words)
    const asks = part(html, 'pd-vr-asks', 'pd-vr-more')
    expect(asks).toContain('fw-sec-tone-yellow')
    for (const words of ['Changes asked', 'A wider collar', 'Open', 'Done', 'Mark as done', 'What must change?', 'Ask for the change']) expect(textOf(asks)).toContain(words)
    expect(asks).toContain('placeholder="For example: a wider collar"')
    // owr-s4-6 (fix of this pin): the DS Input passes maxLength through (packages/ui Input `...rest`); React writes the prop under its
    // own name (`maxLength`, react-dom server aliases only a few). The model refuses the 201st character too (ASK_MAX = 200).
    expect(asks).toContain('maxLength="200"')
    expect(ASK_MAX).toBe(200)
    expect(askProblemOf('x'.repeat(201))).toBe('versions.asks.long')
    expect(askProblemOf('x'.repeat(200))).toBeNull()
    // Four eyes: one's own ask is held with why; a colleague's is not.
    expect(asks).toContain('You asked for this change: another person marks it as done (four eyes).')
    expect(html.indexOf('id="pd-vr-asks"')).toBeLessThan(html.indexOf('id="pd-vr-more"'))
    expect(textOf(part(html, 'pd-vr-more'))).toContain('Compare revisions')
  })
  it('none asked: "No change is asked." and the section is not yellow', () => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'versions', versions: demoVersions(), asks: demoAsks({ part: { status: 'ready', value: { rows: [], complete: true } } }) }), 'en')
    const asks = part(html, 'pd-vr-asks', 'pd-vr-more')
    expect(textOf(asks)).toContain('No change is asked.')
    expect(asks).not.toContain('fw-sec-tone-yellow')
  })
  it('Sales (walk 66): the revisions-only view asks for a change; no "Mark as done", no More (no BOM right), no amount', () => {
    const html = renderView(StyleDesign, sales(), 'en')
    const text = textOf(html)
    expect(text).toContain('A released revision is frozen. A change goes into the next revision.')
    expect(text).toContain('What must change?')
    expect(text).toContain('Ask for the change')
    expect(text).not.toContain('Mark as done')
    expect(html).not.toContain('id="pd-vr-more"')
    expect(textOf(part(html, 'pd-vr-revisions'))).not.toMatch(/€/)
  })
  it('the designer (the BOM’s read, no change right today): the asks are not in the role, no field, no Mark as done (look row: waits lead 68)', () => {
    const html = renderView(StyleDesign, recordModel('designer', { tab: 'versions', can: CAN.designer, versions: demoVersions({}, ['product.bom.view']), asks: demoAsks({}, []) }), 'en')
    const asks = textOf(part(html, 'pd-vr-asks', 'pd-vr-more'))
    expect(asks).toContain('The changes asked are not in your role.')
    expect(asks).not.toContain('What must change?')
    expect(asks).not.toContain('Mark as done')
  })
  it('the field’s problem under it; a refused write in Products › Changes’ words; the last write said once', () => {
    expect(textOf(renderView(StyleDesign, recordModel('owner', { tab: 'versions', versions: demoVersions(), asks: demoAsks({ problem: { ns: 'overview', key: 'versions.asks.empty' } }) }), 'en'))).toContain('Write what must change first.')
    expect(textOf(renderView(StyleDesign, recordModel('owner', { tab: 'versions', versions: demoVersions(), asks: demoAsks({ problem: { ns: 'changes', key: 'refusal.ACCEPT_OWN_REQUEST' } }) }), 'en'))).toContain('You raised this request')
    expect(textOf(renderView(StyleDesign, recordModel('owner', { tab: 'versions', versions: demoVersions(), asks: demoAsks({ said: 'versions.asks.asked' }) }), 'en'))).toContain('The change is asked.')
  })
  it('a failed read says so with Try again — never "No change is asked."', () => {
    const asks = textOf(part(renderView(StyleDesign, recordModel('owner', { tab: 'versions', versions: demoVersions(), asks: demoAsks({ part: { status: 'error', problem: 'problem.unavailable' } }) }), 'en'), 'pd-vr-asks', 'pd-vr-more'))
    expect(asks).toContain('The changes asked could not be read.')
    expect(asks).toContain('Try again')
    expect(asks).not.toContain('No change is asked.')
  })
  it('money wall: no amount in Revisions or Changes asked, even for the owner with the cost grain (the cost difference stays in Compare and Drift)', () => {
    // owr-s4-14b (moved to the new truth, never loosened): the design's "What changed" (prod.js:116, 123) carries the OWNER's own
    // money lines, marked "only you see it" — the amounts stand there and nowhere else before More.
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'versions', versions: demoVersions(), asks: demoAsks(), history: OWNER_HISTORY }), 'en')
    expect(textOf(html.slice(html.indexOf('id="pd-vr-revisions"'), html.indexOf('id="pd-vr-history"')))).not.toMatch(/€|\bEUR\b/)
    expect(textOf(part(renderView(StyleDesign, owner(), 'en'), 'pd-vr-revisions', 'pd-vr-more'))).not.toMatch(/€|\bEUR\b/)
  })
})

// ---- owr-s4-14b item 14 (SP-22 / SP-23; design prod.js:110, 126-131): What changed on the page -------------------------------------

const HISTORY_LINE = { code: 'CHANGE_ASKED', subject: null, from: null, to: 'A wider collar', at: '2026-11-26T07:00:00.000Z', source: 'OFFICE', by: 'Sam Sales' }
const SALES_HISTORY = { part: { status: 'ready', value: { lines: [HISTORY_LINE], people: [] } } } as never
const OWNER_HISTORY = {
  part: { status: 'ready', value: { lines: [HISTORY_LINE], costLines: [{ code: 'OTHER_COST', subject: 'Agent commission', from: '6.5', to: '7', currency: 'EUR', at: '2026-11-25T07:00:00.000Z', source: 'OFFICE', by: 'Olivia Owner' }], people: [] } },
} as never

describe('step 3 — What changed (owr-s4-14b item 14)', () => {
  it('after Changes asked and before More (prod.js:110); the owner reads the money line with "only you see it" (prod.js:128)', () => {
    const html = renderView(StyleDesign, recordModel('owner', { tab: 'versions', versions: demoVersions(), asks: demoAsks(), history: OWNER_HISTORY }), 'en')
    expect(html.indexOf('id="pd-vr-asks"')).toBeLessThan(html.indexOf('id="pd-vr-history"'))
    expect(html.indexOf('id="pd-vr-history"')).toBeLessThan(html.indexOf('id="pd-vr-more"'))
    const history = textOf(part(html, 'pd-vr-history', 'pd-vr-more'))
    for (const words of ['What changed', 'Change asked · A wider collar', 'Sam Sales · 26/11 08:00', 'Agent commission', 'only you see it']) expect(history).toContain(words)
  })
  it('Sales (walk 66): What changed on the revisions-only view, no money line, no amount', () => {
    const html = renderView(StyleDesign, recordModel('sales', { tab: 'versions', asks: demoAsks({}, ['product.changes.view', 'product.changes.request']), history: SALES_HISTORY }), 'en')
    const history = textOf(part(html, 'pd-vr-history'))
    expect(history).toContain('What changed')
    expect(history).toContain('Change asked · A wider collar')
    expect(history).not.toContain('only you see it')
    expect(history).not.toMatch(/€|\bEUR\b/)
  })
})

describe('step 3 — every word of the face in it and en', () => {
  const KEYS = [
    'versions.answer', 'versions.noRevision', 'versions.revisions.title', 'versions.revisions.info', 'versions.revisions.rev',
    'versions.flag.DRAFT', 'versions.flag.RELEASED', 'versions.flag.OBSOLETE',
    'versions.asks.title', 'versions.asks.info', 'versions.asks.none', 'versions.asks.held', 'versions.asks.failed', 'versions.asks.retry',
    'versions.asks.state.open', 'versions.asks.state.done', 'versions.asks.state.rejected', 'versions.asks.markDone', 'versions.asks.markDoneOf', 'versions.asks.ownHeld',
    'versions.asks.field', 'versions.asks.placeholder', 'versions.asks.ask', 'versions.asks.empty', 'versions.asks.long', 'versions.asks.asked', 'versions.asks.marked', 'versions.asks.newest',
    'versions.more.answer', 'versions.more.info',
    // owr-s4-14b item 14: What changed
    'versions.history.title', 'versions.history.info', 'versions.history.none', 'versions.history.failed', 'versions.history.onlyYou', 'versions.history.older_one', 'versions.history.older_other',
    'versions.history.done', 'versions.history.rejected', 'versions.history.who.colleague', 'versions.history.who.FLOOR', 'versions.history.who.CUSTOMER', 'versions.history.who.SYSTEM',
    'versions.history.sized.MADE_TO_MEASURE', 'versions.history.sized.IN_SIZES',
    'versions.history.ce.CHECK_AGAIN', 'versions.history.ce.CHECKED', // owr-s5-f5 (row 8)
    ...[...HISTORY_CODES, ...COST_CODES].map((code) => `versions.history.code.${code}`),
    ...['REVISION_STARTED', 'REVISION_RELEASED', 'DRAFT_DROPPED', 'TECH_PACK_PDF', 'PINS', 'STANDARD_COST_KEPT', 'STANDARD_COST_ASKED', 'COST_SHEET_MADE', 'COST_SHEET_APPROVED', 'COST_SHEET_CHANGED'].map((code) => `versions.history.detail.${code}`),
  ]
  it('products-overview', () => {
    for (const locale of LOCALES) {
      const dictionary = CATALOGUE[locale]['products-overview'] ?? {}
      expect(KEYS.filter((key) => !(key in dictionary)), locale).toEqual([])
    }
  })
})
