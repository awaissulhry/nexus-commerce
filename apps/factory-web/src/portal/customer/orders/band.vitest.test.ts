import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { partnerTemplateOf } from '@nexus/factory-domain/auth/roles/templates'
import { MONEY_NAME } from '@nexus/factory-domain/money/marked'
import { CUSTOMER_ORDER_STATUSES } from '@nexus/factory-domain/sales/portal-orders/status'
import { customerStatusTone } from '../../../lib/order-cells/model'
import { CATALOGUE } from '../../../lib/i18n/messages'
import type { Locale } from '../../../lib/i18n/locales'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import type { PortalBand } from '../../shell/frame'
import type { ProductionHealth, Urgency } from '../production/api'
import { rowHref as productionRowHref } from '../production/model'
import type { OrderRecord } from './api'
import { bandChipsOf, bandHealthOf, bandProductionOf, bandStageOf, orderBandOf, orderTabsOf, type BandProduction, type OrderBandFacts } from './band'
import { orderRecord, orderWords, PREFIX, shellOf, withoutPrices } from './design-data'
import { RECORD_TABS, tabOf } from './model'
import { designScreen as recordScreen } from './record/fixtures'
import { keyJoinOf } from '../../shell/view/FrameDialogs' // pp-fx5 (walk W-18)
import { designScreen as supplierRecord } from '../../supplier/orders/record/fixtures' // pp-fx6 (re-walk W-15)
import { CustomerCase, type CustomerCaseModel } from './view/CustomerCase'

/**
 * pp-w1 (lane pp-, the customer's order page on shared parts, round 1; 10-design § 2): the order's band — ONE "Ask for a change…"
 * (the Ask dialog; O1-B1), a ⋯ of real acts only (no second ask, no promise history), the office band's chips (health Late / At risk
 * only, the customer's own urgency, "Made from your request #7 ›"), the keys window with ⌘J and ⌘↵ (O1-B9) — and wall PW-O02 part 1:
 * the band of a Viewer and a Designer holds no chip without portal.production.view, and never a price. w1.3: the tab strip under
 * the band (Overview · Lines · Shipments · Files, the old addresses kept) and the phone title rule (G10). Made-up data only.
 */

const say = (en: string, it = en) => ({ en, it })
const FACTS: OrderBandFacts = { ask: { held: null } }
const health = (code: ProductionHealth['code'], reason: ProductionHealth['reason'] = null): ProductionHealth => ({ code, words: say(code), reason })
const urgency = (code: Urgency['code']): Urgency => ({ code, words: say(code === 'URGENT' ? 'Urgent' : 'Regular'), urgentRank: code === 'URGENT' ? 1 : null, asked: false, askedWords: null, byUs: false, byUsWords: null, locked: false, lockWords: null })
/** A production read that would draw both chips: Late, and urgent by the customer's own mark. */
const LATE_URGENT: Pick<BandProduction, 'health' | 'urgency'> = { health: health('LATE'), urgency: urgency('URGENT') }

const bandOf = (facts: Partial<OrderBandFacts> = {}, status: OrderRecord['order']['status'] = 'IN_PRODUCTION', locale: Locale = 'en') =>
  orderBandOf({ words: orderWords(locale), record: orderRecord({ status }), prefix: PREFIX, facts: { ...FACTS, ...facts }, onAsk: () => undefined })
const drawBand = (band: PortalBand, locale: Locale) => render(createElement(CustomerCase, { model: (at: Locale): CustomerCaseModel => ({ shell: shellOf(at, band), body: { kind: 'noAccess', admins: [] } }) }), locale)
const plain = (band: PortalBand) => JSON.stringify(band, (_key, value) => (typeof value === 'function' ? undefined : value))

