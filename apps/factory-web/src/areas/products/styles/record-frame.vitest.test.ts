import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createElement, type ComponentType } from 'react'
import { render, renderView, textOf } from '../../../lib/record-thread/parts/testing'
import { BRAND_ALPHA, BRAND_BETA } from '../../../lib/testing/two-brands'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { ChatPanelContext } from '../../../lib/record-frame/chat-panel'
import { PANEL } from '../../_shared/record-frame/band-testing' // owr-s4-24: the office chat panel as S1's panel provides it
import { demoStyle, PRIVATE_LABEL_BRAND, recordModel, StyleDesign } from './demo/fixtures'
import { isWideTab, issueHash, issueTab, MERGED_TABS, STRIP_TABS, STYLE_TABS, tabOf, tabsFor, VARIANTS_ANCHOR, type StyleTab } from './model'
import type { StyleRecordViewModel } from './record/record-model'
import { designScreen } from './record/fixtures'

/**
 * B-TH-261 — the style on RecordFrame (O-PRD-STY; the rule of picture 38, the tabs of picture 39 / 08-tabs.tsv): the band in the area
 * row with ONE pill, ONE thread docked beside the nine tabs (Overview and Colourways & sizes merged, Files & patterns is Patterns,
 * Activity gone), Activity's tools in the thread's "⋯" (R-ACT), one notice, the old addresses (R-8), the page's keys in the band's
 * ONE Keyboard line, "Made from INQ-…", and the brand wall: a private-label style's thread is its brand's only, our own collection's
 * notes only.
 */

const view = designScreen.view as ComponentType<{ model: unknown }>
const draw = (id: string, locale: 'it' | 'en' = 'en') => renderView(view, designScreen.cases.find((item) => item.id === id)!.model, locale)
const drawModel = (model: StyleRecordViewModel, locale: 'it' | 'en' = 'en') => renderView(StyleDesign, model, locale)
const dockOf = (html: string) => textOf(html.slice(html.indexOf('class="fw-rcf-dock"')))
// The band (not portaled on the server: in the frame's band row) up to the frame's grid (`fw-rcf` or `fw-rcf has-thread`). owr-s4-6
// (W12): the frame's DESIGN band (`fw-rcf-dband`), no longer today's header.
const bandOf = (html: string) => html.slice(html.indexOf('fw-rcf-dband'), html.search(/class="fw-rcf[ "]/))
// ---- owr-s4-24 (look B-6; plan § 3 D12; prototype prod.js:61-65 prodBand draws no Chat): the page in the office, where the ONE chat
// panel (the top bar's Chat) holds the record's conversation — S1's panel provides its context to every reader of threads. There the
// frame draws no dock: the thread waits in its holder (`fw-rcf-held`) until the panel shows this record, then it is portaled there.
const inOffice = (id: string, locale: 'it' | 'en' = 'en') =>
  render(createElement(ChatPanelContext.Provider, { value: PANEL }, createElement(view, { model: designScreen.cases.find((item) => item.id === id)!.model })), locale)
const heldOf = (html: string) => textOf(html.slice(html.indexOf('class="fw-rcf-held"')))
// ---- end owr-s4-24

