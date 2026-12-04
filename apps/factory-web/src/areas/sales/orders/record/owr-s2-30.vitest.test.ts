import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { LOCALES } from '../../../../lib/i18n/locales'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { kindsRecord } from '../../../../portal/customer/neworder/design-data'
import { rolePermissions } from '../../../../shell/design-data'
import { SentLines, type SentLinesModel } from '../draft/view/SentLines'
import { printAgainShownOf, PRINT_AGAIN_STATUSES } from './print/model'
import { SECTION_MARKS, sectionMarkOf } from './marks'
import { columnsOf } from './lines-table'
import { ORDER_FLOW_NS } from './flow-words'
import { ddmmOf } from '../../../../lib/record-thread/files-view/day'

/**
 * owr-s2-30 — look rounds 4 + 5 on the office ORDER page and the orders SHEET (LF2/look/S2.md "Real-side round 5", its "Next PR — S2's"
 * items 1, 2, 3, 12, 13, 14, 16, and round 4's M-118). Written by the builder; run through heavy.sh before READY.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

// ---- step 1: M-118 "Print again" (the look copy: GET …/print-sheet 404 "Nothing was printed yet" on SEED-SO-W39-02) ---------------
describe('owr-s2-30 step 1: Print again only after the first print; a never-printed order says so in the design\'s words', () => {
  // owr-s2-reprint (pins moved: the lead's door fault 12-02, SO-2026-0004 printed and still CONFIRMED; the Owner's end list 22, M-118):
  // Print again… once the order WAS printed (its FIRST print, chain.printedAt), the floor's start does not matter.
  it('the door: who prints, an order not shipped in full, closed or cancelled, and only once it was printed (its first print)', () => {
    const at = '2026-12-02T10:51:00.000Z'
    expect([...PRINT_AGAIN_STATUSES]).toEqual(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'])
    expect(printAgainShownOf({ status: 'IN_PRODUCTION', printedAt: at }, true)).toBe(true)
    expect(printAgainShownOf({ status: 'READY', printedAt: at }, true)).toBe(true)
    expect(printAgainShownOf({ status: 'PARTLY_SHIPPED', printedAt: at }, true)).toBe(true)
    // PRINTED, the floor not started: the order stays CONFIRMED — Print again… is offered (SO-2026-0004).
    expect(printAgainShownOf({ status: 'CONFIRMED', printedAt: at }, true)).toBe(true)
    // The look copy's SEED-SO-W39-02: in production, no first print → no door (it opened "The basket cards could not be read").
    expect(printAgainShownOf({ status: 'IN_PRODUCTION', printedAt: null }, true)).toBe(false)
    expect(printAgainShownOf({ status: 'CONFIRMED', printedAt: null }, true)).toBe(false)
    expect(printAgainShownOf({ status: 'SHIPPED', printedAt: at }, true)).toBe(false)
    expect(printAgainShownOf({ status: 'IN_PRODUCTION', printedAt: at }, false)).toBe(false)
    expect(read('./view/production/WorkOrdersSection.tsx')).toContain('printAgainShownOf({ status: order.status, printedAt: order.chain.printedAt }')
  })

  it('the window: the preview\'s printedAt null → the state notPrinted (no cards error, no act); its words in en and it', () => {
    const container = read('./print/PrintAgainWindow.tsx')
    expect(container).toContain('if (preview.printedAt === null) setNotPrinted(true)')
    expect(container).toContain("notPrinted ? 'notPrinted'")
    expect(container).toContain('cardsMissing: cardsMissing && !notPrinted')
    const view = read('./print/view/PrintAgainView.tsx')
    expect(view).toContain("model.state === 'notPrinted' ? <Banner tone=\"info\">{t('again.notPrinted')}</Banner>")
    // The act is drawn only when ready: a never-printed order's window has Close alone.
    expect(view).toContain("model.state === 'ready'\n      ? {")
    expect(CATALOGUE.en['print-start']?.['again.notPrinted']).toBe('You print again after the work started. Before that, print and start the work.')
    for (const locale of LOCALES) expect(CATALOGUE[locale]['print-start']?.['again.notPrinted'], locale).toBeTruthy()
  })
})

// ---- step 2: S2-4 / F department marks in the tone's SOLID step (prototype v2.css:136 `.deptbar i.done, i.now {var(--t-solid)}`) --------
describe('owr-s2-30 step 2: the sheet\'s, the List\'s and the cards\' department marks — done / now in the solid step, light and dark', () => {
  const css = read('../../../../lib/orders-sheet/orders-sheet.css')
  it('done and now draw --fw-dept-solid (the department chip dot\'s fill), never the tone\'s text step; to come stays the sunken surface', () => {
    expect(css).toMatch(/\.fw-osh-dots > i\[data-state='done'\],\n\.fw-osh-dots > i\[data-state='now'\] \{\n {2}background: var\(--fw-dept-solid, var\(--fw-dept-fg\)\);\n\}/)
    expect(css).toMatch(/\.fw-osh-dots > i \{[^}]*background: var\(--nds-surface-sunken\);/)
    expect(css).toMatch(/\.fw-osh-dots > i\[data-state='now'\] \{\n {2}box-shadow: 0 0 0 2px var\(--fw-dept-bg\);/)
  })
  it('the ONE part (DeptDots: Sheet, List, phone cards, both doors) loads the solid table, whose dark block keeps the solid', () => {
    expect(read('../../../../lib/orders-sheet/view/DeptDots.tsx')).toContain("import '../../dept-solid/dept-solid.css'")
    for (const file of ['../../../../lib/orders-sheet/view/SheetCells.tsx', '../../../../lib/orders-sheet/view/SheetCards.tsx', '../list/office-sheet/OfficeListView.tsx']) expect(read(file), file).toContain('<DeptDots ')
  })
})

// ---- step 3: F, the SENT order's Lines (prototype rec.js linesTab: secFlow(charges, totals), `lacts` msg icon, Pieces a field) ----------
describe('owr-s2-30 step 3: the Sent order\'s Lines — Charges | Totals side by side, the notes icon at the row\'s end, Pieces as a field', () => {
  const base = kindsRecord({ seesPrices: false, request: { status: 'SENT', number: 'SEED-RQ-0001', subject: 'Made-up race kit 2027', note: null } })
  const first = base.request.lines[0]!
  const record = { ...base, request: { ...base.request, lines: [{ ...first, note: 'Made-up: logo on the left sleeve' }, ...base.request.lines.slice(1)] } }
  const model: SentLinesModel = { record, styles: [], writeHeld: null, sentAdds: true, pending: false, saving: [], sheetHref: null, problem: null, stale: false }
  const html = (over: Partial<SentLinesModel> = {}) => render(createElement(SentLines, { model: { ...model, ...over }, table: { onAdd: () => undefined, onRemove: () => undefined, onPieces: () => undefined } }), 'en')

  it('Charges | Totals: the pair\'s own two-column rule wins over the kit\'s one column, whatever order the files load in', () => {
    const css = read('./view/lines/lines.css')
    expect(css).toContain('@container fw-lt (min-width: 860px) { .fw-pt-pairs.fw-lt-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }')
    expect(html()).toContain('class="fw-pt-pairs fw-lt-cards"')
  })

  it('each line carries its note: the notes icon at the row\'s end; a line with a note opens its row in the office\'s words', () => {
    const out = html()
    expect(out).toContain('aria-label="Hide the notes of this line"')
    expect(textOf(out)).toContain('On the order — the customer sees it')
    expect(textOf(out)).toContain('Made-up: logo on the left sleeve')
    expect(textOf(out)).not.toContain('the factory sees it')
    expect(out).toContain('aria-label="Notes of this line"') // the other lines: closed, the icon still there
    expect(read('../draft/view/SentLines.tsx')).toContain("note: noteOf.get(row.id) ?? null")
    for (const locale of LOCALES) expect(CATALOGUE[locale]['order-lines']?.['office.notes.onOrder'], locale).toBeTruthy()
  })

  it('Pieces counted from the sizes: the design\'s field face (opt-in countedOpensSizes), a press opens the line\'s sizes; never the grey box here', () => {
    const out = html()
    expect(out).toContain('class="fw-ol-cell fw-ol-num is-field"')
    expect(out).toMatch(/<button type="button" class="fw-ol-cellbtn" aria-haspopup="dialog" aria-label="Pieces · Line 1" title="Counted from the sizes or the people: change them there\.">/)
    expect(out).not.toContain('fw-ol-fieldbox')
    expect(read('../draft/view/SentLines.tsx')).toContain('countedOpensSizes: true')
    expect(read('../../../../lib/order-lines/order-lines.css')).toContain('.fw-ol-cell.fw-ol-num.is-field > .fw-ol-cellbtn { justify-content: flex-end; max-width: 7rem; margin-inline-start: auto; }')
  })

  it('"Make style draft…" is drawn only for product.styles.manage: Sales holds no such right (its absence for Sam is right)', () => {
    expect(rolePermissions('sales')).not.toContain('product.styles.manage')
    expect(rolePermissions('production_manager')).toContain('product.styles.manage')
    expect(read('../draft/OfficeDraftPage.tsx')).toContain("mayStyles: office?.may.styleDraft ?? may('product.styles.manage')")
  })
})

// ---- step 4: S2-16 / M-2 the Confirm window (prototype office.js:148 `custOf(o).name · N pieces`, :152 `.note.info`, base.css:203) -------
describe('owr-s2-30 step 4: the Confirm window — the customer in the card\'s line; the promise note ONE plain paragraph in dark text', () => {
  const view = read('../draft/view/ConfirmOrderWindowView.tsx')
  it('the card\'s line: "<customer> · N pieces" — the customer\'s short name (the office read\'s party.name), from both hosts', () => {
    expect(view).toContain("{[model.customer || null, f('lm.confirm.pieces', { count: record.request.summary.pieces })].filter(Boolean).join(' · ')}")
    const container = read('../draft/ConfirmOrderWindow.tsx')
    expect(container).toContain('setCustomer(office.request.party.name || null)')
    expect(container).toContain('customer /* owr-s2-30 (M-2) */')
    expect(read('../draft/view/OfficeDraftView.tsx')).toContain('customer: model.customer?.name ?? null /* owr-s2-30 (M-2) */')
  })
  it('the note: no title line — the bold sentence inline, then the rest; no rule; the words and the icon in the page\'s text colour', () => {
    // owr-s2-ov2a (pin moved): the same note, whatever its indentation (the window's body is wrapped once more).
    expect(view).toMatch(/<Banner className="fw-od-promise" tone="info" icon=\{<CalendarDays size=\{18\} aria-hidden \/>\}>\s*<b>\{f\('owr\.confirm\.promiseNoteHead'\)\}<\/b> \{f\('owr\.confirm\.promiseNote'\)\}\s*<\/Banner>/)
    expect(view).not.toContain("title={f('owr.confirm.promiseNoteHead')}")
    const css = read('../../../../lib/order-draft/order-draft.css')
    expect(css).toContain('.fw-od-dialog .fw-od-promise.nds-banner {\n  border-width: 1px;\n  border-color: transparent;\n}')
    expect(css).toContain('.fw-od-dialog .fw-od-promise .nds-banner-desc,\n.fw-od-dialog .fw-od-promise .nds-banner-icon {\n  color: var(--nds-text);\n}')
  })
})

