import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../parts/testing'
import { demoHead } from './fixtures'
import { menuRows, panelViews } from './model'
import { PanelPlaceContext, PickRowsContext, withPickRows, type PanelPlace, type PickRows } from './panel-place'
import { RecordThreadHead } from './view/RecordThreadHead'
import { PartnerHead } from '../partner/view/PartnerHead'
import { FeedEmpty } from '../feed/view/FeedShell'
import { QuoteBlock } from '../card/view/QuoteBlock'

/**
 * owr-s1-4 step 4.2 (design § 5d; prototype chat.js chatConversation :121-124, headBtn :118) — a thread in the chat panel: its head joins
 * the panel's head as ONE row (back · picture + title + sub · Search · ⋮ · Open the order · close; owr-s1-13: Files and ⓘ are ⋮ rows), no Width rows, the pick
 * as a "Chat of" group at the top of the ⋮, closed / done / offline / a View in the sub line; the partner head the same row (owr-s1-11: no ⓘ).
 * Outside the panel every head is today's (head.vitest, partner.vitest).
 */
const place = (over: Partial<PanelPlace> = {}): PanelPlace => ({
  door: 'office',
  title: 'SEED-SO-0107 · Race suits 2027',
  sub: 'Seed Racing · Confirmed',
  picture: createElement('span', { className: 'fw-cp-pic is-general' }, 'S'),
  onBack: () => undefined,
  onClose: () => undefined,
  onInfo: null,
  onPerson: null,
  onFind: null,
  openHref: '/w/demo/sales/orders/o1',
  narrow: false,
  ...over,
})
const PICK: PickRows = { heading: 'Chat of', items: [{ id: 'pick-order', label: 'This order', checked: true }, { id: 'pick-general', label: 'Seed Racing (general)', checked: false }], extra: null, note: 'Draft kept on SO-2026-0141', office: false }
const inPanel = (node: ReactNode, at: PanelPlace = place(), pick: PickRows | null = null) => render(createElement(PanelPlaceContext.Provider, { value: at }, createElement(PickRowsContext.Provider, { value: pick }, node)))