describe('the style on RecordFrame', () => {
  // owb-pd4 (step 4.2): the tab `routing` is named "Route" (design word table: "The product tab that holds the route").
  // owb-pd-lm2 (look match A3): "Materials", as the prototype's tab.
  it('six tabs: Product · Sizes · How it is made · Papers · Cost · Versions; the parts of the two joined ones keep their address', () => {
    expect(STRIP_TABS).toEqual(['overview', 'sizes', 'made', 'papers', 'cost', 'versions'])
    expect(STYLE_TABS).toEqual(['overview', 'sizes', 'made', 'papers', 'bom', 'routing', 'cost', 'techpack', 'compliance', 'patterns', 'versions'])
    const text = textOf(draw('thread-docked'))
    let at = -1
    for (const tab of ['Product', 'Sizes', 'How it is made', 'Papers', 'Cost', 'Versions']) {
      const next = text.indexOf(tab, at + 1)
      expect(next, tab).toBeGreaterThan(at)
      at = next
    }
    const html = draw('thread-docked')
    for (const gone of ['tab=variants', 'tab=files', 'tab=activity']) expect(html, gone).not.toContain(gone)
    const body = textOf(html.slice(0, html.indexOf('class="fw-rcf-dock"')))
    for (const gone of ['Files & patterns', 'Activity']) expect(body, gone).not.toContain(gone)
  })

  it('every old ?tab= keeps working (R-8): variants → Overview & variants, files → Patterns, activity → the overview (the frame opens the thread)', () => {
    // owr-s2-release-too: a quote's "open the style's release" (?tab=release) lands on Versions, where "Release more…" lives
    expect(MERGED_TABS).toEqual({ variants: 'overview', files: 'patterns', activity: 'overview', release: 'versions' })
    expect(tabOf('variants')).toBe('overview')
    expect(tabOf('files')).toBe('patterns')
    expect(tabOf('activity')).toBe('overview')
    for (const tab of STYLE_TABS) expect(tabOf(tab)).toBe(tab)
    for (const odd of ['nope', 'constructor', 'toString', '', null, undefined]) expect(tabOf(odd as string | null | undefined)).toBe('overview')
  })

  it('a tab goes only with its replacement (R-9): Overview & variants holds the identity, the gallery, the range, the colourways and the SKU matrix', () => {
    const html = draw('variants-owner')
    expect(html).toContain(`id="${VARIANTS_ANCHOR}"`)
    const text = textOf(html)
    // owb-pd4 (step 4.3): the release check is the Overview's "Before release"; the colourways sit in its closed "Variants and markets".
    for (const part of ['Add colourway', 'Before release', 'Variants and markets']) expect(text, part).toContain(part)
    // Patterns keeps the pattern files and the pieces (cutting data): it is a tab, not the thread's Files view.
    expect(tabsFor(recordModel('owner').can)).toContain('patterns')
    expect(tabsFor(recordModel('sales').can)).not.toContain('patterns')
  })

  it('a range or colourway problem’s Fix scrolls to the range and colourways on the same tab', () => {
    expect(issueTab({ code: 'NO_SIZE_RANGE' })).toBe('overview')
    expect(issueHash({ code: 'NO_ACTIVE_COLOURWAY' })).toBe(`#${VARIANTS_ANCHOR}`)
    expect(issueHash({ code: 'COLOUR_MISSING' })).toBe('')
    expect(issueTab({ code: 'COLOUR_MISSING' })).toBe('bom')
  })

  it('ONE thread on the page: the docked thread, no Activity tab, no record panels, no second dock', () => {
    const html = draw('thread-docked')
    expect(html.match(/class="fw-rcf-dock"/g)?.length).toBe(1)
    expect(html.match(/class="fw-rt-column[ "]/g)?.length).toBe(1)
    expect(html).toContain('class="fw-rt-column is-docked"')
    expect(html).not.toContain('fw-rp-tabs')
    expect(html).not.toContain('fw-st-dock')
  })

  it('R-ACT: the thread’s "⋯" is reachable on every tab (Activity’s tools moved there)', () => {
    for (const tab of STYLE_TABS) expect(drawModel(recordModel('owner', { tab })), tab).toContain('aria-label="Thread tools"')
  })

  it('the thread takes one third on the wide grids under 1600 px: Overview & variants (the SKU matrix), Sizes, BOM, Cost', () => {
    const wide: StyleTab[] = STYLE_TABS.filter(isWideTab)
    expect(wide).toEqual(['overview', 'sizes', 'made', 'bom', 'cost'])
  })

  // owb-pd-lm2 (look match A3, prototype prodBand): the status chip, the revision chip ("Rev 2 released · Rev 3 draft"), no revision
  // picker and no PPE tag in the band (Versions & changes opens another revision).
  // owr-s4-6 (C4, W12; prototype prod.js:61-65): the design band — ‹ Products · picture · CODE · name · who it is for · chips · Product
  // sheet (PDF) · ONE main; no Live. Its ⋯ stays with the old actions (the Owner, 2026-11-30 08:37: "Keep the ⋯ menu").
  // owr-s4-24 (look B-6; pin moved from "the Thread button" / "Chat stays while the conversation lives in the dock"): S1's panel is in;
  // the page names its record, so its conversation is the office chat panel's (the top bar's Chat) and the band draws NO Chat, as
  // prod.js:61-65 (the band = picture · code · name · who it is for · chips · Product sheet (PDF) · ONE main).
  it('the band sits in the frame: ONE pill (the lifecycle), the revision chip beside it, no Chat (the chat panel holds the conversation), no "?" overlay', () => {
    const html = inOffice('overview-owner')
    expect(html).toContain('fw-rcf-dband')
    expect(html).not.toContain('fw-rcf-hdr')
    const band = bandOf(html)
    expect(band).toContain('class="fw-rcf-dref"')
    expect(textOf(band)).toContain('Product sheet (PDF)')
    expect(band).toContain('aria-haspopup="menu"')
    expect(textOf(band)).not.toMatch(/\bLive\b/)
    expect(textOf(band).indexOf('Product sheet (PDF)')).toBeLessThan(textOf(band).indexOf('Use version 3'))
    expect(band.match(/class="nds-pill /g)?.length).toBe(1)
    expect(textOf(band)).toMatch(/Version \d+ (released|draft)/)
    expect(textOf(band)).not.toContain('Viewing')
    expect(textOf(band)).not.toMatch(/\bChat\b/) // owr-s4-24 (B-6): no Chat in the product band (pin moved from toContain('Chat'))
    expect(band).not.toContain('aria-keyshortcuts="Meta+J Control+J"') // neither the dock's door nor the panel's
    expect(band).not.toContain(`aria-controls="${PANEL.panelId}"`)
    expect(textOf(band)).toContain('Use version 3')
    const source = readFileSync(new URL('./record/view/StyleRecordView.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain("event.key === '?'")
    expect(source).not.toContain('KeysDialog')
    expect(source).toContain('keys,')
    expect(source).toContain('design: true,')
    expect(source).toContain("moreLabel: t('record.more'),")
    expect(source).not.toContain('chatInBand')
  })

  // owr-s4-24 (look B-6; D12 as every record page — the sample round's record={{ type: 'SampleRound', id: r.id }}): the page names its
  // record, the SAME one its thread is of (the container's OfficeRecordThread record: 'Style' + the product's id), so the office chat
  // panel holds the conversation: no dock, the thread waits for the panel in its holder, and nothing in the band opens a chat.
  it('the page names its record (the thread’s own: Style + its id); in the office the conversation is the chat panel’s — no dock, no Chat in the band', () => {
    const page = readFileSync(new URL('./record/view/StyleRecordView.tsx', import.meta.url), 'utf8')
    expect(page).toContain("record={{ type: 'Style', id: style.id }")
    expect(page.match(/\brecord=\{\{ type: /g)).toHaveLength(1) // the ready page only: a frame that still reads names none
    const container = readFileSync(new URL('./record/StyleRecord.tsx', import.meta.url), 'utf8')
    expect(container).toContain("const record = value ? { type: 'Style', id: value.id,")
    expect(container).toMatch(/<OfficeRecordThread docked record=\{record\}/)
    for (const id of ['overview-owner', 'thread-docked', 'thread-private-label']) {
      const html = inOffice(id)
      expect(html, id).toContain('class="fw-rcf is-panel"') // the frame's chat target is the panel: the page named its record
      expect(html, id).not.toContain('class="fw-rcf-dock"')
      expect(html.match(/class="fw-rcf-held"/g)?.length, id).toBe(1) // ONE thread, kept for the panel
      expect(textOf(bandOf(html)), id).not.toMatch(/\bChat\b/)
      expect(bandOf(html), id).not.toContain('aria-keyshortcuts="Meta+J Control+J"')
    }
    expect(textOf(bandOf(inOffice('overview-owner', 'it')))).not.toMatch(/\bChat\b/)
  })

  it('PR-14: the page’s own keys join the band menu’s ONE Keyboard line, in it and en', () => {
    const source = readFileSync(new URL('./record/view/StyleRecordView.tsx', import.meta.url), 'utf8')
    for (const key of ['keys.release', 'keys.prevRevision', 'keys.nextRevision', 'keys.save', 'keys.add', 'keys.bomView', 'keys.skuCell', 'keys.skuRow', 'keys.moveUp', 'keys.moveDown']) {
      expect(source, key).toContain(`'${key}'`)
      for (const locale of ['it', 'en'] as const) expect(CATALOGUE[locale].products![key], `${locale} ${key}`).toBeTruthy()
    }
  })

  it('"Start a project…" in the band menu opens a new project with this style linked — a private-label style’s with its brand, held without projects.manage', () => {
    const source = readFileSync(new URL('./record/view/StyleRecordView.tsx', import.meta.url), 'utf8')
    expect(source).toContain("t('action.startProject')")
    expect(source).toContain('/products/projects?new=1&link=${encodeURIComponent(`Style:${style.id}`)}&linkLabel=${encodeURIComponent(style.code)}')
    expect(source).toContain('&party=${encodeURIComponent(style.brand.id)}')
    expect(source).toContain("t('held.noProjects', { right: rightRef('projects.manage') })")
    for (const locale of ['it', 'en'] as const) for (const key of ['action.startProject', 'held.noProjects']) expect(CATALOGUE[locale].products![key], `${locale} ${key}`).toBeTruthy()
    expect(recordModel('owner').projects).toEqual({ view: true, manage: true })
    expect(recordModel('sales').projects).toEqual({ view: true, manage: false })
  })

  // owr-s4-6: the Owner, 2026-11-30 08:37 (OWNER-YES addendum) — "Keep the ⋯ menu": the design band's ⋯ keeps the old actions.
  it('the band\'s ⋯ keeps the old actions: Abandon the draft, Duplicate, the samples, options and changes links, Start a project, Copy code, Archive', () => {
    const source = readFileSync(new URL('./record/view/StyleRecordView.tsx', import.meta.url), 'utf8')
    for (const id of ["id: 'abandon'", "id: 'duplicate'", "id: 'samples'", "id: 'sampleNew'", "id: 'options'", "id: 'changes'", "id: 'changeNew'", "id: 'project'", "id: 'copy'", "id: 'archive'"]) expect(source, id).toContain(id)
    expect(source).toContain('          more,\n')
    expect(bandOf(draw('overview-owner'))).toContain('aria-haspopup="menu"')
  })

  it('one notice: the most serious shows, the rest wait behind "N more notices" (never above the thread)', () => {
    const html = draw('notices')
    const dockAt = html.indexOf('class="fw-rcf-dock"')
    const body = html.slice(html.indexOf('class="fw-rcf-body"'), dockAt)
    expect(body).toContain('fw-rcf-notices-list')
    expect((body.match(/class="nds-banner /g) ?? []).length).toBeGreaterThanOrEqual(3)
    expect(html.slice(dockAt)).not.toContain('fw-rcf-notices')
  })

  it('"Made from INQ-… — Open" on a draft a request made: a link to the request in Sales › Incoming, in the band', () => {
    const html = draw('thread-made-from')
    const band = bandOf(html)
    expect(textOf(band)).toContain('Made from INQ-2026-0007 — Open')
    expect(band).toContain('/sales/incoming/0190f0e2-7777-7000-8000-000000000007')
    expect(textOf(bandOf(draw('overview-owner')))).not.toContain('Made from')
    expect(textOf(bandOf(draw('thread-made-from', 'it')))).toContain('Creato da INQ-2026-0007 — Apri')
  })

  // owr-s4-24 (B-6; pins moved from the dock): the conversation is the office chat panel's — the wall is read where the thread waits for
  // the panel (its holder), no dock on the page; a design case without the panel still docks it, the same thread, the same wall.
  it('the brand wall: our own collection’s thread holds notes only (no customer, no mail); a private-label style names only its own brand', () => {
    const places = (id: string) => [[inOffice(id), heldOf, 'class="fw-rcf-held"'], [draw(id), dockOf, 'class="fw-rcf-dock"']] as const
    for (const [html, read, place] of places('thread-docked')) {
      expect(html).toContain(place)
      const own = read(html)
      expect(own).not.toContain(PRIVATE_LABEL_BRAND.name)
      expect(own).not.toContain(BRAND_ALPHA.contact.email)
      expect(own).not.toContain(BRAND_ALPHA.contact.name)
    }
    for (const [html, read, place] of places('thread-private-label')) {
      expect(html).toContain(place)
      const label = read(html)
      expect(label).toContain(PRIVATE_LABEL_BRAND.name)
      for (const other of [BRAND_ALPHA.tradeName, BRAND_BETA.tradeName]) expect(label).not.toContain(other)
    }
    expect(inOffice('thread-private-label')).not.toContain('class="fw-rcf-dock"')
  })

  // owr-s4-24 (B-6; pin moved from "no dock, no Thread button"): threads.read still gates the conversation — without it the page holds no
  // thread for the panel (the office shell gives no chat panel to such a reader either: OfficeChatPanelHost), no dock and no Chat.
  it('without threads.read there is no thread here: nothing held for the chat panel, no dock, no Chat', () => {
    for (const html of [inOffice('thread-no-right'), draw('thread-no-right')]) {
      expect(html).not.toContain('class="fw-rcf-dock"')
      expect(html).not.toContain('class="fw-rcf-held"')
      expect(html).not.toContain('aria-keyshortcuts="Meta+J Control+J"')
      expect(textOf(bandOf(html))).not.toMatch(/\bChat\b/)
    }
    expect(readFileSync(new URL('./record/StyleRecord.tsx', import.meta.url), 'utf8')).toContain('value && record && can.thread ? <OfficeRecordThread docked')
    // The loading and refused states sit in the frame with the way back, no thread and no record named: no Chat (prod.js:61-65).
    for (const id of ['loading', 'error', 'not-found', 'no-permission']) {
      for (const state of [inOffice(id), draw(id)]) {
        expect(state, id).toContain('fw-rcf-dband') // owr-s4-6 (W12): the same design band while it reads
        expect(state, id).not.toContain('class="fw-rcf-dock"')
        expect(state, id).not.toContain('class="fw-rcf-held"')
        expect(state, id).not.toContain('class="fw-rcf is-panel"')
        expect(textOf(bandOf(state)), id).not.toMatch(/\bChat\b/)
        expect(state, id).not.toContain('aria-keyshortcuts="Meta+J Control+J"')
      }
    }
  })

  // owb-pd-lm2 (look match A4): the prototype's Product facts carry no thread button. owr-s4-24 (B-6): the record's conversation opens
  // from the top bar's Chat (the office chat panel at this record; ⌘J), never from the band or the body.
  it('the overview links no gone Activity tab and draws no second thread button', () => {
    const html = draw('thread-docked')
    expect(html).not.toContain('tab=activity')
    expect(textOf(html)).not.toContain('Show the thread and history')
    const overview = readFileSync(new URL('./record/view/OverviewTab.tsx', import.meta.url), 'utf8')
    expect(overview).not.toContain("'activity'")
  })

  it('the page mounts the office thread docked with the style’s own brand only; no print view (owr-s4-18: the Owner, no Print the design does not draw)', () => {
    const container = readFileSync(new URL('./record/StyleRecord.tsx', import.meta.url), 'utf8')
    expect(container).toMatch(/<OfficeRecordThread\s+docked/)
    expect(container).toContain("partyRole=\"customer\"")
    expect(container).toContain('value?.brand ? { id: value.brand.id, name: value.brand.name } : null')
    expect(container).toContain('can.thread')
    expect(container).not.toContain('printThread')
    expect(container).not.toContain('ThreadPrint')
    expect(container).not.toContain('DOCK_KEY')
    expect(container).not.toContain("hrefFor('activity')")
    // "Made from" is read only with sales.inquiries.view (the route asks it).
    expect(container).toContain("session.permissions.includes('sales.inquiries.view')")
    const view = readFileSync(new URL('./record/view/StyleRecordView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('<RecordFrame')
    expect(view).not.toContain('RecordPanelsView')
    expect(view).not.toContain('DetailHeader')
  })

  // owr-s4-18 (A6; Owner 2026-11-30 "remove every Print the design does not draw"; prototype chat.js:150-170 — the chat info has Search ·
  // Open the order · Delete the group, no print): S4's pages give their docked thread no print address, so its head offers no "Print or
  // save as PDF" (the head's row itself is S1's). The product, the project, the sample round and the change alike.
  it('no S4 page passes a print address to its docked thread', () => {
    for (const file of ['./record/StyleRecord.tsx', '../projects/record/ProjectRecord.tsx', '../samples/record/SampleRecord.tsx', '../changes/record/ChangeRecord.tsx']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8')
      expect(source, file).toMatch(/<OfficeRecordThread\s/)
      expect(source, file).not.toContain('printHref')
      expect(source, file).not.toContain('shell/print/print-model')
    }
  })

  it('every design case draws the studio on the frame, in it and en, with no key left on screen', () => {
    for (const item of designScreen.cases) {
      for (const locale of ['it', 'en'] as const) {
        const text = textOf(renderView(view, item.model, locale))
        expect(text, `${locale} ${item.id}`).not.toMatch(/\b(?:record|tab|keys|side)\.[a-zA-Z]+\b/)
      }
    }
    // The private-label demo style is the design data's own (made-up) brand, never a two-brands fixture.
    expect(demoStyle().brand).toBeNull()
  })
})

// owr-s4-18 (lead 14 after BASE owr-b-21: RecordFrame keeps `printThread` and BandSlot keeps `actions` accepted-but-ignored — the lanes drop
// theirs): no S4 product page hands a print view to its frame, and the Products list head draws no band actions (no shell Print).
describe('owr-s4-18 — no print view, no band actions from S4', () => {
  it('Style / Sample / Change records pass no printThread; the Products list head has no slot.actions; ProjectFrame takes no printThread', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    for (const path of ['./record/StyleRecord.tsx', './record/view/StyleRecordView.tsx', '../samples/record/SampleRecord.tsx', '../samples/record/view/SampleRecordView.tsx', '../changes/record/ChangeRecord.tsx', '../changes/record/view/ChangeRecordView.tsx']) {
      const source = read(path)
      expect(source, path).not.toContain('printThread=')
      expect(source, path).not.toContain('ThreadPrint')
    }
    expect(read('./list/view/StylesListView.tsx')).not.toContain('slot.actions')
    expect(read('../projects/record/ProjectFrame.tsx')).not.toContain('printThread')
  })
})
