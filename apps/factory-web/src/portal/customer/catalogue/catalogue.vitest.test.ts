import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { orderingWords, PREFIX, STYLES } from '../neworder/design-data'
import { opensCatalogueDoor, stylesText } from '../neworder/request-model'
import { catalogueBandOf } from './band'
import { designScreen } from './fixtures'
import { askStyleHeld, askStyleHref, cardFaceOf, cardStyleIds, edgeOf, garmentTypeOf, NEW_DESIGN_KINDS, newDesignLineOf, NS, picturesOf } from './model'
import { NewDesignBody, newDesignHeld, type NewDesignModel } from './view/NewDesignWindow'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'

/**
 * B-TH-276 (threads plan TH-6; P-CUS-CAT.lists; tree P-CUS-CAT): the Catalogue's two doors to a question — "Ask about this style"
 * opens New order (the request like an e-mail) with the subject filled and the style named in the message; "Ask us" / "Ask a
 * question" opens the account conversation as its own page, never a pop-up. Walls W12, W13: the style is one the person's own
 * catalogue listed, and New order reads it again through the portal's style read.
 */

const t = (locale: 'it' | 'en') => createTranslator(locale, CATALOGUE[locale][NS] ?? {})
const STYLE_ID = STYLES[0]!.id
const FACTS = { mayOrder: true, preview: false, offline: false }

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