describe('the ONE button an order needs now, by its state', () => {
  const acts = { onAsk: () => undefined, onWrong: () => undefined, onAgain: () => undefined }
  const of = (status: OrderRecord['order']['status'], may: Partial<typeof acts> = acts, locale: Locale = 'en') =>
    orderBandOf({ words: orderWords(locale), record: orderRecord({ status }), prefix: PREFIX, facts: FACTS, ...may }).actions!.map((action) => [action.label, action.variant ?? 'secondary', action.phone])

  it('in work "Ask…"; on its way "Something is wrong"; delivered "Order again", and what is wrong beside it (on a phone in ⋯)', () => {
    for (const status of ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'] as const) expect(of(status), status).toEqual([['Ask…', 'primary', 'band']])
    expect(of('SHIPPED')).toEqual([['Something is wrong', 'secondary', 'band']])
    expect(of('DELIVERED')).toEqual([['Something is wrong', 'secondary', 'none'], ['Order again', 'primary', 'band']])
    expect(of('CONFIRMED', acts, 'it')[0]![0]).toBe('Chiedete…')
  })
  it('only what this person may do: without the right to order again, what is wrong keeps its place on the phone', () => {
    expect(of('DELIVERED', { onWrong: acts.onWrong })).toEqual([['Something is wrong', 'secondary', 'band']])
    expect(of('DELIVERED', {})).toEqual([])
  })
  it('a person who may ask nothing has no "Ask…": the chat stands beside it', () => {
    expect(of('CONFIRMED', { onWrong: acts.onWrong })).toEqual([])
  })
  it('nothing to ask before the factory’s yes, nothing on a cancelled order', () => {
    expect(of('REQUESTED')).toEqual([])
    expect(of('CANCELLED')).toEqual([])
  })
  it('held with its words in a preview or without a connection', () => {
    expect(bandOf({ ask: { held: 'A preview reads only.' } }).actions?.[0]?.heldReason).toBe('A preview reads only.')
  })
  it('⋯ is the page’s own list, and on a phone the band is one button, the chat and ⋯', () => {
    const band = orderBandOf({ words: orderWords('en'), record: orderRecord({ status: 'IN_PRODUCTION' }), prefix: PREFIX, facts: FACTS, more: [{ id: 'WAIT', label: 'Wait with this order…' }] })
    expect(band.more?.map((item) => item.id)).toEqual(['WAIT'])
    expect(band.onePhone).toBe(true)
  })
  // owb-f1d (on purpose: the order page docks no conversation since owb-po6.4): ⌘J showed or hid the dock — gone with it; ⌘↵ stays (the panel).
  it('the keys window gains ⌘↵ (send), in both languages — no ⌘J (no docked conversation on the order page)', () => {
    for (const locale of ['en', 'it'] as const) {
      const keys = bandOf({}, 'IN_PRODUCTION', locale).keys ?? []
      expect(keys.map((key) => key.keys.join('+'))).toEqual(['j+k', '←+→', '⌘+↵', 'Esc'])
      for (const key of keys) expect(key.words, key.keys.join('+')).not.toMatch(/^keys\./)
    }
    expect(CATALOGUE.it['portal-orders']!['keys.thread']).toBeUndefined()
  })
})

describe('w1.2 — the band’s chips: health (Late / At risk, never On track), urgency, "Made from your request #7 ›"', () => {
  it('health only when it matters, with a person’s curated reason, never their note', () => {
    expect(bandHealthOf(health('LATE'))).toEqual({ computed: 'LATE', raised: null })
    expect(bandHealthOf(health('AT_RISK', { code: 'CAPACITY', words: say('Production capacity') }))).toEqual({ computed: 'AT_RISK', raised: { reason: 'CAPACITY' } })
    expect(bandHealthOf(health('ON_TRACK'))).toBeNull()
    expect(bandHealthOf(health('NO_DATE'))).toBeNull()
    expect(bandHealthOf(null)).toBeNull()
  })

  // owb-po-lm3 (LOOK MATCH, design `orderBand('portal')`: the status chip + Late, on purpose): no At risk, no Urgent, no Made from —
  // the prototype draws none of them (lead decision: the prototype decides).
  it('ONE extra chip: Late — never At risk, Urgent or Made from', () => {
    expect(bandChipsOf({ production: LATE_URGENT })).toEqual({ health: { computed: 'LATE', raised: null } })
    expect(bandChipsOf({ production: { health: health('AT_RISK', { code: 'CAPACITY', words: say('Production capacity') }), urgency: urgency('URGENT') } })).toBeNull()
    expect(bandChipsOf({ production: { health: health('ON_TRACK'), urgency: urgency('REGULAR') } })).toBeNull()
  })

  // pp-fx4 (walk W-20): the gallery's Delivered order showed "Late · Material delivery late" and "Urgent" in its band.
  it('W-20: a delivered or cancelled order shows no Late chip', () => {
    for (const status of ['DELIVERED', 'CANCELLED'] as const) expect(bandChipsOf({ production: LATE_URGENT }, status), status).toBeNull()
    // Who does not read the production (Finance, a designer) reads it by the promise, as on the list and on Home.
    const late = { health: { computed: 'LATE', raised: null } }
    expect(bandChipsOf({ production: null, today: '2026-12-29' }, 'IN_PRODUCTION', '2026-12-27')).toEqual(late)
    expect(bandChipsOf({ production: { health: health('ON_TRACK'), urgency: urgency('REGULAR') }, today: '2026-12-29' }, 'READY', '2026-12-28')).toEqual(late)
    for (const [status, promise] of [['IN_PRODUCTION', '2026-12-29'], ['IN_PRODUCTION', null], ['SHIPPED', '2026-12-27'], ['DELIVERED', '2026-12-27'], ['REQUESTED', '2026-12-27']] as const) expect(bandChipsOf({ production: null, today: '2026-12-29' }, status, promise), `${status} ${promise}`).toBeNull()
    for (const status of ['IN_PRODUCTION', 'SHIPPED', 'PARTLY_SHIPPED'] as const) expect(bandChipsOf({ production: LATE_URGENT }, status), status).toMatchObject({ health: { computed: 'LATE' } })
    expect(readFileSync(new URL('./band.ts', import.meta.url), 'utf8')).toContain('const chips = bandChipsOf(facts, order.status, order.promiseDate)')
  })

  // owb-po-lm3 (LOOK MATCH, on purpose): the design's band draws the status chip and Late only — no Urgent, no Made from.
  it('the shell draws Late after the status pill (the shared HealthPill’s customer face); a page without chips draws as before', () => {
    const html = drawBand(bandOf({ production: LATE_URGENT }), 'en')
    const text = textOf(html)
    expect(text).toContain('Late')
    for (const words of ['Urgent', 'Made from your']) expect(text, words).not.toContain(words)
    expect(text.indexOf('Late')).toBeGreaterThan(text.indexOf(orderRecord().order.words.en))
    const it = textOf(drawBand(bandOf({ production: LATE_URGENT }, 'IN_PRODUCTION', 'it'), 'it'))
    expect(it).toContain('In ritardo')
    expect(it).not.toContain('Urgente')
    const none = drawBand(bandOf(), 'en')
    expect(textOf(none)).not.toContain('Late')
    expect(plain(bandOf())).not.toContain('"chips"')
  })
})

describe('PW-O02 (part 1) — the band of a Viewer and a Designer: no chip without portal.production.view, no price', () => {
  /** A role's case as the page builds it: its production right decides the read the band gets; without the price grain the order reads no price. */
  const caseOf = (key: string, over: { production?: boolean } = {}) => {
    const template = partnerTemplateOf(key)!
    const seesProduction = over.production ?? template.permissions.includes('portal.production.view')
    const seesPrices = template.grains.includes('price')
    const record = seesPrices ? orderRecord({ status: 'IN_PRODUCTION' }) : withoutPrices(orderRecord({ status: 'IN_PRODUCTION' }))
    return (locale: Locale) => orderBandOf({ words: orderWords(locale), record, prefix: PREFIX, facts: { ...FACTS, production: bandProductionOf(LATE_URGENT, seesProduction) } })
  }

  it('the templates as the plan reads them: Viewer sees production, Designer does not; neither sees a price', () => {
    expect(partnerTemplateOf('customer-viewer')!.permissions).toContain('portal.production.view')
    expect(partnerTemplateOf('customer-designer')!.permissions).not.toContain('portal.production.view')
    for (const key of ['customer-viewer', 'customer-designer']) expect(partnerTemplateOf(key)!.grains, key).not.toContain('price')
  })

  it('the production read reaches the band only with the right, and only its health and urgency', () => {
    expect(bandProductionOf(LATE_URGENT, false)).toBeNull()
    expect(bandProductionOf(null, true)).toBeNull()
    // The board's word for its stage stands in the band as on the list: only of an order in the work, and where no department says it.
    const sewing = { ...LATE_URGENT, stage: { code: 'SEWING' as const, words: say('Sewing'), since: null, next: null } }
    expect(bandProductionOf({ ...sewing, level: 'STATUS' }, true)).toEqual({ ...LATE_URGENT, stage: say('Sewing') })
    expect(Object.keys(bandProductionOf({ ...sewing, level: 'PROGRESS' }, true) ?? {}).sort()).toEqual(['health', 'urgency'])
    expect(bandProductionOf({ ...sewing, level: 'STATUS' }, false)).toBeNull()
    const production = bandProductionOf({ ...sewing, level: 'STATUS' }, true)
    expect((['REQUESTED', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'CANCELLED'] as const).map((status) => bandStageOf(production, status, 'en'))).toEqual([null, 'Sewing', 'Sewing', null, null, null])
  })

  it('Designer (and a Viewer whose admin took production away): no chip at all, in both languages; Viewer: its chips, never a price', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const [name, band] of [
        ['designer', caseOf('customer-designer')(locale)],
        ['viewer without production', caseOf('customer-viewer', { production: false })(locale)],
      ] as const) {
        expect(band.chips?.health ?? null, `${name} ${locale}`).toBeNull()
        // owb-po-lm5: the band has no Urgent chip at all any more (owb-po-lm3: Late only) — the words below still say none shows.
        const text = textOf(drawBand(band, locale))
        for (const chip of locale === 'en' ? ['Late', 'Urgent'] : ['In ritardo', 'Urgente']) expect(text, `${name} ${locale}: ${chip}`).not.toContain(chip)
      }
      const viewer = caseOf('customer-viewer')(locale)
      expect(viewer.chips?.health?.computed).toBe('LATE')
    }
  })

  it('no role’s band holds a price: no money key, no amount, no "Pay" without the price grain', () => {
    for (const key of ['customer-viewer', 'customer-designer', 'customer-buyer', 'customer-finance']) {
      for (const locale of ['en', 'it'] as const) {
        const band = caseOf(key)(locale)
        const keys: string[] = []
        JSON.parse(plain(band), (name, value) => {
          if (name) keys.push(name)
          return value
        })
        expect(keys.filter((name) => MONEY_NAME.test(name)), `${key} ${locale}`).toEqual([])
        expect(textOf(drawBand(band, locale)), `${key} ${locale}`).not.toMatch(/€|\bEUR\b/)
        expect(plain(band), `${key} ${locale}`).not.toMatch(/\d+[.,]\d{2}\b/)
        if (!partnerTemplateOf(key)!.grains.includes('price')) expect(band.more?.some((item) => item.id === 'pay'), `${key} ${locale}`).toBe(false)
      }
    }
  })
})