// ---- step 5: S2-15 the icon tiles on the Price check and Margin heads (prototype rec.js:680 `icon:'swap'`, :685 `icon:'chart'`) ----------
describe('owr-s2-30 step 5: Money › Price check and Margin draw the design\'s icon tile on the real page', () => {
  it('the marks: Price check ⇄ and Margin the chart, emerald when calm; nothing in a design case (no flow)', () => {
    expect(SECTION_MARKS['price-check'].tone).toBe('emerald')
    expect(SECTION_MARKS.margin.tone).toBe('emerald')
    expect(sectionMarkOf({}, 'price-check').icon).toBeTruthy()
    expect(sectionMarkOf(null, 'margin')).toEqual({})
  })
  it('Price check: yellow with the count of the lines that differ; every state of the section (reading, failed, filled) wears the tile', () => {
    const view = read('./money/view/PriceCheckSection.tsx')
    expect(view).toContain("const differ = view.rows.filter((row) => row.differs).length")
    expect(view).toContain("...(differ > 0 ? { tone: 'yellow' as const, count: differ } : {})")
    expect(view.match(/sectionMarkOf\(model\.flow, 'price-check'\)/g)).toHaveLength(3)
  })
  it('Margin: yellow under the target (else the floor), as its answer says "under the target"', () => {
    const view = read('./money/view/MarginSection.tsx')
    expect(view).toContain('const low = view.meter.now !== null && against !== null && view.meter.now < against')
    expect(view).toContain("...(low ? { tone: 'yellow' as const } : {})")
    expect(view.match(/sectionMarkOf\(model\.flow, 'margin'\)/g)).toHaveLength(3)
  })
})

