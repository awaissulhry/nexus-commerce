import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { LOCALES } from '../../../../lib/i18n/locales'
import { customerNameOf } from './customer-name'
import { ORDER_FLOW_NS } from './flow-words'

/**
 * owr-s2-37a — look round 6 on the office ORDER page's parts (LF2/look/S2.md "Real-side round 6", its "Next PR — S2's" items 2 (part),
 * 8, 9 (part), 10, 11, 12). Built by S4 for S2. Written by the builder; run through heavy.sh before READY.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

// ---- step 1: C-name — the customer's SHORT name wherever the design writes `custOf(o).name` ("Seed Racing") -----------------------
describe('owr-s2-37a step 1: the customer\'s short name (the trade name, else the legal name) on the order page', () => {
  const party = { code: 'SEED-C1', legalName: 'Seed Customer One S.r.l.', tradeName: 'Seed Racing' }
  it('ONE rule: the trade name, else the legal name; a blank trade name is no name; no customer: null', () => {
    expect(customerNameOf({ party })).toBe('Seed Racing')
    expect(customerNameOf({ party: { ...party, tradeName: null } })).toBe('Seed Customer One S.r.l.')
    expect(customerNameOf({ party: { code: party.code, legalName: party.legalName } })).toBe('Seed Customer One S.r.l.') // an older read: no tradeName
    expect(customerNameOf({ party: { ...party, tradeName: '   ' } })).toBe('Seed Customer One S.r.l.')
    expect(customerNameOf({ party: null })).toBeNull()
  })

  it('the rule is the domain\'s (never a copy): the helper delegates to partyNameOf', () => {
    const helper = read('./customer-name.ts')
    expect(helper).toContain("import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'")
    expect(helper).toContain('partyNameOf({ legalName: order.party.legalName, tradeName: order.party.tradeName ?? null })')
  })

  it('Order facts CUSTOMER and Linked records\' Customer › say the short name (prototype rec.js:110, :118)', () => {
    expect(read('./view/overview/FactsCard.tsx')).toContain('<dd>{order.party ? <>{customerNameOf(order)} <span className="fw-flow-code">{order.party.code}</span></> : \'—\'}</dd>')
    expect(read('./view/overview/LinkedCard.tsx')).toContain('{words.door(customerNameOf(order) ?? order.party.legalName)}')
    // "Waiting on <customer>" on the Overview's Asks & changes too (prototype rec.js:528 waitingGroups, both tabs).
    expect(read('./view/overview/RequestsCard.tsx')).toContain("const customer = customerNameOf(order) ?? ''")
  })

  it('the Changes tab: Waiting, the agreement, the history and the freeze name the short name (prototype rec.js:528, :590, :592)', () => {
    for (const file of ['WaitingSection', 'AgreementSection', 'HistorySection', 'FreezeSection']) {
      const source = read(`./changes/view/${file}.tsx`)
      expect(source, file).toContain("customerNameOf(order) ?? ''")
      expect(source, file).not.toContain("order.party?.legalName ?? ''")
    }
  })

  it('M-59 "Who can see it" (the Files tab hands the window its party) and Money\'s "All money of …" say the short name', () => {
    expect(read('./view/FilesTab.tsx')).toContain('const party = order.party ? { name: customerNameOf(order) ?? order.party.legalName } : null')
    const invoices = read('./money/view/InvoicesSection.tsx')
    expect(invoices).toContain("t('money.allMoney', { customer: customerNameOf(order) ?? order.party.legalName })")
    expect(invoices).not.toContain("t('money.allMoney', { customer: order.party.legalName })")
  })

  it('brand wall: the name is the order\'s OWN customer (the order read\'s party), no new read and no other party', () => {
    for (const file of ['./customer-name.ts', './view/overview/FactsCard.tsx', './view/overview/LinkedCard.tsx']) expect(read(file), file).not.toMatch(/fetch\(|api\.(get|post)|parties\//)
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
  it('the Line cell\'s second line: "8 pieces", "1 piece · made to measure" (prototype rec.js:371)', () => {
    expect(table).toContain("quiet.push(<span key=\"sub\">{[t('lines.head.pieces', { count }), mtm ? f('owr.lines.mtm') : null].filter(Boolean).join(' · ')}</span>)")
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
