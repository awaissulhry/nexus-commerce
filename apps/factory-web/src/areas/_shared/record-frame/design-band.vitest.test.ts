import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { RecordFrame } from './RecordFrame'

/**
 * owb-of-lm20 (LOOK MATCH; prototype ui.js bandHTML, rec.js orderBand, base.css .band/.bandrow) — the design band: ONE row that wraps,
 * Back · picture · title · the record's plain words · chips · Chat · People · the ONE main button LAST; no ⋯, no "+N", no Live, no
 * Print in it (the page places them). Without `design` every other record keeps today's band.
 */

const band = {
  back: createElement('a', { href: '/w/demo/sales/orders' }, 'Orders'),
  title: 'SO-2026-0101 · Race suits',
  ref: 'Brand Alpha S.r.l.',
  status: createElement('span', null, 'Confirmed'),
  meta: createElement('span', null, 'Late'),
  primary: createElement('button', { type: 'button' }, 'Print and start the work…'),
  people: createElement('button', { type: 'button' }, '4 people'),
  more: [{ id: 'cancel', label: 'Cancel the order…' }],
}
// owr-b-3 (F1, W12, pin moved): the order page passes `doorsOnPage` (its ⋯ items, Print and Live on its Overview) and `chatInBand`.
const page = (design: boolean) => render(createElement(RecordFrame, { recordType: 'SalesOrder', personId: 'u1', band: { ...band, ...(design ? { design: true, doorsOnPage: true, chatInBand: true } : {}) }, thread: createElement('div', null, 'messages'), threadLabel: 'The order’s thread', children: createElement('p', null, 'The body') }))

