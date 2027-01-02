import { catalogueRead } from '../neworder/design-data'
import { existsSync, readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { orderingWords, PREFIX, STYLES } from '../neworder/design-data'
import { stylesText } from '../neworder/request-model'
import { catalogueBandOf } from './band'
import { designScreen } from './fixtures'
import { cardFaceOf, cardStyleIds, edgeOf, NEW_DESIGN_KINDS, NS, orderHeld, picturesOf, kindsOf, productsFound, sizesWords } from './model'
import { NewDesignBody, newDesignHeld, type NewDesignModel } from './view/NewDesignWindow'
import { productHref } from './product/product-model'
import { StyleCardView } from './view/StyleCards'
import { ProductGroups } from './view/ProductGroups'
import { render as drawn, textOf } from '../../../lib/record-thread/parts/testing'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'
import { PORTAL_ORDERING_ADDS } from '@nexus/factory-domain/sales/portal-ordering/permissions'

/**
 * B-TH-276 (threads plan TH-6; P-CUS-CAT.lists; tree P-CUS-CAT): the Catalogue's two doors to a question — "Ask about this style"
 * opens New order (the request like an e-mail) with the subject filled and the style named in the message; "Ask us" / "Ask a
 * question" opens the account conversation as its own page, never a pop-up. Walls W12, W13: the style is one the person's own
 * catalogue listed, and New order reads it again through the portal's style read.
 */

const t = (locale: 'it' | 'en') => createTranslator(locale, CATALOGUE[locale][NS] ?? {})
const STYLE_ID = STYLES[0]!.id

/** owr-s4-6b: the page's own part of a drawn case (from the page's root to the end of the frame's main area). */
const mainOf = (html: string) => {
  const from = html.indexOf('class="fw-pcat"')
  const to = html.indexOf('</main>', from)
  return html.slice(from, to < 0 ? undefined : to)
}

const render = (id: string, locale: 'it' | 'en' = 'en') => {
  const screen = designScreen as unknown as DesignScreen<unknown>
  const entry = screen.cases.find((item) => item.id === id)!
  return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(screen.view, { model: entry.model })))
}

// Pins moved (owr-s4-34, full list row 12, the Owner's yes 2026-12-02 + 3A): B-TH-276's "Ask about this style" (New order with the style
// carried in, held for a person who may not send requests) went — the product page's "Ask for the change" is a real product change request
// (product/use-change-asks, the API product/portal-changes). What stays: New order still names a style it is given (S2's stylesText).
describe('the sizes of a card', () => {
  it('a product of one size says so, never the code of its scale', () => {
    expect([sizesWords('48–56'), sizesWords('ONE')]).toEqual([['list.sizes', { range: '48–56' }], ['list.oneSize', {}]])
  })
})