describe('the office head in the panel: ONE row', () => {
  // owr-s1-13 (look r8, moved): the design's head (chat.js :121-124) has no Files and no ⓘ — the title was cut to "S." beside them. Both
  // are rows of the ⋮ at every width; the ⋮ stays (it carries the dock's doors).
  it('back · the picture + title + sub · Search · ⋮ · Open the order · close — in that order; no Files or ⓘ button', () => {
    // owr-s1-10b: the head is given its Search and Files (demoHead has neither, so Files was never drawn), and the title is read where
    // it is drawn (`fw-cp-htitle`), not in the row's own aria-label at the start.
    const html = inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null, files: { count: 4 }, search: { open: false, query: '', state: 'idle', hits: [], total: 0, words: [] } }) }))
    expect(html.match(/class="fw-cp-head is-chat"/g)).toHaveLength(1)
    expect(html).not.toContain('class="fw-rth-titleblock"')
    const order = ['Back to the chats', 'class="fw-cp-htitle">SEED-SO-0107 · Race suits 2027', 'Seed Racing · Confirmed', 'Search in the thread', 'fw-rth-menu', 'Open the order', 'Close the chat']
    const at = order.map((bit) => html.indexOf(bit))
    expect(at.every((value) => value > -1), JSON.stringify(at)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(html).not.toContain('fw-rth-files')
    expect(html).not.toContain('fw-rth-keys')
  })
  it('no Width rows (the frame hands width null; the edge is the width)', () => {
    const html = inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null }) }))
    expect(html).not.toContain('width-heading')
  })
  it('the title block is ONE button that opens the chat info once built; plain words before', () => {
    expect(inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null }) }))).toContain('class="fw-cp-headb is-plain"')
    expect(inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null }) }), place({ onInfo: () => undefined }))).toMatch(/<button type="button" class="fw-cp-headb" aria-label="Open the chat info: SEED-SO-0107/)
  })
  it('closed / done words replace the sub; "who answers next / owner" stays in the ⋮', () => {
    const closed = inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null, closed: { by: 'Alex Demo', at: '2026-11-12T16:00:00.000Z' } }) }))
    expect(closed).toContain('fw-cp-hsub is-line')
    expect(textOf(closed)).toContain('Alex Demo')
    expect(textOf(closed)).not.toContain('Seed Racing · Confirmed')
  })
  // owr-s1-13 (look r8, moved): at every width now, not only under 400 px (the design's head has neither).
  it('Files and ⓘ are rows of the ⋮ at every width (wide and narrow)', () => {
    // owr-s1-10b: with Files given (demoHead has none), so "no Files button" says it moved, not that it was never there.
    for (const narrow of [false, true]) {
      const html = inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null, files: { count: 4 } }) }), place({ narrow }))
      expect(html).not.toContain('fw-rth-files')
      expect(html).not.toContain('fw-rth-keys')
      expect(html).toContain('fw-rth-menu')
    }
    const source = readFileSync(new URL('./view/RecordThreadHead.tsx', import.meta.url), 'utf8')
    expect(source).toContain("{ id: 'keys', label: t('keys.title'), icon: <Info size={15} aria-hidden />, onSelect: () => setKeysOpen((open) => !open) }")
    expect(source).toContain('{keysOpen ? <div className="fw-rt-door fw-cp-keys">{keyList}</div> : null}')
  })
  it('the pick: a "Chat of" group at the top of the ⋮; its quieter note under the head', () => {
    const rows = withPickRows(PICK, [{ id: 'task', label: 'Add a task' }])
    expect(rows.map((row) => row.id)).toEqual(['chat-of-heading', 'pick-order', 'pick-general', 'sep-chat-of', 'task'])
    expect(rows[0]).toMatchObject({ heading: true, label: 'Chat of' })
    expect(withPickRows(null, [{ id: 'task' }]).map((row) => row.id)).toEqual(['task'])
    expect(textOf(inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null }) }), place(), PICK))).toContain('Draft kept on SO-2026-0141')
  })
  it('an office-only pick (a work order\'s notes) keeps its lock by the title', () => {
    expect(inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null }) }), place(), { ...PICK, office: true })).toContain('fw-cp-hlock')
  })
  // owr-s1-13 (moved): the design's chat head has no ⓘ — the key list (the head's keys + the panel's) opens from the ⋮'s Keys row.
  it('the panel keys live in the key list the ⋮ opens (source: the head adds PanelKeyRows to its key list)', () => {
    const source = readFileSync(new URL('./view/RecordThreadHead.tsx', import.meta.url), 'utf8')
    expect(source).toContain('<PanelKeyRows door={panelPlace.door} />') // owr-s1-10b: the head's panel place is `panelPlace` (owr-s1-4)
  })
})

describe('the partner head in the panel', () => {
  // owr-s1-11 (look r5 r6 r11 cv-C4 a; prototype chat.js:119-123): the design's chat head is ‹ · picture + title · search · [bag] · × —
  // no ⓘ ("How it works"): it cut the title and the sub.
  it('back · picture + title + sub · Open the order · close; no ⓘ, no "Messages" title row', () => {
    const html = inPanel(createElement(PartnerHead, { title: 'Messages', label: 'Messages of your order', help: ['You can also answer our emails.'], quotes: true }), place({ door: 'portal', title: 'Your order 14 · Race suits 2027', sub: 'Confirmed' }))
    expect(html).toContain('class="fw-cp-head is-chat"')
    expect(textOf(html)).toContain('Your order 14 · Race suits 2027')
    expect(textOf(html)).not.toContain('Messages')
    expect(html).not.toContain('fw-rth-keys')
    expect(html).not.toContain('How it works')
    expect(html).toContain('aria-label="Back to the chats"')
  })
  it('the portal says "voi" in Italian', () => {
    const html = render(createElement(PanelPlaceContext.Provider, { value: place({ door: 'portal' }) }, createElement(PartnerHead, { title: 'Messaggi', label: 'Messaggi', help: [], quotes: true })), 'it')
    expect(html).toContain('aria-label="Tornate alle chat"')
    expect(html).toContain('aria-label="Chiudete la chat"')
  })
})

