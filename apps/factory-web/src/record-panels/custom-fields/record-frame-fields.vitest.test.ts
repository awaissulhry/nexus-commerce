import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RECORD_OF_MODEL } from './model'

/**
 * B-TH-280 — the record's custom-fields section (B-W2b-431, SCR-520) back on the record pages: the old record panels drew it above
 * their tabs, and the TH-6 record frames dropped it with them. RecordCustomFields is the container; each page whose record type takes
 * custom fields passes it to RecordFrame's `fields` slot on its FIRST tab only (the body column's end; the print view prints it too).
 * F-OO-211 (order overview 11-design §8.1): the ORDER page is the one exception — its custom fields are Overview's card beside Order
 * facts (the 7 + 8 pair), handed down as `customFields`, never to the frame's slot; the frame slot stays for every other record page.
 * (The threads lane's pinning guard, rewritten here: tell its follow-ups file.)
 */

const SRC = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, SRC), 'utf8')

/** Every page of a record type that takes custom fields: its container, its view (the frame's mount), the type and its first tab. */
const PAGES = [
  { container: 'areas/parties/_shared/PartyRecord.tsx', view: 'areas/parties/_shared/view/PartyRecordView.tsx', type: 'config.recordType', model: 'Party', first: 'overview' },
  { container: 'areas/sales/quotes/record/QuoteRecord.tsx', view: 'areas/sales/quotes/record/view/QuoteRecordView.tsx', type: "'Quote'", model: 'Quote', first: 'lines' },
  // F-OO-211: the sales order left this list — its custom fields are Overview's card beside Order facts (the describe below).
  { container: 'areas/products/styles/record/StyleRecord.tsx', view: 'areas/products/styles/record/view/StyleRecordView.tsx', type: "'Style'", model: 'Style', first: 'overview' },
  { container: 'areas/purchasing/orders/record/OrderRecord.tsx', view: 'areas/purchasing/orders/record/view/OrderRecordView.tsx', type: "'PurchaseOrder'", model: 'PurchaseOrder', first: 'lines' },
  { container: 'areas/warehouse/lots/record/LotRecord.tsx', view: 'areas/warehouse/lots/record/view/LotRecordView.tsx', type: "'Lot'", model: 'Lot', first: 'overview' },
  { container: 'areas/production/work-orders/record/WorkOrderRecord.tsx', view: 'areas/production/work-orders/record/view/WorkOrderRecordView.tsx', type: "'WorkOrder'", model: 'WorkOrder', first: 'overview' },
] as const