describe('owb-of-lm20: the design band', () => {
  it('one row: Back · title · the customer · the chips · Chat · People · the main button LAST', () => {
    const html = page(true)
    expect(html).toContain('class="fw-rcf-dband"')
    const text = textOf(html)
    const at = ['Orders', 'SO-2026-0101 · Race suits', 'Brand Alpha S.r.l.', 'Confirmed', 'Late', 'Chat', '4 people', 'Print and start the work…'].map((part) => text.indexOf(part))
    expect(at.every((index) => index >= 0), at.join(',')).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })
  it('the order page (`doorsOnPage`): no ⋯ menu, no fold, no shell Live or Print in it; without `design` today\'s band (the ⋯ is there)', () => {
    const html = page(true)
    expect(html).not.toContain('Cancel the order…')
    expect(html).not.toContain('aria-haspopup="menu"') // owr-b-3 (pin moved): no ⋯ although the page passes `more`
    expect(html).not.toContain('fw-rcf-meta-fold')
    expect(html).not.toContain('fw-rcf-live')
    expect(html).not.toContain('nds-detailhdr')
    expect(page(false)).toContain('nds-detailhdr')
  })
  it('the frame hands the page the Keyboard window (openKeys); the CSS wraps the row and keeps the title whole', () => {
    const frame = readFileSync(new URL('./RecordFrame.tsx', import.meta.url), 'utf8')
    expect(frame).toContain('openKeys /* owb-of-lm20 */')
    const css = readFileSync(new URL('./record-frame.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-rcf-dband \{ display: flex; flex-wrap: wrap;/)
    expect(css).toMatch(/\.fw-rcf-dacts \{ margin-left: auto;/)
    expect(css).toMatch(/\.fw-rcf-dtitle \{[^}]*max-width: 100%;/)
  })
  // owr-b-35 (35.b1; S2 look round 7 BAND-b): "the title of a page is never cut: … its buttons go to a second row" (prototype v2.css:951-952)
  // with the title as the design's last rule draws it (v2.css:966 `.bandrow h1{min-width:0;flex:0 0 auto;max-width:100%}`, the Owner's
  // 26 Nov alignment: its own width, no empty gap) — never 952's 26ch, which 966 replaced; the band and its acts wrap (row gap 6).
  it('owr-b-35: the title takes its own width and never gives way (flex 0 0 auto, no 26ch gap); the band and the acts wrap', () => {
    const css = readFileSync(new URL('./record-frame.css', import.meta.url), 'utf8')
    const rule = (name: string): string => css.match(new RegExp(`\\.${name} \\{([^}]*)\\}`))?.[1] ?? ''
    expect(rule('fw-rcf-dtitle')).toContain('flex: 0 0 auto; min-width: 0; max-width: 100%;')
    expect(rule('fw-rcf-dtitle')).not.toContain('26ch')
    expect(rule('fw-rcf-dband')).toContain('flex-wrap: wrap;')
    expect(rule('fw-rcf-dband')).toContain('row-gap: var(--nds-space-6);')
    expect(rule('fw-rcf-dacts')).toContain('flex-wrap: wrap;')
    expect(rule('fw-rcf-dacts')).toContain('margin-left: auto;')
  })
  it('owr-b-12 (12.1): the office band is 48 px high and its title 15 px, bold, near-black (prototype base.css:115, :118, :58)', () => {
    const css = readFileSync(new URL('./record-frame.css', import.meta.url), 'utf8')
    const rule = (name: string): string => css.match(new RegExp(`\\.${name} \\{([^}]*)\\}`))?.[1] ?? ''
    expect(rule('fw-rcf-dband')).toContain('min-height: 48px;')
    expect(rule('fw-rcf-dband')).not.toContain('60px')
    expect(rule('fw-rcf-dtitle')).toContain('font-size: var(--nds-font-size-md);') // 15 px
    expect(rule('fw-rcf-dtitle')).toContain('font-weight: var(--nds-font-weight-bold);') // 700
    expect(rule('fw-rcf-dtitle')).toContain('color: var(--nds-text);') // near-black, not grey-700 (--nds-text-strong)
    expect(rule('fw-rcf-dtitle')).not.toContain('--nds-font-size-lg')
  })
  // owr-b-26 (the lead's measure 2026-11-30 20:5x): the band's parts at the design's sizes on every band (prototype base.css:119, :123,
  // :131/:136/:138 + :48 d-standard, v2.css:78-79, :97, :893).
  it('owr-b-26 + N17: ref 13 px · back 13 px + a 16 px chevron · buttons ONE height 34 (the main 13.5 px; no shadow: tokens only) · icons 16 · phone 36 · flags 21 high, 11.5 px, bold', () => {
    const css = readFileSync(new URL('./record-frame.css', import.meta.url), 'utf8')
    const rule = (selector: string): string => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? ''
    expect(rule('.fw-rcf-dref')).toContain('font-size: var(--nds-font-size-base);') // 13 px
    expect(rule('.fw-rcf-dback')).toContain('font-size: var(--nds-font-size-base);')
    expect(rule('.fw-rcf-dback')).toContain('gap: 4px;')
    expect(rule('.fw-rcf-dband .fw-rcf-dback svg')).toBe(' width: 16px; height: 16px; ')
    // N17 (2026-12-17; prototype v2.css:970-971 "ONE height (before: the main button 34, the others 30)")
    expect(rule('.fw-rcf-dband .fw-rcf-dacts .nds-btn')).toBe(' height: 34px; padding: 0 11px; font-size: var(--nds-font-size-sm-plus); ')
    expect(rule('.fw-rcf-dband .fw-rcf-dacts .nds-btn.primary')).toBe(' height: 34px; padding: 0 16px; font-size: var(--nds-font-size-base-plus); ')
    expect(rule('.fw-rcf-dband .fw-rcf-dacts .nds-btn svg')).toBe(' width: 16px; height: 16px; ')
    const phone = css.slice(css.lastIndexOf('@media (max-width: 719px)'))
    expect(phone).toContain('.fw-rcf-dband .fw-rcf-dacts .nds-btn, .fw-rcf-dband .fw-rcf-dacts .nds-btn.primary { height: 36px; }')
    const chip = readFileSync(new URL('./band-chip.css', import.meta.url), 'utf8')
    for (const part of ['min-height: 21px;', 'padding: 0 8px;', 'font-size: var(--nds-font-size-xs-plus);', 'font-weight: var(--nds-font-weight-bold);', 'gap: 4px;']) expect(chip, part).toContain(part)
    expect(chip).toContain(':is(.is-emerald, .is-red, .is-blue, .is-yellow, .is-slate, .is-violet) svg { width: 12px; height: 12px; }')
    expect(chip).not.toMatch(/#[0-9a-f]{3,6}\b/i) // tokens only
  })
})

// owr-b-33 (33.3; the Owner 2026-11-28: the sub-sidebar is ONE button beside the heading, never a docked column): on a phone the subheader's
// toggle sits in the record band's FIRST row only, so the other rows take the full width (S4 SP-3: 5 rows → the design's 3).
describe('owr-b-33 — the phone record band: the sub-sidebar button in the first row only, never a 48 px column', () => {
  it('the shell takes the toggle out of the flex row on a phone (absolute, top left, no rule) when a record band claims the subheader', () => {
    // N17 (2026-12-17): the rule is shared by both doors — lib/band/band-row.css
    const shell = readFileSync(new URL('../../../lib/band/band-row.css', import.meta.url), 'utf8')
    const phone = shell.slice(shell.lastIndexOf('@media (max-width: 719px)'))
    expect(phone).toContain('html :is(.fw-office-subheader, .fw-pband) .nds-workspace-subheader:has(.nds-detailhdr.dense, .fw-rcf-dband) > .nds-workspace-subheader-toggle {')
    for (const part of ['position: absolute;', 'inset-block-start: 0;', 'inset-inline-start: 0;', 'width: var(--nds-secondary-nav-toggle-w);', 'border-right: 0;']) expect(phone, part).toContain(part)
  })
  it('the band\'s first row starts after the button: 12 padding + 26 + the 10 gap = 48 (owr-b-38)', () => {
    const css = readFileSync(new URL('./record-frame.css', import.meta.url), 'utf8')
    const phone = css.slice(css.lastIndexOf('@media (max-width: 719px)'))
    expect(phone).toContain(".fw-office-subheader .fw-band-slot .fw-rcf-dband::before { content: ''; flex: 0 0 26px; }")
  })
  // owr-b-38 (F1 § S4): the design's phone band (prototype css/v2.css:396 `.bandrow{padding:8px 12px;gap:6px 10px}`): 12 px sides, 10 px
  // between the parts, after (so over) the band's own 16 px sides and 12 px gap; the rows stay 6 apart.
  it('on a phone the band has the design\'s 12 px sides and 10 px gap (owr-b-38)', () => {
    const css = readFileSync(new URL('./record-frame.css', import.meta.url), 'utf8')
    const phone = css.slice(css.lastIndexOf('@media (max-width: 719px)'))
    const rule = '.fw-rcf-dband { padding-inline: var(--nds-space-12); column-gap: var(--nds-space-10); }'
    expect(phone).toContain(rule)
    expect(css.indexOf(rule)).toBeGreaterThan(css.indexOf('.fw-rcf-dband { display: flex;'))
    expect(css.slice(css.indexOf('.fw-rcf-dband { display: flex;')).split('\n')[0]).toContain('row-gap: var(--nds-space-6);')
  })
})

describe('owb-of-lm20: the band\'s former doors stay on the page', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  // owr-s2-25 (pins moved; the Owner 2026-11-30, research owr-b-print-research.md A3, A4, K2): the Order facts head holds no Print and no
  // Keyboard line any more (prototype rec.js:117: Restrict on the floor and the ⓘ only); key hints live in ONE ⓘ, the window behind `?`.
  const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
  it('the order page: Change… (the facts\' own acts) in Order facts, Live in Where it is now; Print and the Keyboard line gone', () => {
    expect(read('../../sales/orders/record/view/OrderRecordView.tsx')).toContain("{ live: shellSlot.status, more: factsMenu, moreLabel: f('tb.factsMenu'), label: f('tb.change') }") // pin moved: the page has ONE ⋯, in its band; Order facts has "Change…" for the facts alone
    expect(read('../../sales/orders/record/view/OrderRecordView.tsx')).not.toContain('shellSlot.actions')
    const doors = code('../../sales/orders/record/band/view/BandDoors.tsx')
    expect(doors).not.toMatch(/print|keyboard|openKeys|lm\.band\.keys/i)
    expect(doors).toContain("<Menu align=\"right\" label={<>{doors?.label ?? f('lm.band.more')} <ChevronDown size={14} aria-hidden /></>} items={items}")
    // owr-s2-16 (pin moved): the Order facts head is the design's — Restrict on the floor, then the band's former doors, then its ⓘ.
    const facts = read('../../sales/orders/record/view/overview/FactsCard.tsx')
    expect(facts.indexOf('<RestrictDoor ')).toBeGreaterThan(-1)
    expect(facts.indexOf('<BandDoorsRow />')).toBeGreaterThan(facts.indexOf('<RestrictDoor '))
    expect(facts.indexOf("<CardInfo title={t('overview.facts.title')}>")).toBeGreaterThan(facts.indexOf('<BandDoorsRow />'))
    expect(read('../../sales/orders/record/view/overview/WhereCard.tsx')).toContain('<BandLive />')
  })
  // owr-s2-27b (pin moved, was "Order facts holds only its ⓘ"): the Draft/Sent page's band acts go where the confirmed page's go (Order
  // facts' More ▾, owb-of-lm20) — the page gives ONE: a SENT order's "Make style draft…" (its only door; the Owner's D12 rule), for who may
  // make one; a Draft gives none, so its Order facts still hold only the ⓘ. Still no Print and no Keyboard line (owr-s2-25).
  it('the Draft/Sent page: the design band; Order facts holds its ⓘ and More ▾ only for the act the page gives (no Print, no Keyboard line), Live in Where it is now', () => {
    // owr-b-3 (pin moved): `doorsOnPage` — the design band draws none of those doors itself.
    const draft = read('../../sales/orders/draft/view/OfficeDraftView.tsx')
    // owr-b-73 (END RUN 10 row 8; pin moved): owr-s2-f1 (#2624) adds the Draft / Sent band flags as the band's meta after `ref`.
    expect(draft).toContain('...(model.picture ? { design: true, doorsOnPage: true, chatInBand: true, ref: model.customer?.name, ...(bandTags.length > 0 ? { meta: <BandTags tags={bandTags} /> } : {}) }')
    expect(draft).toContain("<BandDoorsContext.Provider value={{ live: shellSlot.status, more: bandMore, moreLabel: to('record.more') }}>")
    // Session 2 PR 2 (pin moved on purpose): a DRAFT has it too (its card under the old lines table is gone with the table).
    expect(draft).toContain("...(model.mayStyles ? [{ id: 'style-draft', label: f('owr.styleDraft.make'), onSelect: () => actions?.style?.onOpen?.() }] : []),")
    // N15 (owner round 2026-12-17, Session 3; pin moved): + the reader's own "Mark as not read".
    expect(draft).toContain("...(model.page?.mark ? [{ id: 'mark', ")
    const overview = read('../../sales/orders/draft/view/DraftOverview.tsx')
    expect(overview).toContain("<BandDoorsRow />\n              <CardInfo title={f('lm.draft.facts')}>{f('owr.info.facts')}</CardInfo>")
    expect(code('../../sales/orders/draft/view/DraftOverview.tsx')).not.toMatch(/Print|Keyboard/)
    expect(overview).toContain('aside={<BandLive />')
  })
})

describe('owb-of-lm20: a section title is never cut either', () => {
  it('the marked head wraps its buttons to a second line; the title wraps, no ellipsis', () => {
    const css = readFileSync(new URL('../../../lib/record-sections/record-sections.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-pt-head.is-marked { align-items: center; flex-wrap: wrap; }')
    expect(css).toContain('.fw-pt-head-t.is-marked .fw-pt-h2 { min-width: 0; overflow-wrap: anywhere; }')
    expect(css).not.toMatch(/\.fw-pt-head-t\.is-marked \.fw-pt-h2 \{[^}]*ellipsis/)
    // owb-of-lm25 (pin moved): the buttons' side stays at the title's right while it fits and wraps under it from the left (prototype .s2h); the ⓘ is the head's own corner part (lib/record-sections pins it)
    expect(css).toContain('.fw-pt-head.is-marked .fw-pt-head-r { flex: 0 1 auto; justify-content: flex-start; margin-left: 0; }')
  })
})

// owr-b-32 (32.7; S4 look round 4 SP-3 phone): on a phone the band's acts are ONE wrapping row of buttons side by side at their own width
// (prototype v2.css:893 `.band .acts{flex-wrap:wrap;justify-content:flex-start;width:100%}`); a page's group of band buttons (product.css
// `.fw-pd-bandacts`, grown to the band's width) no longer stretches each button across its line.
describe('owr-b-32 32.7 — the band’s buttons on a phone wrap side by side', () => {
  const css = readFileSync(new URL('./record-frame.css', import.meta.url), 'utf8')
  const phone = css.slice(css.lastIndexOf('@media (max-width: 719px)'))

  it('why: the product page grows its group of band buttons to the band’s width on a phone (S4’s page rule, kept)', () => {
    const product = readFileSync(new URL('../../products/styles/record/product.css', import.meta.url), 'utf8')
    expect(product).toContain('.fw-rcf-primary:has(> .fw-pd-bandacts) { flex: 1 1 100%; min-width: 0; }')
    expect(product).toContain('.fw-pd-bandacts > * { flex: 1 1 auto; justify-content: center; }')
  })

  it('the frame’s phone rules: the main slot and a page’s plain group of buttons draw no box; a band button keeps its own width', () => {
    expect(phone).toContain('.fw-rcf-dband:not(.is-thread) .fw-rcf-dacts > .fw-rcf-primary,\n  .fw-rcf-dband:not(.is-thread) .fw-rcf-primary > span:not(.nds-tooltip):has(> :is(.nds-btn, .nds-tooltip)) { display: contents; }')
    expect(phone).toContain('.fw-rcf-dband .fw-rcf-dacts :is(.nds-btn, .nds-tooltip) { flex: 0 1 auto; }')
    // heavier than the page's rules (0,4,0 and 0,5,1 over 0,2,0; 0,3,0 over 0,1,0), so the order the sheets load in does not matter
    expect(phone.indexOf('{ flex: 0 1 auto; }')).toBeGreaterThan(-1)
  })

  it('kept: the acts row itself (S3’s pins), the phone’s 36 px buttons, and the main slot waits while the conversation is open', () => {
    expect(phone).toContain('.fw-rcf-dacts { width: 100%; margin-left: 0; justify-content: flex-start; }')
    expect(phone).toContain('.fw-rcf-dband .fw-rcf-dacts .nds-btn, .fw-rcf-dband .fw-rcf-dacts .nds-btn.primary { height: 36px; }')
    expect(phone).toContain('.fw-rcf-dband.is-thread .fw-rcf-primary, .fw-rcf-dband.is-thread .fw-rcf-people { display: none; }')
    expect(phone.indexOf('.fw-rcf-dband.is-thread .fw-rcf-primary')).toBeLessThan(phone.indexOf('.fw-rcf-dband:not(.is-thread) .fw-rcf-dacts > .fw-rcf-primary'))
  })
})

// owr-b-39 (S2 look round 8 BAND-b; lead d3's GO): the design's band follows the page column's OWN room as well as the window — each
// narrow-band rule has a twin `@container main (max-width:653px)` (prototype css/v2.css:893, :399; `.app-main{container:main}`
// base.css:98). Ours: `fw-band` on the band's slot (and the page's band row without one), its twin block = the phone block's band rules.
describe('owr-b-39 — the band goes narrow by its own room too (the design\'s container twin)', () => {
  const css = readFileSync(new URL('./record-frame.css', import.meta.url), 'utf8')
  const phone = css.slice(css.lastIndexOf('@media (max-width: 719px) {'), css.indexOf('\n}', css.lastIndexOf('@media (max-width: 719px) {')))
  const twin = css.slice(css.indexOf('@container fw-band (max-width: 653px) {'), css.indexOf('\n}', css.indexOf('@container fw-band (max-width: 653px) {')))
  const rulesOf = (block: string) => block.split('\n').slice(1).filter((line) => line.trim() && !line.trim().startsWith('/*') && !line.startsWith('     ')).map((line) => line.trim())
  it('the container sits on what HOLDS the band (a container never styles itself): the shell\'s slot and the page\'s band row', () => {
    expect(css).toContain('.fw-band-slot, .fw-rcf-band { container: fw-band / inline-size; }')
    // the band is drawn into one of the two (RecordFrame.tsx: the slot's portal, else `<div className="fw-rcf-band">`)
    const frame = readFileSync(new URL('./RecordFrame.tsx', import.meta.url), 'utf8')
    expect(frame).toContain('{slot.element ? createPortal(header, slot.element) : <div className="fw-rcf-band">{header}</div>}')
  })
  it('the twin holds the phone block\'s band rules, line for line, at 653 px; the window-only parts stay out of it', () => {
    expect(twin).not.toBe('')
    const narrow = rulesOf(twin)
    expect(narrow).toEqual([
      '.fw-rcf-dref { display: none; }',
      '.fw-rcf-dacts { width: 100%; margin-left: 0; justify-content: flex-start; }',
      '.fw-rcf-dband { padding-inline: var(--nds-space-12); column-gap: var(--nds-space-10); }',
      '.fw-rcf-dband .fw-rcf-dacts .nds-btn, .fw-rcf-dband .fw-rcf-dacts .nds-btn.primary { height: 36px; }',
      '.fw-rcf-dband:not(.is-thread) .fw-rcf-dacts > .fw-rcf-primary,',
      '.fw-rcf-dband:not(.is-thread) .fw-rcf-primary > span:not(.nds-tooltip):has(> :is(.nds-btn, .nds-tooltip)) { display: contents; }',
      '.fw-rcf-dband .fw-rcf-dacts :is(.nds-btn, .nds-tooltip) { flex: 0 1 auto; }',
    ])
    const windowRules = rulesOf(phone)
    for (const rule of narrow) expect(windowRules, rule).toContain(rule)
    // the shell moves the sub-sidebar button by the WINDOW (office-shell.css), and PL4's full-screen conversation is a window state
    expect(twin).not.toContain('::before')
    expect(twin).not.toContain('.fw-rcf-dband.is-thread .fw-rcf-primary')
    expect(windowRules).toContain(".fw-office-subheader .fw-band-slot .fw-rcf-dband::before { content: ''; flex: 0 0 26px; }")
  })
})
