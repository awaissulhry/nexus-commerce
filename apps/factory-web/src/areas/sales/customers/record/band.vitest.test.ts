import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemDef } from '@nexus/ui/components'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { BandSlotContext, type BandSlot } from '../../../../shell/office/band-slot'
import { bandChatOf } from '../../../_shared/record-frame/model'
import type { RecordBand, RecordFrameProps } from '../../../_shared/record-frame/RecordFrame'
import { bandOf, linesOf, PRINT } from '../../../_shared/record-frame/band-testing' // owr-b-19 (19.2): the ONE band test kit
import type { PartyRecordModel } from '../../../parties/_shared/model'
import { countryName } from '../../../parties/_shared/model'
import { bandHoldMoved, customerBandStatusOf, customerLetterOf, needChipsOf, type CustomerNeeds } from './band-status'
import { designScreen } from './fixtures'
import { CustomerRecordView } from './view/CustomerRecordView'

/**
 * owr-b-5a (plan § 3 D12 "the design band + ⋯ only where a page has more actions (Print inside); you see 3 sample bands first"; R2 § 1g,
 * § 3 F2; prototype rec.js `custBand`, ui.js `bandHTML`) — sample band 1, the CUSTOMER: ‹ Customers · the customer's letter · its name ·
 * "CODE · Country" · ONE status (On hold / Active) · Chat (the design draws it here: `chatInBand`) · ONE main (New order) · ⋯ with every
 * other act of today's band (owr-b-21: no Print, no Keyboard line). No details line, no Live, no People.
 */

// The band the page hands the frame (the real frame draws it): the last one seen.
const seen = vi.hoisted(() => ({ bands: [] as unknown[] }))
vi.mock('../../../_shared/record-frame/RecordFrame', async (original) => {
  const actual = await original<typeof import('../../../_shared/record-frame/RecordFrame')>()
  return {
    ...actual,
    RecordFrame: (props: RecordFrameProps) => {
      seen.bands.push(props.band)
      return createElement(actual.RecordFrame, props)
    },
  }
})
// The DS Menu draws its lines only when opened in the browser; here a ⋯ draws them in place after its trigger, so the band's lines read.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Menu = ({ label, items, triggerProps }: { label: ReactNode; items: readonly MenuItemDef[]; triggerProps?: Record<string, unknown> }) =>
    createElement(
      'span',
      { className: 'menu-stand-in' },
      createElement('button', { type: 'button', 'aria-haspopup': 'menu', ...(triggerProps ?? {}) }, label),
      createElement(
        'ul',
        null,
        items.filter((item) => !item.separator).map((item) => createElement('li', { key: item.id, 'data-line': item.id, ...(item.disabled ? { 'data-held': 'true' } : {}) }, item.label)),
      ),
    )
  return { ...actual, Menu }
})

const caseModel = (id: string): PartyRecordModel & { onHold?: boolean; needs?: CustomerNeeds } => designScreen.cases.find((item) => item.id === id)!.model as PartyRecordModel & { onHold?: boolean; needs?: CustomerNeeds }
function page(id: string, options: { onHold?: boolean | null; slot?: BandSlot; locale?: 'en' | 'it'; hold?: boolean } = {}): { html: string; band: RecordBand } {
  seen.bands.length = 0
  const model = caseModel(id)
  // The case's own hold and needs (the design cases `band-on-hold`, `band-needs`), unless the test names a hold.
  // owr-s2-20: `hold` — the reader may put this customer on hold (the container hands `onPutOnHold`: the band's "Put on hold…").
  const view = createElement(CustomerRecordView, { model, thread: createElement('div', { className: 'stand-in-thread' }, 'messages'), onHold: options.onHold !== undefined ? options.onHold : (model.onHold ?? null), needs: model.needs ?? null, ...(options.hold ? { onPutOnHold: () => undefined } : {}) })
  const html = render(options.slot ? createElement(BandSlotContext.Provider, { value: options.slot }, view) : view, options.locale ?? 'en')
  return { html, band: seen.bands.at(-1) as RecordBand }
}
const VIEW = readFileSync(new URL('./view/CustomerRecordView.tsx', import.meta.url), 'utf8')

