import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { LOCALES } from '../../../../lib/i18n/locales'
import { customerNameOf } from '../../../../lib/order-cells/customer-name'
import { ORDER_FLOW_NS } from './flow-words'
import { designPlanOf } from './money/pay-rows'
import type { PlanAct, PlanRow } from './money/plan'
import { moneyMoreEntries } from './money/view/MoneyMore'

/**
 * owr-s2-37a — look round 6 on the office ORDER page's parts (LF2/look/S2.md "Real-side round 6", its "Next PR — S2's" items 2 (part),
 * 8, 9 (part), 10, 11, 12). Built by S4 for S2. Written by the builder; run through heavy.sh before READY.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const HELPER = '../../../../lib/order-cells/customer-name.ts'
/** The order page's parts that write the customer's short name (owr-s2-37a step 1, step 4). */
const PARTS = ['./view/overview/FactsCard.tsx', './view/overview/LinkedCard.tsx', './view/overview/RequestsCard.tsx', './changes/view/WaitingSection.tsx', './changes/view/AgreementSection.tsx', './changes/view/HistorySection.tsx', /* owr-b-77 (F17 W4): the design's freeze face names no customer (P rec.js:534-546) */ './view/FilesTab.tsx', './money/view/InvoicesSection.tsx', './money/view/PaymentsSection.tsx', './money/view/MoneyMore.tsx']