describe('w1.3 — the tab strip: Overview · Lines · Shipments · Files, in the body under the band (D2 a, D6 a)', () => {
  const tabsOf = (over: Partial<Parameters<typeof orderTabsOf>[0]> = {}, locale: Locale = 'en') => orderTabsOf({ words: orderWords(locale), record: orderRecord(), prefix: PREFIX, toConfirm: false, files: 3, ...over })

  it('the office’s words in both languages, a link each, the old addresses landing on their new tabs', () => {
    expect(tabsOf().map((tab) => [tab.id, tab.label])).toEqual([['overview', 'Overview'], ['lines', 'Lines'], ['shipments', 'Shipments'], ['files', 'Files']])
    expect(tabsOf({}, 'it').map((tab) => tab.label)).toEqual(['Panoramica', 'Righe', 'Spedizioni', 'File'])
    // owb-po5.2: Money only for a person who sees prices (`money`).
    expect(tabsOf({ money: true }).map((tab) => tab.id)).toEqual([...RECORD_TABS])
    expect(tabsOf()[3]!.href).toBe(`${PREFIX}/orders/${orderRecord().order.id}?tab=files`)
    expect([tabOf('status'), tabOf('documents'), tabOf('messages'), tabOf(null)]).toEqual(['overview', 'files', 'overview', 'overview'])
    for (const locale of ['en', 'it'] as const) for (const old of ['tabs.status', 'tabs.documents']) expect(CATALOGUE[locale]['portal-orders']![old], `${locale} ${old}`).toBeUndefined()
  })

  // owb-po-lm3 (LOOK MATCH, design `recTabs()`, on purpose): a zero is no count; a revised version puts a small yellow dot after Overview
  // (its words on the pointer and for a screen reader), never a "to confirm" pill.
  it('counts on Lines, Shipments and Files — never 0, no pill while unknown; a dot on Overview while a revised version waits', () => {
    const record = orderRecord()
    const tabs = tabsOf({ files: 0, toConfirm: true })
    expect(tabs.map((tab) => tab.count ?? null)).toEqual([null, record.lines.length, record.shipments.shown || null, null])
    expect(tabs[0]!.badge).toBeUndefined()
    expect(render(tabs[0]!.label as never)).toContain('aria-label="The factory changed your order: please accept it"')
    expect(tabsOf({ files: 4 })[3]!.count).toBe(4)
    expect(tabsOf()[0]!.label).toBe('Overview')
  })

  it('the page draws them in its body (after the band, inside main), the band draws none; each tab draws its part', () => {
    const entry = recordScreen.cases.find((item) => item.id === 'overview')!
    for (const locale of ['en', 'it'] as const) {
      const html = render(createElement(recordScreen.view, { model: entry.model }), locale)
      expect(html, locale).not.toContain('fw-ptabs')
      expect(html, locale).toMatch(new RegExp(`<nav[^>]*aria-label="${locale === 'en' ? 'Order' : 'Ordine'}"`))
      expect(html.search(/<nav[^>]*aria-label="(Order|Ordine)"/), locale).toBeGreaterThan(html.indexOf('id="main-content"'))
      for (const tab of RECORD_TABS) expect(html, `${locale} ${tab}`).toContain(`?tab=${tab}"`)
      expect(html, locale).toContain('aria-current="page"')
    }
    // Each tab its own part: Overview its lead card; Files the order's documents (the design case holds the library; "Files of this
    // order" — the shared files body — draws only with a files read, which this case does not make).
    expect(textOf(render(createElement(recordScreen.view, { model: entry.model }), 'en'))).toContain(CATALOGUE.en['portal-orders']!['tracker.title']!)
    const files = textOf(render(createElement(recordScreen.view, { model: recordScreen.cases.find((item) => item.id === 'files')!.model }), 'en'))
    expect(files).toContain('DDT-2026-0144')
    expect(files).not.toContain(CATALOGUE.en['portal-orders']!['tracker.title']!)
  })

  it('My production opens an order on Overview (its row, its "Ask us" for an urgent order)', () => {
    expect(productionRowHref('/p/X', { id: 'o1' })).toBe('/p/X/orders/o1?tab=overview')
  })

  // pp-fx5 (walk W-13): at 375 "Files 1" sat under the › arrow, "‹ ew" at the left — the strip's own width moved after the DS revealed the
  // tab. The portal brings the tab you are on to the strip's middle whenever the strip or a tab changes size (sideways only, never the page).
  it('W-13: the tab you are on is brought whole into view, sideways only, whenever the strip or a tab changes size', () => {
    const html = render(createElement(recordScreen.view, { model: recordScreen.cases.find((item) => item.id === 'files')!.model }), 'en')
    expect(html.search(/<div class="fw-pord-tabs">[\s\S]*?<nav[^>]*aria-label="Order"/)).toBeGreaterThanOrEqual(0)
    // pp-fx7 (re-walk R2-01): ONE part (shell/view/active-tab.ts) for the order's body tabs and a band's tab row ("Ship notices 2" sat
    // under the band strip's › arrow at 375).
    const part = readFileSync(new URL('../../shell/view/active-tab.ts', import.meta.url), 'utf8')
    expect(part).toContain("const tab = strip.querySelector<HTMLElement>('[aria-current=\"page\"]')")
    expect(part).toContain('strip.scrollLeft += own.left + own.width / 2 - (box.left + box.width / 2)')
    expect(part).toContain('observer.observe(strip)')
    expect(part).not.toMatch(/scrollIntoView\(/)
    const view = readFileSync(new URL('./view/OrderRecordView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('useActiveTabInView(root, `${active}:${tabs.length}`)')
    const shell = readFileSync(new URL('../../shell/view/PortalShellView.tsx', import.meta.url), 'utf8')
    expect(shell).toContain('useActiveTabInView(bandRef, band.tabs ? `${band.tabs.active}:${band.tabs.items.length}` : null)')
    expect(shell).toContain("<div ref={bandRef} className={['fw-pband',")
  })

  // owb-po-lm6b (look S1 row 4; design `orderBand('portal')` at 390): G10's chevron-only back link and icon-only Messages gave way to the
  // design's phone band — "‹ Orders" with its word, the title on its own line, the buttons with their words, the order's primary in the band.
  it('phone band: ‹ Orders keeps its word, the title has a line of its own, buttons keep their words', () => {
    const css = readFileSync(new URL('../../shell/portal-shell.css', import.meta.url), 'utf8')
    const phone = css.slice(css.indexOf('@media (max-width: 719px)'))
    expect(phone).not.toContain('.fw-pband .nds-detailhdr.dense .back {')
    // The text colour is never made invisible (a border or background may be transparent: owr-s1-17's phone person button).
    expect(phone).not.toMatch(/(^|[^-])color:\s*transparent/m)
    expect(phone).not.toMatch(/\.fw-pband-buttons \{\s*display: none;/)
    expect(phone).not.toMatch(/\.fw-pband-thread-words \{\s*display: none;/)
    expect(phone).toContain('.fw-pbody > .h10-rail {\n    display: none;')
    expect(css).not.toContain('.fw-ppages')
    expect(phone).toContain('.fw-pband .nds-detailhdr.dense .nds-detailhdr-row {\n    flex-wrap: wrap;')
    expect(phone).toContain('.fw-pband .nds-detailhdr.dense .nds-detailhdr-title h1 {\n    flex-basis: 100%;\n  }')
    expect(phone).not.toMatch(/\.nds-detailhdr-title h1 \{\s*flex-basis: calc\(/)
    expect(phone).toContain('.fw-pband-actions .nds-btn {\n    min-height: 44px;')
    // A primary in the action bar (`phone` absent or `bar`): only then the band's buttons step aside.
    expect(phone).toMatch(/\.fw-pband-buttons\.is-barred,[^{}]*\{\s*display: none;/)
    // pp-fx7 (re-walk R2-02): no cut word — on a phone the title wraps (a claim's "Quality claim SEED-CMP…" was cut by the ellipsis).
    expect(phone).toContain('.fw-pband .nds-detailhdr.dense .nds-detailhdr-title h1 {\n    overflow: visible;\n    text-overflow: clip;\n    white-space: normal;\n    overflow-wrap: break-word;\n  }')
    // pp-fx5 (walk W-07): the reference never breaks inside its number — whole, and row 2 wraps between its items (the meta takes its
    // content's width, Pages goes under it when both do not fit; before, a zero basis squeezed the ref beside Pages).
    expect(phone).toContain('.fw-pband .nds-detailhdr.dense .nds-detailhdr-meta {\n    order: 1;\n    flex: 1 1 auto;\n    min-width: 0;\n  }')
    expect(phone).toContain('.fw-pband .nds-ref-value {\n    overflow-wrap: normal;\n    white-space: nowrap;\n  }')
    expect(phone).not.toMatch(/\.nds-detailhdr-meta \{\s*order: 1;\s*flex: 1 1 0;/)
  })

  // pp-fx5 (walk W-18): the keys window said "⌘ then J", "⌘ then ↵", "← then →", "j then k" — "then" reads as a sequence.
  it('W-18: ⌘J and ⌘↵ are ONE press (two keycaps side by side), ←/→ and j/k either one ("or"), only g h one after the other', () => {
    const band = orderBandOf({ words: orderWords('en'), record: orderRecord({ status: 'IN_PRODUCTION' }), prefix: PREFIX, facts: { ask: { held: null } } })
    expect(band.keys?.map((entry) => [entry.keys.join(' '), keyJoinOf(entry.keys)])).toEqual([
      ['j k', 'or'],
      ['← →', 'or'],
      ['⌘ ↵', 'press'], // owb-f1d: no ⌘J (no docked conversation)
      ['Esc', 'then'],
    ])
    expect(keyJoinOf(['g', 'h'])).toBe('then')
    expect(keyJoinOf(['Ctrl', 'Enter'])).toBe('press')
    expect([CATALOGUE.en.portal!['keys.or'], CATALOGUE.it.portal!['keys.or']]).toEqual(['or', 'o'])
    const view = readFileSync(new URL('../../shell/view/FrameDialogs.tsx', import.meta.url), 'utf8')
    expect(view).toContain("{index > 0 && keyJoinOf(entry.keys) !== 'press' ? <span className=\"fw-pkeys-then\"> {t(keyJoinOf(entry.keys) === 'or' ? 'keys.or' : 'keys.then')} </span> : null}")
  })

  // pp-fx5 (walk W-19; the voi rule wins over the picture's one tu word): the band's buttons said "Chiedi una modifica…", "Chiedi di
  // annullare…", "Fai una domanda", "Segnala un problema" beside voi words. Every portal page that says them now says them with voi.
  it('W-19: the customer reads voi — the Ask, cancel, question and problem words on every portal page that uses them', () => {
    const voi: Record<string, Record<string, string>> = {
      // owr-s2-6 (P2): "Report a problem" moved from the band's ⋯ into the Ask's first step (its key moved with it).
      'portal-orders': { 'band.ask': 'Chiedete…', 'lines.askChange': 'Chiedete una modifica su questa riga', 'production.ask': 'Fate una domanda' },
      portal: { 'band.ask': 'Fate una domanda' },
      // The first Home of a new customer says what to do first; its lines took the place of the one "Ask a question".
      'portal-customer-home': { 'start.title': 'Cominciate da qui', 'start.order': 'Mandate il vostro primo ordine', 'start.chat': 'Salutate la fabbrica', 'start.people': 'Aggiungete un collega' },
      'portal-documents': { 'pay.ask': 'Fate una domanda' },
      'portal-ordering': { 'request.ask': 'Fate una domanda' },
      'portal-production': { 'row.report': 'Segnalate un problema', 'problem.title': 'C’è un problema', 'bulk.report': 'Segnalate un problema' },
      'portal-jobs': { 'problem.title': 'Segnalate un problema' },
    }
    for (const [ns, words] of Object.entries(voi)) for (const [key, value] of Object.entries(words)) expect(CATALOGUE.it[ns]![key], `${ns} ${key}`).toBe(value)
    // Pin moved (owr-s4-34 #2575, full list row 12): 'held.mayNotAsk' (it quoted “Fate una domanda”) went with "Ask about this style" — no
    // page says it. Its place, the product page's "Ask the factory for a change", says its words with voi too.
    expect(CATALOGUE.it['portal-ordering']!['held.mayNotAsk']).toBeUndefined()
    expect(CATALOGUE.it['portal-product']!['overview.change.title']).toBe('Chiedete una modifica alla fabbrica')
    expect(CATALOGUE.it['portal-product']!['overview.change.send']).toBe('Chiedete la modifica')
    expect(CATALOGUE.it['portal-product']!['overview.change.first']).toBe('Scrivete prima cosa deve cambiare.')
    expect(CATALOGUE.it['portal-product']!['overview.change.failed']).toBe('La richiesta non è stata inviata. Riprovate.')
  })

  // pp-fx5 (walk W-14): at 1440 with the conversation hidden, "Messages (2 new)" pushed "Made from your request #1 ›" under the reference
  // although 196 px stood free — the DS caps a dense band's pills at half the title's room. From 1280 px they take the room they need.
  it('W-14: from 1280 px the band’s pills take the room they need (no half-room cap), down to their widest one — the band keeps one row', () => {
    const css = readFileSync(new URL('../../shell/portal-shell.css', import.meta.url), 'utf8')
    expect(css).toMatch(/@media \(min-width: 1280px\) \{\s*\.fw-pband \.nds-detailhdr\.dense \.nds-detailhdr-meta \{\s*flex: 0 1 auto;\s*min-width: min-content;\s*max-width: none;\s*\}/)
    // pp-fx6 (re-walk N-01): never the title's room — at 1440 with the conversation hidden the title was cut ("Your orde…"). In the same
    // block the title keeps its whole width; the pills wrap inside their own place when both cannot fit.
    const wide = css.slice(css.indexOf('@media (min-width: 1280px) {\n  .fw-pband .nds-detailhdr.dense .nds-detailhdr-meta {'))
    expect(wide.slice(0, wide.indexOf('\n}\n'))).toMatch(/\.fw-pband \.nds-detailhdr\.dense \.nds-detailhdr-title h1 \{\s*flex-shrink: 0;\s*\}/)
  })

  // pp-fx6 (re-walk N-02): at 375, scrolled, the band folded but kept 156 px with an EMPTY row (the DS fold faded the pills in place).
  // N17 (the Owner, 2026-12-17: "not aligned, especially when you scroll"): the band no longer folds at any width — nothing fades, nothing
  // shrinks, the band keeps its height before and after scroll (lib/band/band-row.css draws its one row).
  it('N-02 + N17: the band never folds — no fold class, no fold rule, its pills stay; the shared band row is loaded', () => {
    const css = readFileSync(new URL('../../shell/portal-shell.css', import.meta.url), 'utf8')
    const view = readFileSync(new URL('../../shell/view/PortalShellView.tsx', import.meta.url), 'utf8')
    expect(css.match(/is-folded|nds-detailhdr-fold/g)).toBeNull()
    expect(view).not.toContain('DETAIL_HEADER_FOLD')
    expect(view).not.toContain('onScroll')
    expect(view).toContain("import '../../../lib/band/band-row.css'")
  })

  // pp-fx5 (walk W-15; old shell code, 0 sideways at 375 is an Owner rule): a supplier order scrolled 280 px sideways at 375 — the foot, a
  // wrapping COLUMN, put "Free for suppliers…" in a second column off the screen; the band's tab row sat 6 px past the edge.
  it('W-15: at 375 the foot is one column (no wrap into a second column) and a band’s tab row scrolls inside itself', () => {
    const css = readFileSync(new URL('../../shell/portal-shell.css', import.meta.url), 'utf8')
    const phone = css.slice(css.indexOf('@media (max-width: 719px)'))
    expect(phone).toMatch(/\.fw-pfoot \{[^}]*flex-direction: column;[^}]*flex-wrap: nowrap;/)
    expect(phone).toContain('.fw-pfoot-free {\n    flex: 0 0 auto;\n  }')
    // pp-fx6 (re-walk W-15): the band's tab row is the DS scrolling strip with its arrows ("Ship notices 2" sat at the edge, no ›) — the
    // shell hands the band's Tabs `overflow="scroll"` (packages/ui frozen); the strip keeps the band's 16 px gutter.
    const view = readFileSync(new URL('../../shell/view/PortalShellView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<Tabs className="fw-ptabs" ariaLabel={band.tabs.label} tabs={band.tabs.items} active={band.tabs.active} overflow="scroll" />')
    expect(css).toContain('.fw-pband .fw-ptabs.nds-tabs.scrollable {\n  padding-inline: var(--nds-space-16);\n}')
    expect(phone).not.toMatch(/\.fw-ptabs \{\s*min-width: 0;/)
    const html = render(createElement(supplierRecord.view, { model: supplierRecord.cases.find((item) => item.id === 'phone')!.model }), 'en')
    expect(html).toMatch(/<div class="nds-tabs-scroller"[^>]*>\s*<(nav|div)[^>]*class="nds-tabs[^"]*scrollable[^"]*fw-ptabs/)
  })
})

describe('L4 — the band’s status is the shared status chip (lib/order-cells StateChip: the orders list’s chip, the office’s tone)', () => {
  it('the band names the order’s status; the shell draws the shared chip with its group’s mark; another page keeps its pill', () => {
    // owb-po5.1: the band names the order's life (`{ life, note }`, the nine words) for the shared StateChip.
    expect(bandOf({}, 'IN_PRODUCTION').status).toMatchObject({ life: 'IN_PRODUCTION', note: null, tone: customerStatusTone('IN_PRODUCTION') })
    for (const status of CUSTOMER_ORDER_STATUSES) expect(bandOf({}, status).status?.tone, status).toBe(customerStatusTone(status))
    const html = drawBand(bandOf(), 'en')
    expect(html).toContain('fw-sheet-st')
    const other = drawBand({ ...bandOf(), status: { label: 'Open', tone: 'info' } }, 'en')
    expect(other).not.toContain('fw-sheet-st')
    expect(textOf(other)).toContain('Open')
  })
})