describe('B-TH-280 — every record page that takes custom fields shows them again, at the end of its first tab', () => {
  it('the pages cover every record type of the fields registry that has a record-frame page (Item has none)', () => {
    // F-OO-211: the sales order is covered by its own page's describe below (beside Order facts, not the frame's slot).
    const covered = new Set<string>([...PAGES.map((page) => page.model), 'SalesOrder'])
    for (const model of Object.keys(RECORD_OF_MODEL).filter((one) => one !== 'Item')) expect(covered.has(model), model).toBe(true)
  })

  for (const page of PAGES) {
    it(`${page.container}: RecordCustomFields of the record on '${page.first}' only, through the view to RecordFrame`, () => {
      const container = read(page.container)
      expect(container).toContain("record-panels/custom-fields/RecordCustomFields'")
      expect(container.match(/<RecordCustomFields /g)?.length).toBe(1)
      expect(container).toContain(`tab === '${page.first}' ? <RecordCustomFields record={{ type: ${page.type}, id: `)
      // F-SA-270: the party's record is one hook (usePartyRecord) that returns the section as `fields`; its two pages pass it on.
      expect(container).toMatch(/fields=\{fields \/\* B-TH-280 \*\/\}|fields=\{value && tab === |\n\s+fields \/\* B-TH-280 \*\/,\n/)
      const view = read(page.view)
      expect(view).toContain('fields?: ReactNode')
      expect(view).toMatch(/fields=\{fields \/\* B-TH-280/)
    })
  }

  it("F-SA-270: the supplier's page passes the party hook's section on to its view; F-CO-103: the customer's page hands it to its Overview, the last pair's second card — never to the frame too", () => {
    expect(read('areas/parties/_shared/PartyRecord.tsx')).toMatch(/<PartyRecordView [^\n]*fields=\{record\.fields\}/)
    // F-CO-103 (customer page › Overview, 13-backend §3.5): the party hook's section goes to the Overview's container …
    const page = read('areas/sales/customers/record/CustomerRecord.tsx')
    // F1 (end run 1b, the web unit tests' one red): the tag grew and now has one prop a line (owr-s2-39b), so "the prop on the tag's
    // own line" no longer fits. The rule stays as strict: the prop sits ON the CustomerOverview tag — its own text, one line or many.
    const overviewTag = (page.match(/<CustomerOverview [^\n]*\/>/) ?? page.match(/<CustomerOverview\n[\s\S]*?\n\s*\/>/))?.[0] ?? ''
    expect(overviewTag).toMatch(/\bfields=\{record\.fields\}/)
    expect(page).not.toMatch(/<CustomerRecordView [^\n]*\bfields=\{/)
    // … the customer view hands the frame no fields (they are never drawn twice) …
    expect(read('areas/sales/customers/record/view/CustomerRecordView.tsx')).not.toMatch(/\bfields=\{/)
    // … and the Overview draws them beside Customer facts, after it, inside the last pair (alone, Customer facts takes the row).
    const overview = read('areas/sales/customers/record/view/overview/CustomerOverviewView.tsx')
    expect(overview).toContain('readonly fields?: ReactNode')
    const pair = overview.slice(overview.lastIndexOf('<OverviewPair>'), overview.lastIndexOf('</OverviewPair>'))
    expect(pair.indexOf('<FactCols>')).toBeGreaterThan(-1)
    expect(pair.indexOf('{fields}')).toBeGreaterThan(pair.indexOf('<FactCols>'))
  })

  it('the work order only hands the slot down to RecordFrame: no tab body draws it (agreement T1: the production lane’s bodies)', () => {
    const view = read('areas/production/work-orders/record/view/WorkOrderRecordView.tsx')
    // WorkOrderRecordView → WorkOrderRecord → ReadyRecord → RecordFrame, and nowhere else.
    expect(view.match(/fields=\{fields/g)?.length).toBe(3)
    expect(view.match(/fields=\{fields \/\* B-TH-280 \*\/\}/g)?.length).toBe(1)
  })
})

// ---- F-OO-211 (order overview 11-design §8.1): the order's custom fields beside Order facts, on the order page only ----------------------
describe('F-OO-211 — the order page builds its custom fields once and Overview draws them beside Order facts; the frame slot is the other pages\'', () => {
  const container = read('areas/sales/orders/record/OrderRecord.tsx')
  const view = read('areas/sales/orders/record/view/OrderRecordView.tsx')
  const tab = read('areas/sales/orders/record/view/OverviewTab.tsx')

  it('the container builds <RecordCustomFields> of the order ONCE, on Overview, with its version and read-only, and hands it on as customFields', () => {
    expect(container).toContain("record-panels/custom-fields/RecordCustomFields'")
    expect(container.match(/<RecordCustomFields /g)?.length).toBe(1)
    // owr-buildc-f6 (row 18, pin moved; P rec.js:119): + `empty` — the design's "No custom field yet." card, so the card is always drawn.
    expect(container).toContain("const customFields = value && tab === 'overview' ? <RecordCustomFields record={{ type: 'SalesOrder', id: value.id }} title={value.number} version={value.version /* F-OO-213 */} onSaved={fieldsSaved} readOnly={fieldsReadOnly} empty={<NoCustomFieldCard />} /> : null")
    // Read-only by the view's own rule (no second rule for who changes nothing here).
    expect(container).toContain('const fieldsReadOnly = readOnlyOnPage(model.can, { assignSupervisor: model.people?.mayAssign, qualityHold: model.workOrderActs?.can.qualityHold })')
    expect(container).toContain('customFields={reads.fields ? customFields : null}') // nr-file-acts (D2): only to who reads the order's fields
    // Never the frame's slot on the order page.
    expect(container).not.toMatch(/\bfields=\{/)
  })

  it('OrderRecordView passes it to OverviewTab as customFields and never as fields= to RecordFrame', () => {
    expect(view).toContain('customFields?: ReactNode')
    expect(view).toContain('<OverviewTab order={order} model={model} actions={actions} customFields={customFields /* F-OO-211 */} />')
    expect(view).not.toMatch(/\bfields=\{/)
    expect(view).not.toMatch(/\bfields\?: ReactNode/)
    // It reaches RecordFrame's body only through Overview (one tab at a time): the frame gets no `fields` prop at all.
    const at = view.indexOf("record={{ type: 'SalesOrder', id: order.id }")
    expect(at).toBeGreaterThan(-1)
    expect(view.slice(at, view.indexOf('band={{', at))).not.toMatch(/^\s*fields=/m)
  })

  it('OverviewTab draws it inside the 7 + 8 pair, after Order facts (alone, Order facts takes the row)', () => {
    // F-CO-K1 (K1.3): the pair is the shared overview kit's part (it draws the same div.fw-so-ov-pair).
    expect(tab.lastIndexOf('<OverviewPair>')).toBeGreaterThan(-1)
    const pair = tab.slice(tab.lastIndexOf('<OverviewPair>'), tab.indexOf('</OverviewPair>', tab.lastIndexOf('<OverviewPair>')))
    expect(pair.indexOf('<FactsCard ')).toBeGreaterThan(-1)
    expect(pair.indexOf('{customFields')).toBeGreaterThan(pair.indexOf('<FactsCard '))
    expect(tab).toContain('customFields?: ReactNode')
  })

  it('the frame slot stays for every other record page (RecordFrame keeps `fields`)', () => {
    expect(read('areas/_shared/record-frame/RecordFrame.tsx')).toContain('readonly fields?: ReactNode')
    for (const page of PAGES) expect(read(page.view), page.view).toMatch(/fields=\{fields \/\* B-TH-280/)
  })
})
// ---- end F-OO-211

describe('B-TH-280 — RecordCustomFields, the container', () => {
  const source = readFileSync(new URL('./RecordCustomFields.tsx', import.meta.url), 'utf8')

  it('draws the section with the same hook and view the old panels used; nothing at all when there is no section', () => {
    // F-OO-213: the record's version and the page's onSaved go with it (only the order page gives them).
    expect(source).toContain('useCustomFields({ api, record: key, title, people, files, version, onSaved })')
    // F-OO-211: read-only on the page: the same model with no Edit.
    expect(source).toContain('<CustomFieldsPanel model={model} actions={actions} />')
    expect(source).toContain('const model = readOnly ? { ...section.model, readOnly: true } : section.model')
    // owr-buildc-f6 (row 18, pin moved): no section — the page's `empty` (only the order page gives one), else nothing at all.
    expect(source).toContain('if (!section.model) return empty ?? null')
  })

  it('reads the people only with threads.post and the files only with files.read — and only when Edit is pressed', () => {
    expect(source).toContain("session.permissions.includes('threads.post')")
    expect(source).toContain("session.permissions.includes('files.read')")
    expect(source).toMatch(/if \(mayPeople\) \{\s*listPeople\(api, key\)/)
    expect(source).toMatch(/if \(mayFiles\) \{\s*listFiles\(api, key\)/)
    expect(source).toMatch(/onEdit: \(\) => \{\s*readChoices\(\)\s*section\.actions\.onEdit\?\.\(\)/)
    // Without files.read a file field says so (null), never an empty list that looks like "no files".
    expect(source).toContain('useState<readonly Choice[] | null>(mayFiles ? [] : null)')
  })
})