// ---- step 1: C-name — the customer's SHORT name wherever the design writes `custOf(o).name` ("Seed Racing") -----------------------
// owr-s2-37a (S2's yes): ONE rule for the sheet (owr-s2-37b) and the order page — lib/order-cells/customer-name.ts.
describe('owr-s2-37a step 1: the customer\'s short name (the trade name, else the legal name) — ONE rule, lib/order-cells', () => {
  const party = { code: 'SEED-C1', legalName: 'Seed Customer One S.r.l.', tradeName: 'Seed Racing' }
  it('ONE rule: the trade name, else the legal name; a blank trade name is no name — for the order read and the sheet row alike', () => {
    expect(customerNameOf(party)).toBe('Seed Racing')
    expect(customerNameOf({ ...party, tradeName: null })).toBe('Seed Customer One S.r.l.')
    expect(customerNameOf({ legalName: party.legalName })).toBe('Seed Customer One S.r.l.') // an older read: no tradeName
    expect(customerNameOf({ ...party, tradeName: '   ' })).toBe('Seed Customer One S.r.l.')
    // the orders sheet's row names the legal name `name` (owr-s2-37b's read)
    const row = { id: 'p1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.', tradeName: 'Alpha Racing' as string | null }
    expect(customerNameOf(row)).toBe('Alpha Racing')
    expect(customerNameOf({ name: row.name })).toBe('Alpha Racing S.r.l.')
  })

  it('the rule is the domain\'s (never a copy): the helper delegates to partyNameOf; lib/order-cells imports no office code', () => {
    const helper = read(HELPER)
    expect(helper).toContain("import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'")
    expect(helper).toContain("partyNameOf({ legalName: 'legalName' in party ? party.legalName : party.name, tradeName: party.tradeName ?? null })")
    expect(helper).not.toMatch(/from '\.\.\/\.\.\/(areas|portal|app|shell)/)
  })

  it('the three places import the ONE helper: the orders sheet (map.ts), the order band (OrderRecordView), the order page\'s parts', () => {
    const one = /import \{ customerNameOf \} from '(?:\.\.\/)+lib\/order-cells\/customer-name'/
    expect(read('../list/office-sheet/map.ts')).toMatch(one)
    expect(read('../list/office-sheet/map.ts')).not.toContain('export const customerNameOf')
    expect(read('./view/OrderRecordView.tsx')).toMatch(one)
    expect(read('./view/OrderRecordView.tsx')).toContain('ref: order.party ? customerNameOf(order.party) : undefined')
    expect(read('./view/OrderRecordView.tsx')).not.toContain('order.party?.tradeName ?? order.party?.legalName')
    for (const file of PARTS) expect(read(file), file).toMatch(one)
    // no second rule left anywhere on the order page
    expect(() => read('./customer-name.ts')).toThrow()
  })

  it('Order facts CUSTOMER and Linked records\' Customer › say the short name (prototype rec.js:110, :118)', () => {
    expect(read('./view/overview/FactsCard.tsx')).toContain('<dd>{order.party ? <>{customerNameOf(order.party)} <span className="fw-flow-code">{order.party.code}</span></> : \'—\'}</dd>')
    expect(read('./view/overview/LinkedCard.tsx')).toContain('{words.door(customerNameOf(order.party))}')
    // "Waiting on <customer>" on the Overview's Asks & changes too (prototype rec.js:528 waitingGroups, both tabs).
    expect(read('./view/overview/RequestsCard.tsx')).toContain("const customer = order.party ? customerNameOf(order.party) : ''")
  })

  it('the Changes tab: Waiting, the agreement, the history and the freeze name the short name (prototype rec.js:528, :590, :592)', () => {
    for (const file of ['WaitingSection', 'AgreementSection', 'HistorySection' /* owr-b-77 (F17 W4): FreezeSection names no customer now */]) {
      const source = read(`./changes/view/${file}.tsx`)
      expect(source, file).toContain("(order.party ? customerNameOf(order.party) : '')")
      expect(source, file).not.toContain("order.party?.legalName ?? ''")
    }
  })

  it('M-59 "Who can see it" (the Files tab hands the window its party) and Money\'s "All money of …" say the short name', () => {
    expect(read('./view/FilesTab.tsx')).toContain('const party = order.party ? { name: customerNameOf(order.party) } : null')
    const invoices = read('./money/view/InvoicesSection.tsx')
    expect(invoices).toContain("t('money.allMoney', { customer: customerNameOf(order.party) })")
    expect(invoices).not.toContain("t('money.allMoney', { customer: order.party.legalName })")
  })

  it('brand wall: the name is the order\'s OWN customer (the read\'s party), no new read and no other party', () => {
    for (const file of [HELPER, './view/overview/FactsCard.tsx', './view/overview/LinkedCard.tsx']) expect(read(file), file).not.toMatch(/fetch\(|api\.(get|post)|parties\//)
  })
})

// ---- step 2: S2-13 the CONFIRMED order's Lines (prototype rec.js:368-379 linesTab) -----------------------------------------------------
describe('owr-s2-37a step 2: the confirmed Lines — Pieces as the field, "€" before the price, "€ 560" totals, plain heads, the second line', () => {
  const table = read('./view/lines/StyleTable.tsx')
  const css = read('./view/lines/lines.css')
  it('Pieces: the design\'s field face for who changes the line (a press opens the ONE Sizes door); anyone else reads the plain number', () => {
    expect(table).toContain('const field = ctx.model.flow && typeable && onPerSize && line && !mtmOf(line)')
    expect(table).toContain('{field ? <PiecesField pieces={pieces} name={rowName(row)} onOpen={onPerSize} /> : ctx.model.flow ? <span>{pieces}</span> : <strong>{pieces}</strong>}')
    // the door is the Sizes cell's own: only while the line draws ONE Sizes cell (not in the per-size editor)
    expect(table).toContain("onPerSize={columns.some((entry) => entry.key === 'sizes') ? onPerSize : undefined}")
    expect(table).toContain('<button type="button" className="fw-lt-piecesbtn" aria-label={`${words} · ${pieces}`} title={words} onClick={onOpen}>')
    expect(css).toMatch(/\.fw-lt-piecesbtn \{[^}]*justify-content: flex-end;[^}]*border: 1px solid var\(--nds-border-subtle\);/)
  })
  it('the price: the currency mark before the field; a reader without the box reads "€ 560"; the line total "€ 560" in bold', () => {
    expect(table).toContain('{box && ctx.model.flow ? (\n                <span className="fw-lt-cur" aria-hidden>\n                  {currencyMarkOf(order.currency, locale)}')
    expect(table).toContain('ctx.model.flow ? designPrice(price, order.currency, locale)')
    expect(table).toContain("formatMoney(Number(price), currency, locale, { maximumFractionDigits: 4 })")
    expect(table).toContain('{ctx.model.flow ? <strong>{money(amount.now, order.currency, locale)}</strong> : amountText(amount.now, locale)}')
    expect(table).toContain('{ctx.model.flow ? money(sum, ctx.order.currency, locale)')
    expect(css).toContain('.fw-lt-cur { flex: none; color: var(--nds-text-muted); }')
  })
  it('the heads: "Unit price" and "Line total" without "(excl. VAT)" on the design face (the old face keeps its second line)', () => {
    expect(table).toContain("{vat && !ctx.model.flow /* owr-s2-37a step 2 (prototype rec.js:379: \"Unit price\", no second line) */ && <small>{t('lines.col.exVat')}</small>}")
    expect(table).toContain("{vat && !ctx.model.flow /* owr-s2-37a step 2 (prototype rec.js:379: \"Line total\") */ && <small>{t('lines.col.exVat')}</small>}")
  })
  // owr-s4-f7c (pin moved): P's whole rule (rec.js:371) — a mockup's name or "No mockup yet" before the pieces; owr-s4-f7c.vitest holds it.
  it('the Line cell\'s second line: "8 pieces", "1 piece · made to measure" (prototype rec.js:371)', () => {
    expect(table).toContain("const subWords = sub.kind === 'mtm' ? `${t('lines.head.pieces', { count: sub.count })} · ${f('owr.lines.mtm')}`")
    expect(table).toContain("t('lines.head.pieces', { count: sub.count })\n    quiet.push(<span key=\"sub\">{subWords}</span>)")
    expect(CATALOGUE.en.orders?.['lines.head.pieces_other']).toBe('{count} pieces')
  })
  it('the notes: closed at first — the server\'s default description is no note; only a note for the floor opens the row', () => {
    expect(table).toContain("useState(() => !!ctx.model.flow && notesOf(row, ctx.draft).note.trim() !== '')")
    expect(read('../../../../../../factory-api/src/modules/sales/quotes/lines.ts')).toContain('export const defaultLineDescription')
  })
  it('the words in en and it', () => {
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.lines.mtm']).toBe('made to measure')
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.lines.piecesOpen']).toBe('The pieces of {line}: counted from the sizes. Change the sizes')
    for (const locale of LOCALES) for (const key of ['owr.lines.mtm', 'owr.lines.piecesOpen']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})

// ---- step 3: S2-12 the Overview — Order facts two by two; People's head checked against the design's own rule ---------------------
describe('owr-s2-37a step 3: Order facts in the design\'s two columns; "Give the graphics to the designer" by the design\'s rule', () => {
  it('Order facts: the kv grid two by two at every width (prototype rec.js:118 at the design\'s 1440 and 390)', () => {
    expect(read('./view/overview/FactsCard.tsx')).toContain('<dl className="fw-flow-kv fw-flow-kv2">')
    expect(read('./view/overview/flow-parts.css')).toContain('.fw-flow-kv.fw-flow-kv2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }')
  })
  it('People: the head keeps "Give the graphics to the designer" only where the design draws it (rec.js:106: sales, before the print, no design work yet)', () => {
    // The look's prototype order (0107) has its design waiting for the customer (o.design), so the design hides the button there: data.
    const people = read('./view/overview/PeopleCard.tsx')
    expect(people).toContain("designer={(order.status === 'CONFIRMED' || order.status === 'PENDING_APPROVAL') && !model.flow.design.state")
    expect(people).toContain('frame?.openDoor && !readOnly && model.can.manage ? <PeopleDoors')
  })
})

// ---- step 4: S2-15 Money — Open Prices alone, no "⋯" on the money cards (the tab's ONE More menu), the design's payment rows, Margin plain --
describe('owr-s2-37a step 4: the Money tab as the design — the cards\' acts in ONE More menu, the payment rows, Price check and Margin heads', () => {
  const word = (key: string) => ({ key }) as unknown as PlanAct['label']
  const act = (id: PlanAct['id'], held: PlanAct['held'] = null): PlanAct => ({ id, label: word(id), held }) as PlanAct
  const row = (anchor: string, a: PlanAct | null, more: PlanAct[], over: Partial<PlanRow> = {}): PlanRow => ({ anchor, act: a, more, done: false, ...over }) as unknown as PlanRow
  it('the plan\'s design face: the first open row\'s "Send the page" becomes the head\'s ask; the row\'s ONE act is "Record a payment"', () => {
    const deposit = row('dep', act('send'), [act('record'), act('waive')])
    const rest = row('rest', act('open'), [act('MOVE_DUE')])
    const out = designPlanOf({ rows: [deposit, rest], final: false })
    expect(out.ask?.row.anchor).toBe('dep')
    expect(out.ask?.act.id).toBe('send')
    expect(out.rows[0]!.act?.id).toBe('record')
    expect(out.rows[0]!.more.map((entry) => entry.id)).toEqual(['waive']) // the ask is not repeated on its row
    expect(out.rows[1]!.act?.id).toBe('open') // no Record a payment on a step not asked yet: the plan's own pick stays
    expect(out.rows[1]!.more.map((entry) => entry.id)).toEqual(['MOVE_DUE'])
  })
  it('Accept short stays the ONE act where the plan made it so; a paid row asks nothing; a closed order: no ask, the rows as they are', () => {
    const short = row('dep', act('ACCEPT_SHORT'), [act('record'), act('send')])
    expect(designPlanOf({ rows: [short], final: false }).rows[0]!.act?.id).toBe('ACCEPT_SHORT')
    const paid = row('dep', null, [act('send')], { done: true })
    expect(designPlanOf({ rows: [paid], final: false }).ask).toBeNull()
    const rows = [row('dep', act('send'), [act('record')])]
    expect(designPlanOf({ rows, final: true })).toEqual({ ask: null, rows })
  })
  it('the head\'s ask: "Ask <customer> for the payment" runs the row\'s Send the page (the deposit link window), held in its words', () => {
    const payments = read('./money/view/PaymentsSection.tsx')
    expect(payments).toContain("actions?.onDialog?.({ kind: 'depositLink', requestId: ask.row.request!.id })")
    expect(payments).toContain("{f('owr.money.askPay', { customer: order.party ? customerNameOf(order.party) : '' })}")
    expect(payments).toContain("more={!model.flow && head.length > 0 ? <LineMenuButton label={t('moneyTab.payments.more')} items={head} /> : undefined}")
  })
  it('the rows: ONE raised row a step — the mark, "<b>step</b> · <b>amount</b>", the due words small, the chip, the ONE act, the row\'s menu', () => {
    const view = read('./money/view/PlanRow.tsx')
    expect(view).toContain("<div className={`fw-om-pr fw-om-payrow${mine ? ' is-mine' : ''}${row.done ? ' is-done' : ''}`} id={row.anchor} tabIndex={-1}>")
    expect(view).toContain("const actWords = (entry: PlanAct): string => (design && entry.id === 'record' ? w('owr.money.recordPay') : say(entry.label))")
    expect(view).toContain("variant={!design && (act.id === 'record' || act.id === 'send' || act.id === 'ACCEPT_SHORT')")
    const css = read('./money/view/money.css')
    expect(css).toContain('.fw-om-pr.fw-om-payrow.is-mine { border-color: var(--nds-primary); background: var(--nds-primary-soft); }')
  })
  it('no "⋯" on Totals, Payments, Invoices, Price check, Margin on the design face; ONE "More ▾" in the tab\'s answer line holds their acts', () => {
    expect(read('./money/view/TotalsSection.tsx')).toContain("more={!design ? <LineMenuButton label={t('moneyTab.totals.more')} items={items} /> : undefined}")
    expect(read('./money/view/InvoicesSection.tsx')).toContain('more={model.flow ? undefined /* owr-s2-37a step 4: the tab\'s ONE More menu */')
    expect(read('./money/view/PriceCheckSection.tsx')).toContain('const more = items.length > 0 && !design ?')
    const margin = read('./money/view/MarginSection.tsx')
    expect(margin).toContain('more={model.flow ? undefined : finance}')
    expect(read('./money/view/MoneyTab.tsx')).toContain('<MoneyHead order={order} model={model} doors={model.flow ? <MoneyMore order={order} model={model} actions={actions} /> : undefined} />')
    const more = read('./money/view/MoneyMore.tsx')
    for (const builder of ['planHeadItems(', 'invoicesHeadItems(', 'priceCheckItems(view, words, true)', 'marginItems(', 'totalsCloseItems(']) expect(more, builder).toContain(builder)
    expect(more).toContain("triggerProps={{ 'aria-label': f('owr.money.more') }}")
  })
  it('the ONE menu: each card\'s title over its items, a rule between cards, a card with nothing says nothing; ids stay unique', () => {
    const entries = moneyMoreEntries([
      { id: 'payments', title: 'Payments', items: [{ id: 'CHANGE_TERMS', label: 'Change payment terms…' }, { id: 'history', label: 'History ›' }] },
      { id: 'invoices', title: 'Invoices & credit notes', items: [] },
      { id: 'price', title: 'Price check', items: [{ id: 'history', label: 'History ›' }] },
    ])
    expect(entries.map((entry) => entry.id)).toEqual(['head-payments', 'payments-CHANGE_TERMS', 'payments-history', 'sep-price', 'head-price', 'price-history'])
    expect(entries[0]).toMatchObject({ heading: true, label: 'Payments' })
    expect(moneyMoreEntries([{ id: 'totals', title: 'Totals', items: [] }])).toEqual([])
  })
  it('Price check: Open Prices alone in the head; Customer\'s price… and Change our price › open from the ONE menu (same acts)', () => {
    const price = read('./money/view/PriceCheckSection.tsx')
    expect(price).toContain('view.edit && !design ? (')
    expect(price).toContain('view.change && !design ? (')
    expect(price).toContain("if (design && view.edit) items.push({ id: 'edit', label: t('priceCheck.card.edit')")
    expect(price).toContain("onSelect: () => actions?.linesTab?.onLand?.({ lineId, box: 'price' })")
  })
  it('Margin: Set a cost by hand… alone in the head; no extra line, no folds — the lines open; Set target… and Finance in the ONE menu', () => {
    const margin = read('./money/view/MarginSection.tsx')
    expect(margin).toContain('view.setTarget && !design ? (')
    expect(margin).toContain('{view.meter.words.length > 0 && !design ? <p className="fw-om-mg-ml">')
    expect(margin).toContain('{design ? null : (\n        <div className="fw-om-mg-folds">')
    expect(margin).toContain("...(design && view.setTarget ? [{ id: 'target', label: t('moneyTab.margin.target.door')")
  })
  it('the money grain: the ONE menu draws a card\'s items only where its card would (price, margin, invoices.view)', () => {
    const more = read('./money/view/MoneyMore.tsx')
    expect(more).toContain("const read = model.can.price ? model.priceCheck?.read : undefined")
    expect(more).toContain('if (model.can.margin && margin?.can.view && margin.can.margin) {')
    expect(more).toContain('if (model.can.viewInvoices) {')
  })
  it('the words in en and it', () => {
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.money.askPay']).toBe('Ask {customer} for the payment')
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['owr.money.recordPay']).toBe('Record a payment…')
    for (const locale of LOCALES) for (const key of ['owr.money.more', 'owr.money.askPay', 'owr.money.recordPay']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
    for (const locale of LOCALES) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['owr.money.margin.counted'], locale).toBeUndefined()
  })
})

// ---- step 5: M-2 the Confirm window's amber note (prototype office.js:149 `.note.warn` + `.openlist`) -------------------------------------
describe('owr-s2-37a step 5: the Confirm window — the amber note in the warn tone\'s text colour, each open detail indented', () => {
  const css = read('../../../../lib/order-draft/order-draft.css')
  it('title, open details and sentence in --nds-warning-text (base.css:201); the detail rows padded as the design\'s list (v2.css:235)', () => {
    expect(css).toContain('.fw-od-dialog .fw-yl,\n.fw-od-dialog .fw-yl .fw-od-quiet {\n  color: var(--nds-warning-text);\n}')
    expect(css).toContain('.fw-od-dialog .fw-yl .fw-od-notes > li {\n  display: flex;\n  align-items: center;\n  gap: var(--nds-space-8);\n  padding: var(--nds-space-6) var(--nds-space-10);\n}')
  })
  it('the Confirm window is the only office draft window that draws the yellow line (the rule reaches nothing else)', () => {
    expect(read('../draft/view/ConfirmOrderWindowView.tsx')).toContain('<YellowLine>')
    for (const file of ['../../../../lib/order-draft/view/RowWindows.tsx', '../../../../lib/order-draft/view/PeopleRoster.tsx']) expect(read(file), file).not.toContain('YellowLine')
  })
})