// owr-s1-11 (look r5 r11 cv-C2; prototype chat.js:66 `chatFeed`): an empty chat in the panel is ONE centred pill (the day line's look)
// "No message yet. Write the first one." — office "tu", portal "voi" in Italian; outside the panel the empty state stays as it was.
describe('the empty chat in the panel', () => {
  const at = (door: PanelPlace['door'], locale: 'en' | 'it' = 'en') => render(createElement(PanelPlaceContext.Provider, { value: place({ door }) }, createElement(FeedEmpty)), locale)
  it('a centred pill with the design’s words, both doors', () => {
    const html = at('portal')
    expect(html).toContain('class="fw-rt-pillrow is-day is-empty"')
    expect(html).toContain('<span class="fw-rt-pill is-day">No message yet. Write the first one.</span>')
    expect(textOf(at('office'))).toBe('No message yet. Write the first one.')
    expect(textOf(at('office', 'it'))).toBe('Ancora nessun messaggio. Scrivi il primo.')
    expect(textOf(at('portal', 'it'))).toBe('Ancora nessun messaggio. Scrivete il primo.')
  })
  it('outside the panel: the empty state as it was', () => {
    const html = render(createElement(FeedEmpty))
    expect(html).not.toContain('is-empty')
    expect(textOf(html)).toContain('No messages yet')
  })
})

// owr-s1-11 (look r7; prototype chat.js:55 `.wq` with `<span class="ell">`): a reply's quote in the panel is ONE line cut with "…".
describe('the quote of a reply in the panel', () => {
  const link = { id: 'm1', author: 'Bianca Brand', excerpt: 'Can you send us two kangaroo samples for next season? We need them before the fair.', at: '2026-11-30T08:00:00.000Z', authorKind: 'PARTY' as const }
  it('one line in the panel; 1 to 3 lines elsewhere, as it was', () => {
    expect(inPanel(createElement(QuoteBlock, { link }), place({ door: 'portal' }))).toContain('class="fw-rt-quote-text is-ell"')
    expect(render(createElement(QuoteBlock, { link }))).not.toContain('is-ell')
    expect(readFileSync(new URL('../card/card.css', import.meta.url), 'utf8')).toMatch(/\.fw-rt-quote-text\.is-ell \{\s*display: block;\s*overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;\s*\}/)
  })
})