describe('owr-s4-34 — "Ask for the change" is a product change request, no New order any more', () => {
  it('the old helpers and their word are gone; the product page reads the asks and sends no `change=`', () => {
    const model = readFileSync(new URL('./model.ts', import.meta.url), 'utf8')
    expect(model).not.toContain('askStyleHref')
    expect(model).not.toContain('askStyleHeld')
    for (const locale of ['it', 'en'] as const) expect(JSON.stringify(CATALOGUE[locale]['portal-ordering'] ?? {}), locale).not.toContain('mayNotAsk')
    const page = readFileSync(new URL('./product/ProductPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('asks: changeAsksCardOf(changeAsks.read, changeAsks.sending, changeAsks.failed),')
    expect(page).toContain('onAskChange={changeAsks.ask}')
    expect(page).not.toContain('change=')
    expect(readFileSync(new URL('./product/product-model.ts', import.meta.url), 'utf8')).not.toContain('changeHrefOf')
    expect(existsSync(new URL('./view/StyleDetailDialog.tsx', import.meta.url))).toBe(false)
  })

  it('New order still fills the subject and names a style it is given, in the page’s language', () => {
    const style = STYLES[0]!
    for (const locale of ['it', 'en'] as const) {
      const carried = stylesText([style], locale, t(locale))!
      expect(carried.subject).toContain(style.code)
      expect(carried.lines).toHaveLength(1)
      expect(carried.lines[0]).toContain(style.code)
    }
  })
})

describe('B-TH-276 — "Ask us" / "Ask a question" opens the account conversation as a page, not a modal', () => {
  // owr-s4-6b (P6, prototype prod.js:146-152): was '"Ask us" is a link' — the page is two cards only; "Ask a question" stays in the
  // band's ⋯ (the frame's own, the account conversation).
  it('nothing open yet: the two cards, each "Nothing here yet."', () => {
    const none = (locale: 'it' | 'en') => createTranslator(locale, CATALOGUE[locale]['portal-product'] ?? {})('list.none')
    for (const locale of ['it', 'en'] as const) {
      const page = mainOf(render('empty', locale))
      expect(page.match(/fw-pcat-group-title/g)?.length, locale).toBe(2)
      expect(page.split(none(locale)).length - 1, locale).toBe(2)
    }
  })

  it('the page opens no pop-up for a question: no frame.ask', () => {
    const page = readFileSync(new URL('./CataloguePage.tsx', import.meta.url), 'utf8')
    expect(page).not.toContain('frame.ask(')
    const view = readFileSync(new URL('./view/CatalogueView.tsx', import.meta.url), 'utf8')
    expect(view).not.toContain('onAsk')
  })

  it('the new words exist in both languages', () => {
    for (const locale of ['it', 'en'] as const) {
      const words = CATALOGUE[locale][NS] ?? {}
      // owr-s4-19: 'detail.ask' went with the style window (the product page says "Ask for the change" in its own words).
      // owr-s4-34 (pin moved): 'held.mayNotAsk' went with "Ask about this style" (full list row 12: a real change ask now).
      for (const key of ['catalogue.ask']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
  })

  // owr-s4-19: MOVED from the style window's case 'detail-ask-held' (gone) to the held case left: "Order it…" held with the reason.
  it('the held case draws in both languages with no key left on screen', () => {
    for (const locale of ['it', 'en'] as const) {
      const html = render('may-not-order', locale)
      expect(html).toContain('main-content')
      expect(html).not.toMatch(/\b(?:detail|held|catalogue)\.[a-zA-Z_]+\b/)
    }
  })
})

// owb-pd-lm18 (look match A8, prototype prod.js prodCatalogue): the card's picture, its coloured edge, "Order it again…" — and the wall:
// customer B's cards never hold customer A's picture or count, whatever the pictures read answered.
describe('the product cards of the customer\'s Products', () => {
  const card = (over: Partial<(typeof STYLES)[number]> = {}) => ({ ...STYLES[0]!, ...over })
  it('a card draws its own picture, its first colour as the edge (a six-digit hex only) and "Order it again…" once ordered', () => {
    const style = card({ picture: { fileId: 'file-b1', small: true }, colours: [{ id: 'c1', code: 'RED', name: 'Red', hex: '#B91C1C' }], orders: 2 })
    expect(cardFaceOf(style, { 'file-b1': 'data:image/png;base64,Qg==' })).toEqual({ picture: 'data:image/png;base64,Qg==', edge: '#B91C1C', again: true })
    expect(cardFaceOf(card({ orders: 0, picture: null }), {}).again).toBe(false)
    expect(edgeOf({ colours: [{ id: 'c', code: 'X', name: 'X', hex: 'red;background:url(x)' }] })).toBeNull()
    expect(edgeOf({ colours: [] })).toBeNull()
  })
  it('a product that shows another file than before is asked again: the cards of the new one have no picture of the old', () => {
    const was = card({ picture: { fileId: 'file-b1', small: true } })
    const now = card({ picture: { fileId: 'file-b2', small: true } })
    expect(cardFaceOf(now, { 'file-b1': 'data:image/png;base64,Qg==' }).picture).toBeNull()
    expect(cardStyleIds([was])).toEqual(cardStyleIds([now])) // the same products: that alone says nothing of it
    const page = readFileSync(new URL('./CataloguePage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('`${style.id}:${style.picture.fileId}`')
    expect(page).toContain('}, [api, pictureKey])')
  })
  it(`${BRAND_BETA.tradeName}'s cards keep only the pictures its own styles name: ${BRAND_ALPHA.tradeName}'s never lands`, () => {
    const styles = [card({ id: 'style-beta', picture: { fileId: 'file-beta', small: true }, orders: 1 }), card({ id: 'style-beta-2', picture: null, orders: 0 })]
    expect(cardStyleIds(styles)).toEqual(['style-beta'])
    const at = '2026-11-28T23:00:00Z'
    const answer = [
      { styleId: 'style-beta', fileId: 'file-beta', url: 'data:image/png;base64,Qg==', smallUrl: 'data:image/png;base64,Yg==', expiresAt: at },
      { styleId: 'style-alpha', fileId: 'file-alpha', url: 'data:image/png;base64,QQ==', smallUrl: null, expiresAt: at },
      { styleId: 'style-beta', fileId: 'file-alpha-2', url: 'data:image/png;base64,QTI=', smallUrl: null, expiresAt: at },
    ]
    const pictures = picturesOf(styles, answer, true)
    expect(pictures).toEqual({ 'file-beta': 'data:image/png;base64,Yg==' })
    expect(JSON.stringify(styles.map((style) => cardFaceOf(style, pictures)))).not.toMatch(/QQ==|QTI=/)
    // the count is each row's own (this customer's orders), never another customer's
    expect(styles.map((style) => cardFaceOf(style, pictures).again)).toEqual([true, false])
  })
})

// ---- owr-s4-6b (P6, P8, P9; the S4 lead's coverage lines; prototype prod.js:146-158, :63, :68) ---------------------------------------
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const words = (locale: 'it' | 'en') => createTranslator(locale, CATALOGUE[locale]['portal-product'] ?? {})

describe('owr-s4-6b P6 — the customer\'s Products: TWO cards only', () => {
  it('Your designs │ The factory\'s range, nothing else on the page: no search, no filter chips, no Cards | List', () => {
    for (const locale of ['it', 'en'] as const) {
      const page = mainOf(render('cards', locale))
      expect(page.match(/fw-pcat-group-title/g)?.length, locale).toBe(2)
      expect(page).toContain(words(locale)('list.yours'))
      // owr-s4-17 (moved pin) + F1: the design's own apostrophe ’ (prototype prod.js:151) — React writes it as it is; a straight one would
      // be &#x27; and is not the design's.
      expect(page).toContain(words(locale)('list.range'))
      if (locale === 'en') expect(words(locale)('list.range')).toBe('The factory’s range')
      expect(page, locale).not.toContain('type="search"')
      expect(page, locale).not.toContain('aria-pressed')
      expect(page, locale).not.toMatch(/\b(?:list|newDesign)\.[a-zA-Z]+\b/)
    }
    const view = read('./view/CatalogueView.tsx')
    for (const gone of ['FilterChip', 'SegmentedControl', 'ListFrame', 'type="search"', 'PricesNote', 'onSearch', 'onFilter', 'onView']) expect(view, gone).not.toContain(gone)
    const page = read('./CataloguePage.tsx')
    for (const gone of ['.fw-pcat-search', 'viewOf', 'setFiltersOpen', 'setSelected']) expect(page, gone).not.toContain(gone)
  })

  it('the page\'s keys no longer name "/" (the frame\'s search answers it)', () => {
    const band = catalogueBandOf({ words: orderingWords('en'), start: `${PREFIX}/orders/new`, startHeld: null })
    // owr-s4-19: no "J K" — it walked the style window, which went.
    expect(band.keys?.map((entry) => entry.keys.join(' '))).toEqual(['↵', 'Esc'])
  })

  it('owr-s4-11 (look SP-5 / W67): the head is "Products" and its big primary — no "Updated hh:mm" pill', () => {
    const band = catalogueBandOf({ words: orderingWords('en'), start: `${PREFIX}/orders/new`, startHeld: null, onStart: () => undefined, startIcon: 'plus', startSize: 'lg' })
    expect(band.status).toBeNull()
    expect(band.actions?.[0]).toMatchObject({ id: 'start', variant: 'primary', size: 'lg', icon: 'plus' })
    expect(catalogueBandOf({ words: orderingWords('en'), start: `${PREFIX}/orders/new`, startHeld: null }).actions?.[0]).not.toHaveProperty('size')
    expect(read('./CataloguePage.tsx')).toContain("startSize: 'lg',")
  })
})

describe('owr-s4-6b P8 — "A new design…" opens the design\'s window and sends through today\'s new-design path', () => {
  const model = (over: Partial<NewDesignModel> = {}): NewDesignModel => ({ name: 'Race suit 2027, blue', kind: 'suit', busy: false, problem: null, ...over })
  const body = (locale: 'it' | 'en', over: Partial<NewDesignModel> = {}) => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['portal-product']) }, createElement(NewDesignBody, { model: model(over) })))

  it('the band\'s primary opens the window (no address); held, it does nothing and says why', () => {
    const onStart = () => undefined
    const open = catalogueBandOf({ words: orderingWords('en'), start: `${PREFIX}/orders/new`, startHeld: null, onStart, startIcon: 'plus' })
    expect(open.actions?.[0]).toMatchObject({ id: 'start', variant: 'primary', onClick: onStart, icon: 'plus' })
    expect(open.actions?.[0]).not.toHaveProperty('href')
    const held = catalogueBandOf({ words: orderingWords('en'), start: `${PREFIX}/orders/new`, startHeld: 'You may not order', onStart })
    expect(held.actions?.[0]).not.toHaveProperty('onClick')
    expect(held.actions?.[0]).not.toHaveProperty('href')
    const page = read('./CataloguePage.tsx')
    expect(page).toContain("onStart: () => setDesign((open) => open ?? { name: '', kind: 'suit', busy: false, problem: null, key: newIdempotencyKey() }),")
    expect(page).toContain('startIcon: <Plus size={14} aria-hidden />,')
  })

  it('the window as drawn: its name (60), Type as six chips (one pressed), the note; a press without a name says why at the field', () => {
    for (const locale of ['it', 'en'] as const) {
      const html = body(locale)
      const w = words(locale)
      expect(html).toContain(w('newDesign.name'))
      expect(html).toContain(`placeholder="${w('newDesign.namePlaceholder')}"`)
      expect(html).toContain(`aria-label="${w('newDesign.nameLabel')}"`)
      expect(html).toContain('maxLength="60"') // owr-s4-17 (moved pin): React 19 writes the prop's own name (prototype prod.js:157 maxlength 60)
      expect(html.match(/aria-pressed="(true|false)"/g)?.length).toBe(NEW_DESIGN_KINDS.length)
      expect(html.match(/aria-pressed="true"/g)?.length).toBe(1)
      for (const kind of NEW_DESIGN_KINDS) expect(html, `${locale} ${kind}`).toContain(w(`newDesign.kind.${kind}`))
      expect(html).toContain(w('newDesign.note'))
      expect(html).not.toMatch(/\bnewDesign\.[a-zA-Z.]+\b/)
    }
    expect(body('en')).toContain('Race suit')
    expect(body('en', { problem: 'newDesign.failed' })).toContain('The factory could not be asked. Try again.')
    // owr-s4-11 (look SP-P8, prototype prodNew sayBad at 'pname'): the refusal stands at the name field, not in a banner.
    const refusal = body('en', { name: '', problem: 'newDesign.nameFirst' })
    expect(refusal).toContain('Type the name of the product first.')
    expect(refusal).not.toContain('nds-banner')
    expect(NEW_DESIGN_KINDS).toEqual(['suit', 'jacket', 'gloves', 'hoodie', 'tee', 'molded'])
    expect(words('en')('newDesign.kind.molded')).toBe('Molded part')
    expect(words('it')('newDesign.kind.molded')).toBe('Parte stampata')
    expect(newDesignHeld({ name: '   ' })).toBe('newDesign.nameFirst')
    expect(newDesignHeld({ name: 'Race suit 2027' })).toBeNull()
    const window = read('./view/NewDesignWindow.tsx')
    // THE window frame (BASE's owr-b-11 sets every frame), no DS size of its own. owr-s4-17 (moved pin, BASE owr-b-18): the design's own
    // width — prototype prod.js:156 `modal paymodal` = 520 px (css/v2.css:852), was the frame's default md 560.
    const shell = window.slice(window.indexOf('<WindowShell'), window.indexOf('<NewDesignBody'))
    expect(shell).toContain('<WindowShell')
    expect(shell).not.toMatch(/^\s+size=/m)
    expect(shell).toMatch(/^\s+width=\{520\}$/m)
    expect(window).toContain('icon={Shirt}')
    expect(window).toContain('tone="pink"')
    // owr-s4-11: "Ask the factory" is solid from the start (only a running ask holds it); the page refuses a press without a name.
    expect(window).toContain("act={{ words: t('newDesign.ask'), onAct: () => actions?.onAsk?.(), busy: model.busy, icon: <Check size={14} /> }}")
    expect(window).not.toContain('held: held')
    expect(read('./CataloguePage.tsx')).toContain('const refused = newDesignHeld(current)')
    // the chips are the design's 34 px pills (44 on a phone), by the catalogue's own rule on the DS chip
    expect(window).not.toContain('size="md"')
    const css = read('./catalogue.css')
    expect(css).toMatch(/\.fw-pcat-new-chips \.nds-fchip \{\s*height: 34px;\s*padding: 0 13px;/)
    expect(css).toMatch(/\.fw-pcat-new-chips \.nds-fchip \{\s*height: 44px;/)
  })

  // owr-s4-f8 (finish audit PORTAL H10, the lead's yes 2026-12-04; prototype prod.js:165-167 `prodNew`): the customer's own DRAFT product.
  it('"Ask the factory" makes the customer\'s own draft product (one key a window) and opens its page — no draft order any more', () => {
    const page = read('./CataloguePage.tsx')
    expect(page).toContain('const made = await askNewDesign(api, { name, kind: current.kind }, current.key)')
    expect(page).toContain("router.push(productHref(frame.prefix, made.styleId))")
    expect(page).toContain("key: newIdempotencyKey() }")
    expect(page).not.toContain('createDraft')
    expect(page).not.toContain('addCustomLine')
    // Session 2 PR 2 (pin moved on purpose): the answer also says why a picture did not come along (New… in the lines grid asks with one).
    expect(read('./api.ts')).toContain("api.post('/portal/catalogue/designs', { body, schema: newDesignSchema, idempotencyKey })")
    expect(read('./api.ts')).toContain('const newDesignSchema = z.object({ styleId: z.string(), code: z.string(), pictureWords: ')
  })
  it('a design the factory works on says what it waits for, and goes on a new order all the same', () => {
    expect(read('./view/ProductGroups.tsx')).toContain("t(style.waitsFor === 'PRICE' ? 'list.waitsPrice' : 'list.worksOnIt')")
    const order = read('./use-order-again.ts')
    // Who fills drafts and may not order starts one with the product: copying an order is not theirs.
    expect(order).toContain('if (style.worksOnIt || !mayCopy) return onLine()')
    const groups = (copies: boolean) => textOf(drawn(createElement(ProductGroups, { styles: [{ ...catalogueRead().styles[0]!, worksOnIt: false, last: { orderId: 'o-1', lineIds: ['l-1'], pieces: 4, day: '2026-12-01', yourNumber: null } }], pictures: {}, currency: 'EUR', seesPrices: false, addHeld: 'no', draftHeld: null, copies, prefix: '/p/X' }), 'en'))
    expect(groups(true)).toContain('Order again')
    expect(groups(false)).not.toContain('Order again')
    expect(groups(false)).toContain('Order it…')
    expect(order).toContain('orderAgain(api, { orderId: last.orderId, lineIds: last.lineIds })')
  })
  it('the search: every word in the name, the code, the kind or a colour; the kinds only when there are two', () => {
    const styles = catalogueRead().styles
    const words = { locale: 'en' as const, kindWord: (type: string) => (type === 'SUIT' ? 'Race suit' : type.toLowerCase()) }
    expect(productsFound(styles, { q: '', kind: null }, words)).toHaveLength(styles.length)
    expect(productsFound(styles, { q: styles[0]!.code.toLowerCase(), kind: null }, words).map((style) => style.id)).toEqual([styles[0]!.id])
    expect(productsFound(styles, { q: 'no such product', kind: null }, words)).toEqual([])
    expect(productsFound(styles, { q: '', kind: styles[0]!.productType }, words).every((style) => style.productType === styles[0]!.productType)).toBe(true)
    expect(kindsOf([styles[0]!])).toEqual([])
  })
})

describe('owr-s4-6b P9 — the product page\'s words as the design', () => {
  it('tab "Sizes & measurements", band "Order it again…" (en + it); portal-product has the same keys in both, no "⋯" anywhere', () => {
    expect(words('en')('tab.sizes')).toBe('Sizes & measurements')
    expect(words('it')('tab.sizes')).toBe('Taglie e misure')
    const keys = (locale: 'it' | 'en') => Object.keys(CATALOGUE[locale]['portal-product'] ?? {}).sort()
    expect(keys('it')).toEqual(keys('en'))
    for (const locale of ['it', 'en'] as const) expect(Object.values(CATALOGUE[locale]['portal-product'] ?? {}).filter((value) => value.includes('⋯')), locale).toEqual([])
  })

  it('owr-s4-11 (look SP-P9, prodBand portal): ‹ Products · picture · name · "Your design" · Active · the big "+ Order it again…"', () => {
    const page = read('./product/ProductPage.tsx')
    expect(page).toContain("back: { href: `${frame.prefix}/catalogue`, label: tp('list.title') },")
    expect(page).toContain('<span className="fw-pprod-bandpic" aria-hidden>')
    expect(page).toContain("tp(page.family === 'OWN' ? 'band.own' : 'band.range')")
    expect(page).toContain('<Pill tone="success" className="fw-pprod-active" icon={<CheckCheck size={12} aria-hidden />}>')
    // The order button stands in the page's head, beside the facts: one place.
    expect(page).toContain('actions: [],')
    expect(page).not.toContain("label: words.t('catalogue.title')")
    expect(words('en')('list.title')).toBe('Products')
    expect([words('en')('band.own'), words('en')('band.range'), words('en')('band.active')]).toEqual(['Your design', 'The factory’s range', 'Active']) // F1: the design's apostrophe (prototype prod.js:39)
    expect([words('it')('band.own'), words('it')('band.range'), words('it')('band.active')]).toEqual(['Il vostro design', 'La gamma della fabbrica', 'Attivo'])
    // the Active chip in the design's emerald (DS tokens), the picture 36 px
    const css = read('./catalogue.css')
    expect(css).toMatch(/\.nds-pill\.fw-pprod-active \{\s*color: var\(--nds-grid-tone-emerald-fg\);\s*background: var\(--nds-grid-tone-emerald-bg\);/)
    expect(css).toMatch(/\.fw-pprod-bandpic \{\s*width: 36px;\s*height: 36px;/)
  })
})

// owr-s4-18 (A13; Owner 2026-11-30 "remove every Print the design does not draw"; prototype prod.js:146-150 — a card opens the product
// page, no window, no sheet door): the style window's sheet link (→ the printable page with Print) is gone; the page passes no sheet
// address; a card still opens the product page, where "Download the sheet" downloads the PDF (product.vitest.test.ts).
describe('owr-s4-18 — no sheet link on the customer\'s Products', () => {
  // owr-s4-19: the style window itself is gone (its own pins: the describe below); the page and the cases still pass no sheet address.
  it('the page and the cases pass no sheet address', () => {
    const page = readFileSync(new URL('./CataloguePage.tsx', import.meta.url), 'utf8')
    expect(page).not.toContain('sheetHref')
    expect(page).not.toContain('/sheet`')
    expect(readFileSync(new URL('./fixtures.ts', import.meta.url), 'utf8')).not.toContain('/sheet`')
  })

  it('a card opens the product page (prod.js:146-150), never the style window or a sheet', () => {
    const page = readFileSync(new URL('./CataloguePage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('onOpen: (id) => router.push(productHref(frame.prefix, id))')
    const cards = readFileSync(new URL('./view/ProductGroups.tsx', import.meta.url), 'utf8')
    expect(cards).not.toContain('/sheet')
    expect(cards).not.toContain('target="_blank"')
  })
})

// owr-s4-19 (the rest of A12 + A13: owr-s4-18 "Not done" 1 + 2; Owner 2026-11-30 "remove every Print the design does not draw"; prototype
// prod.js:146-150 — a card opens the product page, no window, no sheet door): the printable sheet page, its route, the style window and the
// cards' sheet link are gone, with every word, rule, key and case only they used; New order's picker card opens the product page (S2's yes).
describe('owr-s4-19 — no printable sheet page, no style window: a card opens the product page', () => {
  const file = (path: string) => new URL(path, import.meta.url)

  it('the sheet page, its view, its route and the style window are gone; the product page keeps its address', () => {
    for (const gone of ['./StyleSheetPage.tsx', './view/StyleSheetView.tsx', './view/StyleDetailDialog.tsx', '../../../app/(portal)/p/[party]/catalogue/[styleId]/sheet/page.tsx']) expect(existsSync(file(gone)), gone).toBe(false)
    expect(existsSync(file('../../../app/(portal)/p/[party]/catalogue/[styleId]/page.tsx'))).toBe(true)
  })

  it('the Products page reads no `style=` and opens no window; the address builder has no `style` term; no case of the window is left', () => {
    const page = read('./CataloguePage.tsx')
    for (const gone of ["get('style')", 'StyleDetail', 'fetchStyle', 'detail', 'resultIds', 'catalogueHref', 'sheetHref', '/sheet`']) expect(page, gone).not.toContain(gone)
    const view = read('./view/CatalogueView.tsx')
    for (const gone of ['StyleDetailDialog', 'detail']) expect(view, gone).not.toContain(gone)
    const model = read('./model.ts')
    for (const gone of ["search.set('style'", 'resultIds', 'style?: string', 'function catalogueHref', 'NO_FILTERS', 'VIEWS']) expect(model, gone).not.toContain(gone)
    const ids = (designScreen as unknown as DesignScreen<unknown>).cases.map((entry) => entry.id)
    expect(ids.filter((id) => id.startsWith('detail'))).toEqual([])
    expect(ids).toEqual(expect.arrayContaining(['cards', 'no-prices', 'may-not-order']))
  })

  it('the cards draw no sheet link; New order\'s picker card opens the product page in a new tab (S2\'s yes); no sheet case in New order', () => {
    const cards = read('./view/StyleCards.tsx')
    for (const gone of ['sheetHref', "t('card.sheet')", '/sheet', 'onOpen?:', 'onClick={onOpen}', 'add?:', "t('card.add')", 'fw-pcat-actions']) expect(cards, gone).not.toContain(gone)
    const picker = read('../neworder/view/Dialogs.tsx')
    expect(picker).toContain('productHref={productHref(model.prefix, style.id)}')
    expect(picker).not.toContain('/sheet`')
    expect(read('../neworder/view/OrderingCase.tsx')).not.toContain('StyleSheetView')
    expect(read('../neworder/fixtures.ts')).not.toContain("id: 'style-sheet'")
    const href = productHref(PREFIX, STYLE_ID)
    for (const locale of ['it', 'en'] as const) {
      const html = renderToStaticMarkup(
        createElement(I18nProvider, { locale, messages: messagesFor(locale, [NS, 'ds-words']) }, createElement(StyleCardView, { style: STYLES[0]!, currency: 'EUR', seesPrices: false, select: { selected: false, onToggle: () => undefined }, productHref: href })),
      )
      expect(html, locale).toContain(`class="fw-pcat-name" href="${href}" target="_blank" rel="noopener"`)
      expect(html, locale).not.toContain('/sheet')
      expect(html, locale).not.toMatch(/\bcard\.[a-zA-Z]+\b/)
    }
  })

  it('the words, rules and key only they used are gone (it + en); the words the product page and the cards still read stay', () => {
    for (const locale of ['it', 'en'] as const) {
      const ordering = CATALOGUE[locale][NS] ?? {}
      for (const gone of ['card.sheet', 'sheet.for', 'sheet.print', 'sheet.sizesOffered', 'sheet.title', 'sheet.titleNone', 'keys.nextStyle', 'dialog.close', 'filters.range', 'detail.ask', 'detail.facts', 'detail.colours_one', 'detail.colours_other', 'detail.sizeChart', 'detail.publicDoc', 'detail.missing', 'detail.failed', 'detail.later', 'card.add', 'filters.search', 'filters.searchHint', 'filters.toggle', 'filters.toggleN', 'filters.clear', 'filters.category', 'filters.season', 'filters.ppe']) expect(ordering[gone], `${locale} ${gone}`).toBeUndefined()
      for (const kept of ['detail.reading', 'filters.title', 'card.noPhoto', 'keys.openStyle', 'keys.close', 'prices.none', 'ppe.class']) expect(ordering[kept], `${locale} ${kept}`).toBeTruthy() // owr-s4-34: 'held.mayNotAsk' went
      expect((CATALOGUE[locale]['portal-product'] ?? {}).open, `${locale} portal-product open`).toBeUndefined()
    }
    const css = read('./catalogue.css')
    for (const gone of ['.fw-pcat-actions', '.fw-pcat-sheet', '.fw-pcat-noprint', '@media print', '.fw-pcat-detail', '.fw-pcat-section', '.fw-pcat-h3', '.fw-pcat-links', '.fw-pcat-quiet']) expect(css, gone).not.toContain(gone)
    expect(css).toMatch(/a\.fw-pcat-name \{\s*color: var\(--nds-text-link\);/)
    const band = catalogueBandOf({ words: orderingWords('en'), start: `${PREFIX}/orders/new`, startHeld: null })
    expect(band.keys?.flatMap((entry) => entry.keys)).not.toContain('J')
  })
})

// ---- owr-s4-20c (look round 4: Dario, the brand's designer, was held "Only colleagues who may order can start an order: ask your admin." on
// "A new design…", while the design opens the 520 window for any portal person, prototype prod.js:155). The SERVER's rule decides: the
// new-design path is POST /portal/order-requests and …/custom-lines, both portal.orderDrafts.edit (api sales/portal-ordering manifest),
// which the Buyer and the Designer hold (B-CP-070) — the client gate followed portal.orderRequests.manage (Send). No new right.
describe('owr-s4-20c — "A new design…" is held by the server\'s own rule, never by the right to send an order', () => {
  it('the Designer holds the right the path needs (and not the right to send): the door opens for her', () => {
    expect(PORTAL_ORDERING_ADDS['customer-designer']).toContain('portal.orderDrafts.edit')
    expect(PORTAL_ORDERING_ADDS['customer-designer']).not.toContain('portal.orderRequests.manage')
    expect(PORTAL_ORDERING_ADDS['customer-buyer']).toEqual(expect.arrayContaining(['portal.orderDrafts.edit', 'portal.orderRequests.manage']))
    // who may draft is not held; without the draft right, a preview or offline: held, in today's words
    expect(orderHeld({ mayOrder: true, preview: false, offline: false })).toBeNull()
    expect(orderHeld({ mayOrder: false, preview: false, offline: false })).toBe('held.mayNotOrder')
    expect(orderHeld({ mayOrder: true, preview: true, offline: false })).toBe('held.preview')
  })
  it('the page holds "A new design…" (the band button and the ask) by portal.orderDrafts.edit; the cards\' order door keeps the right to order', () => {
    const page = read('./CataloguePage.tsx')
    expect(page).toContain("const mayDraft = frame.me.permissions.includes('portal.orderDrafts.edit')")
    expect(page).toContain('const designHeld = orderHeld({ mayOrder: mayDraft, preview: frame.me.preview, offline })')
    expect(page).toContain('startHeld: designHeld ? words.t(designHeld) : null,')
    expect(page).toContain('if (!current || current.busy || designHeld) return')
    expect(page).not.toContain('startHeld: held ? words.t(held) : null,')
    // "Order it again…" (New order with the styles picked) stays with the right to order
    expect(page).toContain('const held = orderHeld({ mayOrder, preview: frame.me.preview, offline })')
    expect(page).toContain('addHeld: held,')
  })
})