describe('owr-b-5a sample band 1 — the customer: the design band, its parts in the design\'s order', () => {
  it('‹ Customers · M · Moda Demo · MODA-DEMO · Italy · Active · Chat · New order · then ONE ⋯ (after the main button)', () => {
    const { html } = page('overview')
    const band = bandOf(html)
    expect(band).toContain('class="fw-rcf-dband"')
    expect(html).not.toContain('nds-detailhdr') // not today's band
    expect(band).toContain('class="fw-cub-pic"')
    const text = textOf(band)
    const at = ['Customers', 'M', 'Moda Demo', `MODA-DEMO · ${countryName('IT', 'en')}`, 'Active', 'Chat', 'New order'].map((part) => text.indexOf(part))
    expect(at.every((index) => index >= 0), at.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(band.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(band.indexOf('aria-haspopup="menu"')).toBeGreaterThan(band.indexOf('New order'))
    expect(band.match(/class="nds-pill /g)).toHaveLength(1) // ONE status
  })

  it('the band the page hands the frame: design, Chat in the band (the design draws it on the customer), a ⋯, no People, no details line', () => {
    const { band } = page('overview')
    expect(band.design).toBe(true)
    expect(band.chatInBand).toBe(true)
    expect(band.noMore).toBeUndefined()
    expect(band.doorsOnPage).toBeUndefined()
    expect(band.meta).toBeUndefined() // the details line left the band (code · country is its words)
    expect(band.people).toBeUndefined()
    expect(band.ref).toBe(`MODA-DEMO · ${countryName('IT', 'en')}`)
    // Chat stays in this band once the conversation lives in the chat panel (the frame's rule); the invoice and work order lose it.
    expect(bandChatOf({ chatInBand: band.chatInBand === true, toPanel: true })).toBe(true)
  })

  it('no Live in the band (W12), no roles, no tax mode, no VIES mark, no "Updated hh:mm" — and Projects (n) is no longer a chip', () => {
    const band = bandOf(page('overview').html)
    expect(band).not.toContain('fw-pty-asof')
    expect(band).not.toContain('fw-pty-hint')
    expect(band).not.toContain('fw-rcf-live')
    expect(textOf(band)).not.toMatch(/\bLive\b/)
  })
})

describe('owr-b-5a sample band 1 — the ONE status: On hold / Active', () => {
  it('the rule: On hold only for an active customer with a hold in force; unread = its own state; the other states keep their word', () => {
    expect(customerBandStatusOf('ACTIVE', true)).toBe('ON_HOLD')
    expect(customerBandStatusOf('ACTIVE', false)).toBe('ACTIVE')
    expect(customerBandStatusOf('ACTIVE', null)).toBe('ACTIVE')
    for (const status of ['PROSPECT', 'BLOCKED', 'ARCHIVED'] as const) expect(customerBandStatusOf(status, true)).toBe(status)
  })

  it('a hold in force: "On hold" (red, a pause) in both languages, and NO New order (the design); without one: "Active" (green, a check)', () => {
    const held = bandOf(page('band-on-hold').html)
    // owr-b-5a (the base lead's Decide 2 a; prototype custBand `maySell() && !held`): no main button while on hold.
    expect(held).not.toContain('class="fw-rcf-primary"')
    expect(textOf(held)).not.toContain('New order')
    expect(VIEW).toContain("party.status === 'ACTIVE' && onHold === true ? null : party.status === 'ACTIVE' ? (")
    expect(held).toContain('class="nds-pill danger fw-band-chip is-red"') // owr-b-12 (12.2, pin moved): the design's red flag with its rule
    expect(textOf(held)).toContain('On hold')
    expect(textOf(held)).not.toContain('Active')
    expect(textOf(bandOf(page('overview', { onHold: true, locale: 'it' }).html))).toContain('In blocco')
    const active = bandOf(page('overview', { onHold: false }).html)
    expect(active).toContain('class="nds-pill success fw-band-chip is-emerald"') // owr-b-12 (12.2, pin moved): emerald, not the DS blue
    expect(textOf(active)).toContain('New order')
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale].parties!['customers.band.onHold'], locale).toBeTruthy()
  })

  it('the hold is read again on a hold or credit change of THIS customer only', () => {
    expect(bandHoldMoved({ type: 'party.hold_placed', fields: { partyId: 'p1' } }, 'p1')).toBe(true)
    expect(bandHoldMoved({ type: 'party.hold_released', fields: { partyId: 'p1' } }, 'p1')).toBe(true)
    expect(bandHoldMoved({ type: 'credit_check.done', fields: {} }, 'p1')).toBe(true)
    expect(bandHoldMoved({ type: 'party.hold_placed', fields: { partyId: 'p2' } }, 'p1')).toBe(false)
    expect(bandHoldMoved({ type: 'sales_order.updated', fields: { partyId: 'p1' } }, 'p1')).toBe(false)
    const container = readFileSync(new URL('./CustomerRecord.tsx', import.meta.url), 'utf8')
    expect(container).toContain('const onHold = useBandHold(partyId, record.party !== null && record.party !== undefined && can.view)')
    expect(readFileSync(new URL('./use-band-hold.ts', import.meta.url), 'utf8')).toContain('readHolds(api, partyId, controller.signal)')
  })

  it('the picture is the name\'s first letter (letters only, never a photo: D13)', () => {
    expect(customerLetterOf('Moda Demo')).toBe('M')
    expect(customerLetterOf('  (rossi) moto club')).toBe('R')
    expect(customerLetterOf('4Ride S.r.l.')).toBe('4')
    expect(customerLetterOf('—')).toBe('·')
  })
})

describe('owr-b-5a sample band 1 — the need chips after the status (the base lead\'s Decide 2 b; prototype rec.js needChips)', () => {
  it('the rule: each only above 0, in the design\'s order (to confirm · asks · late); unread or without its right: none', () => {
    expect(needChipsOf({ toConfirm: 2, asks: 1, late: 3 })).toEqual([
      { kind: 'toConfirm', count: 2 },
      { kind: 'asks', count: 1 },
      { kind: 'late', count: 3 },
    ])
    expect(needChipsOf({ toConfirm: 0, asks: null, late: 1 })).toEqual([{ kind: 'late', count: 1 }])
    expect(needChipsOf({ toConfirm: null, asks: null, late: null })).toEqual([])
    expect(needChipsOf(null)).toEqual([])
  })
  // owr-s4-f3 (PRODUCTS row 13; design rec.js:171 `ch(n.priceAsks, 'price asked', 'yellow', 'tag')`): + "n price asked" after the asks — only
  // a price holder's count read carries it (null / absent: no chip, never 0).
  it('owr-s4-f3 — "n price asked": after the asks, yellow with the tag; null or absent (no price grain): no chip', () => {
    expect(needChipsOf({ toConfirm: 1, asks: 1, priceAsks: 2, late: 1 }).map((chip) => chip.kind)).toEqual(['toConfirm', 'asks', 'priceAsks', 'late'])
    expect(needChipsOf({ toConfirm: 0, asks: 0, priceAsks: 1, late: 0 })).toEqual([{ kind: 'priceAsks', count: 1 }])
    expect(needChipsOf({ toConfirm: 0, asks: 0, priceAsks: null, late: 0 })).toEqual([])
    expect(needChipsOf({ toConfirm: 0, asks: 0, late: 0 })).toEqual([])
    const parts = readFileSync(new URL('./view/CustomerBandParts.tsx', import.meta.url), 'utf8')
    expect(parts).toContain("priceAsks: { tone: 'warning', icon: <TagIcon size={12} aria-hidden /> }")
    const page = readFileSync(new URL('./CustomerRecord.tsx', import.meta.url), 'utf8')
    expect(page).toContain('priceAsks: pageCounts.counts?.priceAsks ?? null')
  })

  it('drawn as tags after the ONE status pill, before Chat: Active · 2 to confirm · 1 ask · 3 late · Chat · New order (it: da confermare)', () => {
    const band = bandOf(page('band-needs').html)
    const text = textOf(band)
    const at = ['Active', '2 to confirm', '1 ask', '3 late', 'Chat', 'New order'].map((part) => text.indexOf(part))
    expect(at.every((index) => index >= 0), at.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(band.match(/class="nds-pill /g)).toHaveLength(1) // still ONE status: the chips are tags
    // owr-b-12 (12.2, pin moved): each tag in the design's tone with its rule (rec.js:171 needChips: blue · yellow · red)
    for (const [tone, flag] of [['info', 'blue'], ['warning', 'yellow'], ['danger', 'red']] as const) expect(band).toContain(`class="nds-tag ${tone} fw-band-chip is-${flag}"`)
    expect(textOf(bandOf(page('band-needs', { locale: 'it' }).html))).toContain('2 da confermare')
    for (const locale of ['en', 'it'] as const) for (const key of ['toConfirm', 'asks_one', 'asks_other', 'late']) expect(CATALOGUE[locale].parties![`customers.band.need.${key}`], `${locale} ${key}`).toBeTruthy()
    // Nothing waits: no chip, no meta (the status alone).
    expect(page('overview').band.meta).toBeUndefined()
  })

  it('the numbers come from reads the page already holds (no new read): the ONE count read and the Work band\'s own reads', () => {
    const container = readFileSync(new URL('./CustomerRecord.tsx', import.meta.url), 'utf8')
    // owr-s4-f3 (pin moved): + priceAsks, the same ONE count read's (null without the price grain).
    expect(container).toContain("const needs: CustomerNeeds = { toConfirm: pageCounts.counts?.byKind.portalOrders?.TO_ANSWER ?? null, asks: countOf(tileOf('requests', work.reads)), priceAsks: pageCounts.counts?.priceAsks ?? null, late: countOf(tileOf('late', work.reads)) }")
  })
})

describe('owr-b-5a sample band 1 — nothing lost: every act of today\'s band in the ⋯ (owr-b-21: no Print, no Keyboard line)', () => {
  // owr-s2-20 (pin moved: Block led the ⋯): the Owner's "One hold" — Put on hold… stands where Block stood; a customer has no Block.
  it('the ⋯ lines in order: Put on hold… · Archive · Start a project… · Projects (2) · Add task… · Import orders… · Open in Sales › Orders · Copy code', () => {
    const lines = linesOf(bandOf(page('overview', { slot: PRINT, hold: true }).html))
    expect(lines).not.toContain('block')
    const order = ['hold', 'archive', 'project', 'projects', 'task', 'import', 'orders', 'copy']
    const at = order.map((id) => lines.indexOf(id))
    expect(at.every((index) => index >= 0), `${lines.join(',')}`).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(lines.filter((id) => id === 'print' || id === 'keys')).toHaveLength(0) // owr-b-21 (pin moved)
  })

  // Video fix PR-1 (O2): the Orders sheet has no import window — Import orders… opens THIS customer's Work tab, whose sheet opens the
  // import on `import=1` (F-SA-271, use-orders-sheet.ts); in place (onImport, F-CP-104) wherever the page gives it, as before.
  it('Import orders… opens the import: in place, else the customer\'s Work tab with import=1 — never the Orders sheet', () => {
    expect(VIEW).toContain("{ id: 'import', label: t('customers.band.importOrders', { customer: name }), onSelect: onImport,")
    expect(VIEW).toContain("href: can.ordersManage ? `${model.prefix}/sales/customers/${id}?tab=work&import=1` : undefined")
    expect(VIEW).not.toMatch(/sales\/orders\?[^`]*import=1/)
    const sheet = readFileSync(new URL('../../orders/list/use-orders-sheet.ts', import.meta.url), 'utf8')
    expect(sheet).toContain("if (params?.get('import') === '1') importer.open()")
    expect(readFileSync(new URL('./view/WorkTab.tsx', import.meta.url), 'utf8')).toContain('const sheet = useOrdersSheet(host)')
  })

  it('owr-b-21 (pin moved): no Print anywhere — never a button in the band; the ⋯ holds the page\'s acts', () => {
    const band = bandOf(page('overview', { slot: PRINT }).html)
    expect(band).not.toContain('fw-band-print')
    expect(band.match(/aria-haspopup="menu"/g)).toHaveLength(1)
    expect(linesOf(bandOf(page('overview').html))).not.toContain('print')
  })

  it('New order stays the ONE main (held in words without orders.manage); Projects (n) is the ⋯ line the details line held', () => {
    expect(VIEW).toContain('<Button size="sm" variant="primary" onClick={onNewOrder}>')
    // owr-b-5b (row 7; pin moved): the line comes from ONE builder in parties/_shared, used by the customer and the supplier.
    expect(VIEW).toContain('...projectsLineOf(model, party, t),')
    expect(readFileSync(new URL('../../../parties/_shared/view/PartyRecordView.tsx', import.meta.url), 'utf8')).toContain("model.can.projects && model.projects ? [{ id: 'projects', label: t('record.projects', { count: model.projects.open }), href: `${model.prefix}/products/projects?party=${encodeURIComponent(party.id)}&view=all` }] : []")
    expect(linesOf(bandOf(page('projects-none').html))).not.toContain('projects')
  })
})

describe('owr-b-12 (12.2; BASE look B-7) — the band\'s chips as the design\'s flags: the design\'s tone, its 1 px rule', () => {
  const CSS = readFileSync(new URL('../../../_shared/record-frame/band-chip.css', import.meta.url), 'utf8')
  it('every chip of the band carries the flag class: Active emerald, On hold red, the need chips blue · yellow · red', () => {
    const active = bandOf(page('band-needs').html)
    expect(active.match(/fw-band-chip is-/g)).toHaveLength(4) // the ONE status + three need chips
    expect(active).toContain('fw-band-chip is-emerald')
    expect(active).not.toContain('class="nds-pill danger') // no red status while active (the red flag there is the late tag)
    expect(bandOf(page('band-on-hold').html)).toContain('class="nds-pill danger fw-band-chip is-red"')
  })
  it('the CSS: the grid\'s tones (light and dark from the tokens), an inset 1 px rule, above the DS tone rules (three classes)', () => {
    // owr-s3-14 (#2408) added the design's violet tone to the ONE band chip rule (band-chip.css).
    expect(CSS).toContain('.nds-pill.fw-band-chip:is(.is-emerald, .is-red, .is-blue, .is-yellow, .is-slate, .is-violet),')
    expect(CSS).toContain('box-shadow: inset 0 0 0 1px var(--fw-band-chip-rule);')
    for (const tone of ['emerald', 'red', 'blue', 'yellow', 'slate', 'violet']) {
      const rule = CSS.match(new RegExp(`\\.fw-band-chip\\.is-${tone} \\{([^}]*)\\}`))?.[1] ?? ''
      for (const part of ['fg', 'bg', 'rule']) expect(rule, `${tone} ${part}`).toContain(`--fw-band-chip-${part}: var(--nds-grid-tone-${tone}-${part});`)
    }
    expect(CSS).not.toMatch(/#[0-9a-f]{3,6}\b/i) // tokens only
  })
  // owr-s4-f3 (pin moved): "N price asked" is built (above); "N problem(s)" still has no read on main.
  it('NOT built (no read on main): the design\'s "N problem(s)" chip', () => {
    const parts = readFileSync(new URL('./view/CustomerBandParts.tsx', import.meta.url), 'utf8')
    expect(parts).not.toContain('problems')
  })
})

// ---- owr-s2-20 (the Owner, 2026-11-30 "One hold": the customer's menu item opens the SAME Hold as the Terms tab; the separate Block
// goes; prototype rec.js:476 `ohold`, no window while held) — the band's ONE hold line ---------------------------------------------------
describe('owr-s2-20 — one hold: the band\'s "Put on hold…" opens the Terms tab\'s window; no Block for a customer', () => {
  it('"Put on hold…" first in the ⋯ for who may put on hold; never a Block line, with the right or without', () => {
    const lines = linesOf(bandOf(page('overview', { hold: true }).html))
    expect(lines[0]).toBe('hold')
    expect(lines).not.toContain('block')
    expect(textOf(bandOf(page('overview', { hold: true }).html))).toContain('Put on hold…')
    expect(textOf(bandOf(page('overview', { hold: true, locale: 'it' }).html))).toContain('Metti in blocco…')
    const without = linesOf(bandOf(page('overview').html))
    expect(without).not.toContain('hold') // no onPutOnHold: the reader may not (hidden, never held for a right)
    expect(without).not.toContain('block')
  })

  it('hidden while a hold is in force (the design draws no window then: rec.js:476 `custHeld(id)`); the band says On hold', () => {
    const { html } = page('band-on-hold', { hold: true })
    expect(linesOf(bandOf(html))).not.toContain('hold')
    expect(textOf(bandOf(html))).toContain('On hold')
    expect(linesOf(bandOf(page('overview', { hold: true, onHold: null }).html))).toContain('hold') // not read yet: the line stays (the server refuses a twin in words)
  })

  it('a customer ALREADY blocked keeps Unblock and its held Archive — a way out, never a way in; an archived one\'s hold line is held in words', () => {
    const blocked = linesOf(bandOf(page('blocked', { hold: true }).html))
    expect(blocked).toContain('unblock')
    expect(blocked).toContain('archive-held')
    expect(blocked).not.toContain('block')
    const archived = bandOf(page('archived', { hold: true }).html)
    expect(archived).toContain('data-line="hold" data-held="true"')
  })

  it('the view passes no Block to the shared band and its ONE hold line; the container hands onPutOnHold only while mayPlace', () => {
    // owr-s2-34 (pin moved): + the Work tab's "Search, sort and views" line (workTools) in the same ONE More actions menu.
    // owr-s2-39b step 5 (pin moved): + the Terms tab's lines (Hold, Commercial terms) last in the same ONE More actions menu.
    expect(VIEW).toContain("const { band: shared } = usePartyBand(model, party, actions, { primary, viesInMore: true, block: false, ...(holdLine ? { hold: holdLine } : {}), more: customerMore(model, party, t, onAddTask, onImport /* F-CP-104 */, workTools /* owr-s2-34 */, termsMore ? termsMoreLines(termsMore.model, termsMore.actions, termsSay) : [] /* owr-s2-39b */) })")
    expect(VIEW).toContain("const holdLine: MenuItemDef | null = onPutOnHold && onHold !== true ? { id: 'hold', label: t('customers.band.putOnHold'), onSelect: onPutOnHold, disabled: archived, description: archived ? t('held.archived') : undefined } : null")
    const shared = readFileSync(new URL('../../../parties/_shared/view/PartyRecordView.tsx', import.meta.url), 'utf8')
    expect(shared).toContain("...(options.hold ? [options.hold] : []), // owr-s2-20: the customer's ONE hold")
    expect(shared).toContain("...(party.status === 'ACTIVE' && options.block !== false ? [{ id: 'block'")
    const container = readFileSync(new URL('./CustomerRecord.tsx', import.meta.url), 'utf8')
    expect(container).toContain('{...(hold.mayPlace ? { onPutOnHold: hold.place } : {}) /* owr-s2-20 */}')
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale].parties!['customers.band.putOnHold'], locale).toBeTruthy()
    expect(CATALOGUE.en.parties!['customers.band.putOnHold']).toBe('Put on hold…')
  })
})
// ---- end owr-s2-20