// owr-s1-11 (look r6 r7 r29 cv-C3; prototype v2.css:522-523 `.wb.me .wbx{background:var(--nds-primary-soft)}`, :688-689 `.wfile`, `.fic`):
// in the panel the reader's own bubble is the door's primary-soft (portal teal-soft: light / dark green), an office or floor note keeps its
// colour; a file is a tinted card with the SOLID tag of its kind. Outside the panel both stay as they were.
describe('the bubble’s colours and the file card in the panel (card.css)', () => {
  const css = readFileSync(new URL('../card/card.css', import.meta.url), 'utf8')
  it('own bubble: primary-soft in the panel only, never over a note', () => {
    expect(css).toMatch(/\.fw-cp \.fw-rt-msg\.is-mine:not\(\.is-note\):not\(\.is-floor\) \.fw-rt-bub \{\s*--fw-rt-bub-bg: var\(--nds-primary-soft\);\s*\}/)
    expect(css).toMatch(/\.fw-rt-msg\.is-mine \.fw-rt-bub \{\s*--fw-rt-bub-bg: var\(--nds-pill-success-bg\);\s*\}/)
  })
  it('a file: the tinted card and the solid tag (38 × 44, white letters: PDF red, Excel green, a picture blue)', () => {
    expect(css).toMatch(/\.fw-cp \.fw-rt-file \{\s*position: relative;\s*isolation: isolate;\s*gap: 10px;\s*inline-size: auto;\s*min-inline-size: 200px;\s*margin: 2px 0;\s*padding: 8px 10px;\s*border-radius: 9px;\s*background: transparent;\s*\}/)
    expect(css).toMatch(/\.fw-cp \.fw-rt-file::before \{[^}]*background: var\(--nds-text\);\s*opacity: 0\.05;/)
    expect(css).toMatch(/\.dark \.fw-cp \.fw-rt-file::before \{\s*opacity: 0\.07;\s*\}/)
    expect(css).toMatch(/\.fw-cp \.fw-rt-ftag \{\s*inline-size: 38px;\s*min-inline-size: 38px;\s*block-size: 44px;/)
    expect(css).toMatch(/\.fw-cp \.fw-rt-ftag\.is-danger \{\s*background: var\(--nds-signal-red\);\s*color: var\(--nds-white\);\s*\}/)
    expect(css).toMatch(/\.fw-cp \.fw-rt-ftag\.is-success \{\s*background: var\(--nds-green-700\);\s*color: var\(--nds-white\);\s*\}/)
    expect(css).toMatch(/\.fw-cp \.fw-rt-ftag\.is-info \{\s*background: var\(--nds-blue-600\);\s*color: var\(--nds-white\);\s*\}/)
  })
})

// The approved look of every head of a chat (P0-B1): ONE row of two lines, at most 72 px high. In the panel, 400 px wide, a title has about 100 px beside the
// buttons, so a name that may go on below makes four or five lines of it. The browser flow measures it (tests/golden-flow/th8-dock.ts); this says it at once.
describe('the head of a chat is ONE row of two lines, whatever the name (P0-B1)', () => {
  const lib = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  /** Every rule for this class in these stylesheets, with the @media or @container it stands in. */
  const rulesOf = (name: string, files: readonly string[]) =>
    files.flatMap((file) => {
      const found: { at: string; selector: string; body: string }[] = []
      let at = ''
      for (const [, open, body, close] of lib(file).matchAll(/([^{}]+)\{(?:([^{}]*)\})?|(\})/g)) {
        if (close) at = ''
        else if (body === undefined) at = open!.trim()
        else if (new RegExp(`\\.${name}(?![\\w-])[^,]*(?:,|$)`).test(open!)) found.push({ at, selector: open!.trim(), body: body.trim() })
      }
      return found
    })
  const CUT = /overflow: hidden;\s*text-overflow: ellipsis;(?:[^}]*)white-space: nowrap;/

  it('in the panel: the title and the line under it are one line each, on a phone too; a mouse shows the whole of it, a press opens the chat’s info', () => {
    for (const name of ['fw-cp-htitle', 'fw-cp-hsub']) {
      const rules = rulesOf(name, ['chat-panel/chat-panel.css', 'chat-panel/bridge/bridge.css', 'chat-panel/profile/profile.css', 'record-thread/head/head.css'])
      expect(rules.some((rule) => rule.at === '' && CUT.test(rule.body)), name).toBe(true)
      // Only the chat with the floor reads its customer and order on two lines (four in a very narrow panel), never more.
      for (const rule of rules.filter((one) => /white-space: normal|line-clamp|overflow: visible|overflow-wrap/.test(one.body))) {
        expect(rule.selector, name).toContain('.is-bridge')
        expect(Number(rule.body.match(/-webkit-line-clamp: (\d)/)?.[1]), `${name} ${rule.at}`).toBeLessThanOrEqual(rule.at === '' ? 2 : 4)
      }
    }
  })
  it('in a narrow head the picture goes and the number stands whole; "2 new · Show" never takes its room', () => {
    // "All of" has two buttons more, so there the picture goes earlier (a wider head than the others').
    const sheet = readFileSync(new URL('../../chat-panel/chat-panel.css', import.meta.url), 'utf8')
    const gone = (selector: string) => Number(sheet.match(new RegExp(`@container \\(max-width: (\\d+)px\\) \\{\\s*${selector.replaceAll('.', '\\.')} \\{ display: none; \\}`))?.[1] ?? 0)
    expect(gone('.fw-cp-head.is-chat .fw-cp-hpic')).toBeGreaterThanOrEqual(379)
    expect(gone('.fw-aoc-head .fw-cp-head .fw-cp-hpic')).toBeGreaterThan(gone('.fw-cp-head.is-chat .fw-cp-hpic'))
    const feed = readFileSync(new URL('../../../areas/_shared/record-thread/all-of-customer/all-of-customer.css', import.meta.url), 'utf8')
    expect(feed).toMatch(/@container \(max-width: 619px\) \{\s*\.fw-cp-head\.is-chat > \.fw-aoc-news \{\s*position: absolute;/)
  })
  it('the thread’s own head and the head of the chat’s info: the same; only on a phone, where they stand alone, a name goes on below', () => {
    for (const [name, file] of [['fw-rth-title-words', 'record-thread/head/head.css'], ['fw-rth-line', 'record-thread/head/head.css'], ['fw-cpp-head-title', 'chat-panel/profile/profile.css']] as const) {
      const rules = rulesOf(name, [file])
      expect(rules.some((rule) => rule.at === '' && /overflow: hidden;/.test(rule.body) && /white-space: nowrap;/.test(rule.body)), name).toBe(true)
      for (const rule of rules.filter((one) => /white-space: normal|flex-wrap: wrap/.test(one.body))) expect(rule.at, name).toBe('@media (max-width: 719px)')
    }
  })
})

// owr-s1-11 (look r6 r7): in the panel Reply · the bin · the arrow sit BESIDE the bubble (after others', before mine), and the bubble leaves the room.
// Everywhere else they stand in the bubble's top-right corner (W-060), and its first line leaves the corner free. Over no words, in both.
describe('the message tools (card.css): beside the bubble in the panel, in its corner elsewhere', () => {
  const css = readFileSync(new URL('../card/card.css', import.meta.url), 'utf8')
  it('in the panel: beside, centred; mine on the other side; the bubble keeps the room; on touch they are not there', () => {
    expect(css).toMatch(/\.fw-cp \.fw-rt-tools \{\s*top: 50%;\s*bottom: auto;\s*inset-inline-start: 100%;\s*inset-inline-end: auto;[^}]*margin-block-start: -12px;[^}]*padding-inline-start: 6px;\s*background: none;\s*\}/)
    expect(css).toMatch(/\.fw-cp \.fw-rt-bub\.is-mine \.fw-rt-tools \{\s*inset-inline-start: auto;\s*inset-inline-end: 100%;\s*padding-inline-start: 0;\s*padding-inline-end: 6px;\s*\}/)
    expect(css).toContain('.fw-cp .fw-rt-msg.is-others .fw-rt-bub {\n  max-width: min(var(--L, 100%) - 106px, max(var(--L, 100%) * 0.65, 340px));')
    expect(css).toContain('.fw-cp .fw-rt-msg.is-mine .fw-rt-bub {\n  max-width: min(var(--L, 100%) - 70px, max(var(--L, 100%) * 0.65, 340px));')
    // A tablet with a keyboard: with the focus on them they come into the bubble's corner, never outside the chat.
    expect(css).toMatch(/@media \(hover: none\) \{\s*\.fw-cp \.fw-rt-msg \.fw-rt-bub \.fw-rt-tools:has\(:focus-visible, \[aria-expanded='true'\]\) \{\s*top: 2px;/)
    // On a touch screen they are gone from there: the bubble takes their room and still ends before the edge.
    expect(css).toMatch(/@media \(hover: none\) \{\s*\.fw-cp \.fw-rt-msg\.is-others \.fw-rt-bub \{\s*max-width: min\(100%, max\(var\(--L, 100%\) \* 0\.65, 340px\)\);/)
  })
  it('elsewhere: in the top-right corner, and the first line keeps that corner free before the mouse comes', () => {
    expect(css).toMatch(/\n\.fw-rt-tools \{\s*position: absolute;\s*top: 2px;\s*inset-inline-end: 2px;/)
    const corner = css.slice(css.indexOf('--fw-rt-corner: 21px;'), css.indexOf('.fw-cp .fw-rt-bub {'))
    expect(corner).toMatch(/> \.fw-rt-quick\)\) \{\s*--fw-rt-corner: 45px;/)
    expect(corner).toMatch(/> \.fw-rt-quick ~ \.fw-rt-quick\)\) \{\s*--fw-rt-corner: 69px;/)
    // Whatever stands first: a name, a correction, a line, a quote's name, a file's name, a voice's length, or the words.
    for (const first of ['name', 'corr', 'about', 'bline', 'erased', 'deleted', 'waud', 'quote-name', 'file-name', 'held-file', 'voice-sec', 'body']) expect(corner, first).toContain(`.fw-rt-${first}`)
    expect(css).toMatch(/\.fw-cp \.fw-rt-bub \{\s*--fw-rt-corner: 0px;\s*\}/)
    expect(corner).not.toContain(':hover')
  })
  it('a name is read whole: it goes on below, and never ends in dots', () => {
    for (const name of ['who', 'org']) expect(css.match(new RegExp(`\\n\\.fw-rt-name-${name} \\{([^}]*)\\}`))?.[1]).toMatch(/overflow-wrap: anywhere;/)
    expect(css.slice(css.indexOf('.fw-rt-name {'), css.indexOf('.fw-rt-body {'))).not.toMatch(/ellipsis|nowrap/)
  })
})

// ---- owr-s1-14 (look r26; prototype chat.js:121 the head's Search `aria-pressed="${!!c.find}"`, app.js:113 `chatFindOpen` toggles) ----
describe('owr-s1-14 — the office chat searches with the SAME chat search as the portal', () => {
  const SEARCH = { open: false, query: '', state: 'idle' as const, hits: [], total: 0, words: [] }
  it('with the panel’s search: ONE Search button (the panel head’s), not the old inline bar’s; pressed while the search shows', () => {
    const html = inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null, search: SEARCH }) }), place({ onFind: () => undefined }))
    expect(html.match(/aria-label="Search in this chat"/g)).toHaveLength(1)
    expect(html).not.toContain('aria-label="Search in the thread"')
    const searchTag = (markup: string) => markup.match(/<button[^>]*aria-label="Search in this chat"[^>]*>/)?.[0] ?? ''
    expect(searchTag(html)).toContain('aria-pressed="false"')
    expect(searchTag(html)).toContain('aria-keyshortcuts="/"')
    const finding = inPanel(createElement(RecordThreadHead, { model: demoHead({ width: null, search: SEARCH }) }), place({ onFind: () => undefined, finding: true }))
    expect(searchTag(finding)).toContain('aria-pressed="true"')
    // The order stays: back · title · Search · ⋮ · Open the order · close.
    const order = ['Back to the chats', 'fw-cp-htitle', 'Search in this chat', 'fw-rth-menu', 'Open the order', 'Close the chat'].map((bit) => html.indexOf(bit))
    expect(order.every((value) => value > -1), JSON.stringify(order)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })
  it('the wiring: the office panel gives its find view; "/" in the thread opens it; a second press goes back to the chat', () => {
    const panel = readFileSync(new URL('../../chat-panel/view/ChatPanel.tsx', import.meta.url), 'utf8')
    expect(panel).toContain('onFind: SEARCH_BUILT ? nav.openFind : null,')
    expect(panel).toContain("finding: view.kind === 'find',")
    expect(panel).not.toContain("door !== 'office' ? nav.openFind")
    expect(readFileSync(new URL('../RecordThread.tsx', import.meta.url), 'utf8')).toContain('const slash = place?.onFind ?? actions.onSlash')
    expect(readFileSync(new URL('./view/PanelHead.tsx', import.meta.url), 'utf8')).toContain('onClick={(place.finding ? place.onBack : null) ?? place.onFind}')
    expect(readFileSync(new URL('./view/RecordThreadHead.tsx', import.meta.url), 'utf8')).toContain('{model.search && !panelPlace.onFind && (')
  })
})