describe('B-TH-276 — "Ask about this style" opens New order with the style carried in', () => {
  it('the address is New order’s request like an e-mail with the style (never the catalogue door: no way, draft or reorder)', () => {
    const href = askStyleHref(PREFIX, STYLE_ID)
    expect(href).toBe(`${PREFIX}/orders/new?styles=${STYLE_ID}`)
    expect(opensCatalogueDoor(new URL(href, 'http://local').searchParams)).toBe(false)
    expect(href.match(/[0-9a-f-]{36}/gi)).toEqual([STYLE_ID])
  })

  it('New order fills the subject and names the style in the message, in the page’s language', () => {
    const style = STYLES[0]!
    for (const locale of ['it', 'en'] as const) {
      const carried = stylesText([style], locale, t(locale))!
      expect(carried.subject).toContain(style.code)
      expect(carried.lines).toHaveLength(1)
      expect(carried.lines[0]).toContain(style.code)
    }
  })

  it('it sends a request: a person who may not send one is told why (and who may); a preview and offline hold it too', () => {
    expect(askStyleHeld(FACTS)).toBeNull()
    expect(askStyleHeld({ ...FACTS, mayOrder: false })).toBe('held.mayNotAsk')
    expect(askStyleHeld({ ...FACTS, preview: true })).toBe('held.preview')
    expect(askStyleHeld({ ...FACTS, offline: true })).toBe('held.offline')
  })

  it('the detail draws it as a real link (⌘-click: a new tab) beside Add to order, held with the reason otherwise', () => {
    const dialog = readFileSync(new URL('./view/StyleDetailDialog.tsx', import.meta.url), 'utf8')
    expect(dialog).toMatch(/<a href=\{model\.askHref\}>/)
    expect(dialog).toContain("heldReason={style ? t(model.askHeld ?? 'detail.reading') : t('detail.reading')}")
    const page = readFileSync(new URL('./CataloguePage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('askHref: askStyleHref(frame.prefix, detail.id)')
    expect(page).toContain('askHeld: askStyleHeld({ mayOrder, preview: frame.me.preview, offline })')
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
      for (const key of ['detail.ask', 'held.mayNotAsk', 'catalogue.ask']) expect(words[key], `${locale} ${key}`).toBeTruthy()
    }
  })

  it('the held case draws in both languages with no key left on screen', () => {
    for (const locale of ['it', 'en'] as const) {
      const html = render('detail-ask-held', locale)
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
      // owr-s4-17 (moved pin): the page is HTML — React writes the apostrophe of "The factory's range" as &#x27; (prototype prod.js:151)
      expect(page).toContain(words(locale)('list.range').replace(/'/g, '&#x27;'))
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
    expect(band.keys?.map((entry) => entry.keys.join(' '))).toEqual(['↵', 'J K', 'Esc'])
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
    expect(page).toContain("onStart: () => setDesign((open) => open ?? { name: '', kind: 'suit', busy: false, problem: null }),")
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

  it('the line it sends: the name, one piece, the factory\'s garment type when one fits — else the kind\'s words before the name', () => {
    const types = [
      { code: 'JACKET', words: { it: 'Giacca', en: 'Jacket' } },
      { code: 'MTM-77', words: { it: 'Tuta da gara', en: 'Race suit' } },
    ]
    expect(garmentTypeOf(types, 'jacket', ['Jacket'])).toEqual(types[0])
    expect(garmentTypeOf(types, 'suit', ['Tuta da gara'])).toEqual(types[1])
    expect(garmentTypeOf(types, 'hoodie', ['Hoodie'])).toBeNull()
    expect(garmentTypeOf([], 'jacket', ['Jacket'])).toBeNull()
    expect(newDesignLineOf('  Race suit 2027, blue ', 'Race suit', { code: 'MTM-77' })).toEqual({ kind: 'DESCRIBED', quantity: 1, description: 'Race suit 2027, blue', garmentType: 'MTM-77' })
    expect(newDesignLineOf('Team hoodie', 'Hoodie', null)).toEqual({ kind: 'DESCRIBED', quantity: 1, description: 'Hoodie: Team hoodie' })
    expect(newDesignLineOf('x'.repeat(80), 'Jacket', { code: 'JACKET' }).description).toHaveLength(60)
  })

  it('no new server command: a draft order named by the design, its ONE line, then the draft opens (add the mockup, send it)', () => {
    const page = read('./CataloguePage.tsx')
    expect(page).toContain("const made = await createDraft(api, { source: 'PICKER', subject: name })")
    expect(page).toContain('await addCustomLine(api, made.request.id, { version: made.request.version, line: newDesignLineOf(name, kindWord, garment) })')
    expect(page).toContain('router.push(newOrderHref(frame.prefix, { draft: made.request.id }))')
    expect(page).toContain("import { addCustomLine, createDraft } from '../neworder/api'")
    expect(page).not.toMatch(/['"`]\/portal\//)
    // a draft made whose line failed is opened, never left unseen
    expect(page).toContain('router.push(newOrderHref(frame.prefix, { draft: draftId }))')
  })
})

describe('owr-s4-6b P9 — the product page\'s words as the design', () => {
  it('tab "Sizes & measurements", band "Order it again…" (en + it); portal-product has the same keys in both, no "⋯" anywhere', () => {
    expect(words('en')('tab.sizes')).toBe('Sizes & measurements')
    expect(words('it')('tab.sizes')).toBe('Taglie e misure')
    expect(words('en')('band.order')).toBe('Order it again…')
    expect(words('it')('band.order')).toBe('Ordinatelo di nuovo…')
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
    expect(page).toContain("variant: 'primary', size: 'lg', icon: <Plus size={14} aria-hidden />,")
    expect(page).not.toContain("label: words.t('catalogue.title')")
    expect(words('en')('list.title')).toBe('Products')
    expect([words('en')('band.own'), words('en')('band.range'), words('en')('band.active')]).toEqual(['Your design', "The factory's range", 'Active'])
    expect([words('it')('band.own'), words('it')('band.range'), words('it')('band.active')]).toEqual(['Il vostro design', 'La gamma della fabbrica', 'Attivo'])
    // the answer line in the design's words (prod.js:85): "It is in 2 orders of yours." / "From the factory's range."
    expect(words('en')('overview.answer.orders', { count: 2 })).toBe('It is in 2 orders of yours.')
    expect(words('en')('overview.answer.orders', { count: 1 })).toBe('It is in 1 order of yours.')
    expect(words('en')('overview.answer.range')).toBe("From the factory's range.")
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
  it('the style window draws no sheet link, the page and the cases pass no sheet address', () => {
    const dialog = readFileSync(new URL('./view/StyleDetailDialog.tsx', import.meta.url), 'utf8')
    for (const gone of ['sheetHref', "t('card.sheet')", 'target="_blank"']) expect(dialog, gone).not.toContain(gone)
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