// ---- step 6: S2-13 the CONFIRMED order's Lines on the design face (prototype rec.js:368-379 linesTab: Line · … · Material select ·
// "agreed" € price · the notes icon) ---------------------------------------------------------------------------------------------------
describe('owr-s2-30 step 6: the confirmed Lines — "Line" head, the Material select face, "agreed" before the price, the notes icon', () => {
  const table = read('./view/lines/StyleTable.tsx')
  it('the columns: a notes column before the ⋯ only when asked (the design face); the others as before', () => {
    const reader = { writes: true, prices: true, salesHint: false, moves: true }
    expect(columnsOf(reader, ['50'], false, true, true, true).map((column) => column.key)).toEqual(['colour', 'sizes', 'pieces', 'material', 'unitPrice', 'lineTotal', 'notes', 'more'])
    expect(columnsOf(reader, ['50'], false, true, true).map((column) => column.key)).not.toContain('notes')
    expect(table).toContain("!!model.flow /* owr-s2-30: the notes icon at the row's end */")
  })
  it('the head says "Line" on the design face; the notes open from the icon at the row\'s end (owr-s2-37a: closed at first, but a floor note)', () => {
    expect(table).toContain("{ctx.model.flow ? <LineHead /> : t('lines.col.colour')}")
    // owr-s2-37a step 2 (pin moved, look round 6 S2-13): the server's default description is no note — only a floor note opens the row.
    expect(table).toContain("useState(() => !!ctx.model.flow && notesOf(row, ctx.draft).note.trim() !== '')")
    expect(table).toContain('if (!removed && (hasNotes || ctx.boxes) && !model.flow)')
    expect(table).toContain('<td className="fw-lt-notecell fw-lt-keep">\n          {removed ? null : <NotesIcon name={rowName(row)} open={open} onOpen={onOpen} />}')
    // not sticky: the ⋯ alone holds the right edge while a narrow table scrolls (two sticky cells at right: 0 would lie on each other)
    expect(read('./view/lines/lines.css')).toContain('.fw-lt-table .fw-lt-notecell { text-align: right; }')
    expect(table).toContain("f(open ? 'owr.lines.notesHide' : 'owr.lines.notesShow', { line: name })")
  })
  it('Material: the select face for who may change the line\'s options — a press opens that line\'s Options window; dashed while not decided', () => {
    expect(table).toContain("ctx.menu.movesOf([row.key]).find((move) => move.id === 'options' && move.held === null)")
    expect(table).toContain('onClick={() => ctx.actions?.linesTab?.onOptions?.(door.lineId)}')
    expect(table).toContain("className={material ? 'fw-lt-matbtn' : 'fw-lt-matbtn is-open'}")
    expect(read('./view/lines/lines.css')).toContain('.fw-lt-matbtn.is-open { border-style: dashed; }')
  })
  it('every new word in en and it', () => {
    for (const locale of LOCALES) for (const key of ['owr.lines.line', 'owr.lines.notes', 'owr.lines.notesShow', 'owr.lines.notesHide', 'owr.lines.materialOpen']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})

// ---- step 7: M-59 the Versions and details window (prototype files.js:64-71: `.paymodal` 520, `.mfoot` Preview · Download · Close, "24/11") --
describe('owr-s2-30 step 7: Versions and details — 520 wide, Preview and Download beside Close at the right, the days as dd/mm', () => {
  const view = read('../../../../lib/record-thread/files-view/view/FileDetailsWindow.tsx')
  it('the frame: owr-b-18\'s width 520 (both faces), the two doors on the right before Close (`before`), none at the left', () => {
    expect(view).toContain('size="md" width={520} before={more}')
    expect(view).toContain("size=\"md\" width={520 /* owr-s2-30 (M-59) */}")
    expect(view).not.toContain('more={more}')
  })
  it('the days: "24/11" (another year adds it), the head "24/11 10:00", in the company\'s time zone and in every language', () => {
    const now = new Date('2026-12-01T10:00:00Z')
    expect(ddmmOf('2026-11-24T09:00:00Z', 'en', now)).toBe('24/11')
    expect(ddmmOf('2026-11-24T09:00:00Z', 'it', now)).toBe('24/11')
    expect(ddmmOf('2026-11-24T09:00:00Z', 'en', now, true)).toBe('24/11 10:00') // Europe/Rome: 10:00
    expect(ddmmOf('2025-12-31T12:00:00Z', 'en', now)).toBe('31/12/2025')
    expect(ddmmOf('2026-11-30T23:30:00Z', 'en', now)).toBe('01/12') // the company's day, not UTC's
    expect(view).toContain('ddmmOf(file.at, locale, undefined, true)')
    expect(view).toContain('day: ddmmOf(version.at, locale)')
  })
})

// ---- step 8: S2-18 the "with sales" sentence on a SALES ORDER (O16, D4; on-the-order.ts: only while she is on it) ----------------------
describe('owr-s2-30 step 8 → owr-s2-33: a designer not on an order reads when she sees it — never "when it is confirmed" (that opens nothing)', () => {
  it('the order page AND the Draft / Sent page say the real rule, from ONE word key (D11 / O16)', () => {
    // owr-s2-39a step 4 (pin moved): both pages draw the ONE face (view/WithSalesPage.tsx) — its card says the ONE key.
    expect(read('./view/WithSalesPage.tsx')).toContain("<p className=\"fw-so-withsales-s\">{f('owr.withSales.body')}</p>")
    expect(read('./view/OrderRecordView.tsx')).toContain('<WithSalesCard />')
    expect(read('../draft/view/OfficeDraftView.tsx')).toContain('<WithSalesPage prefix={model.prefix} recordType="PortalOrderRequest" threadLabel={t(\'thread.title\')} />')
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.withSales.body']).toBe('You see it when design work is asked, or when someone adds you to the order.')
    expect(CATALOGUE.it[ORDER_FLOW_NS]?.['owr.withSales.body']).toBe('Lo vedi quando è chiesto un lavoro di grafica, o quando qualcuno ti aggiunge all’ordine.')
    for (const locale of LOCALES) {
      expect(String(CATALOGUE[locale][ORDER_FLOW_NS]?.['owr.withSales.body']), locale).not.toMatch(/confirmed|confermato/)
      // ONE key for both pages: the order page's own copy went.
      expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['owr.withSales.bodyOrder'], locale).toBeUndefined()
    }
  })
})

// ---- step 9: BASE's final look B-4 (prototype rec.js:80 `title: officeNo(o) · (o.subject || 'New order')`, `ref: custOf(o).name`) ------
describe('owr-s2-30 step 9: the order band — "<number> · New order" with no subject; the customer by its short name', () => {
  const view = read('./view/OrderRecordView.tsx')
  it('the title always says the second part: the subject, else "New order" (en and it)', () => {
    // owr-s2-36 step 2 (pin moved, look round 6 B-4): the whole title ONE bold run — no lighter "· New order" span.
    expect(view).toContain("orderTitleWith(order.number, subject, f('owr.band.newOrder'))")
    expect(view).not.toContain("<span className=\"fw-so-title-sub\"> · {subject ?? f('owr.band.newOrder')}</span>")
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.band.newOrder']).toBe('New order')
    expect(CATALOGUE.it[ORDER_FLOW_NS]?.['owr.band.newOrder']).toBe('Nuovo ordine')
  })
  it('the ref: the trade name (the server\'s additive party.tradeName), else the legal name', () => {
    // owr-s2-37a (pin moved): the band's ref through the ONE rule (lib/order-cells/customer-name.ts customerNameOf).
    expect(view).toContain('ref: order.party ? customerNameOf(order.party) : undefined')
    expect(read('../api.ts')).toContain('party: z.object({ code: z.string(), legalName: z.string(), tradeName: z.string().nullable().optional() }).nullable(),')
  })
})