// owr-s1-28 (the lead, 12-02): the panel's feed draws no record steps (owr-s1-14), and the design's chat head has no Show (prototype
// chat.js:123: back · the chat info · Search in this chat · Open the order · Close the chat) — so the panel's ⋮ offers no "Changes".
describe('owr-s1-28: no "Changes" in the panel', () => {
  const views = (rows: ReturnType<typeof menuRows>) => rows.flatMap((row) => (row.kind === 'view' ? [row.view] : []))
  it('panelViews drops Changes and keeps the rest in their order', () => {
    expect(panelViews(['all', 'shared', 'notes', 'changes'])).toEqual(['all', 'shared', 'notes'])
    expect(panelViews(['all'])).toEqual(['all'])
  })
  it('All and Changes only: the panel ⋮ has no Show rows at all (never a lone All); outside the panel both stay', () => {
    const head = demoHead({ width: null, views: ['all', 'changes'] })
    expect(views(menuRows({ ...head, views: panelViews(head.views) }))).toEqual([])
    expect(views(menuRows(head))).toEqual(['all', 'changes'])
  })
  it('the head builds its ⋮ from panelViews inside the panel only', () => {
    const source = readFileSync(new URL('./view/RecordThreadHead.tsx', import.meta.url), 'utf8')
    // session 5 N23: in a chat with the floor "Close the chat" stands in the head, so the ⋮ does not offer it twice.
    expect(source).toContain('const rowsModel = panelPlace ? { ...model, views: panelViews(model.views), ...(chatDoor ? { canManage: false } : {}) } : model')
    expect(source).toContain('drawnRows(menuRows(rowsModel))')
  })
})
