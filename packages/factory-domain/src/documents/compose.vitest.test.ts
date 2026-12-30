import { describe, expect, it } from 'vitest'
import { ValidationError } from '../core/errors'
import { composeDocument, documentProblems, pageLabel } from './compose'
import { DDT_PARTY_WORDS_PER_REASON, ddtPartyHeading, DOCUMENT_WORDS } from './i18n'
import type { CompanyLegal, DdtReason, DocumentInput } from './model'
import { attachClock, clockOf, DOCUMENT_TYPES, paperLanguageOf, PRICED_DOCUMENT_TYPES, pricedDocument } from './model' // B-CP-015

/*
 * Every company, person, tax number and address here is FAKE (as in the FatturaPA fixtures): the Partita IVA uses
 * office code 000, which no tax office has.
 */
const COMPANY: CompanyLegal = {
  legalName: 'Pelletteria Fittizia S.r.l.',
  tradeName: 'Fittizia',
  address: { line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' },
  vatNumber: 'IT12345670009',
  fiscalCode: '12345670009',
  reaOffice: 'MI',
  reaNumber: '0000001',
  shareCapital: '10000.00',
  currency: 'EUR',
  soleShareholder: true,
  pec: 'amministrazione@pec.pelletteria-fittizia.example',
  documentFooter: 'Made up for tests',
}
const CUSTOMER = {
  name: 'Motoabbigliamento Immaginario S.p.A.',
  address: { line1: 'Viale delle Prove 42', postalCode: '40121', city: 'Bologna', province: 'BO', country: 'IT' },
  vatNumber: 'IT76543210009',
  sdiCode: 'FAKE001',
}

const ddt = (fields: Partial<DocumentInput> = {}): DocumentInput => ({
  type: 'DDT',
  language: 'it',
  number: '2026/000143',
  date: '2026-10-28',
  currency: 'EUR',
  company: COMPANY,
  party: CUSTOMER,
  references: [{ kind: 'CUSTOMER_ORDER', number: 'PO-7781', date: '2026-10-01' }],
  lines: [
    { code: 'JKT-01', description: 'Giacca in pelle bovina nera, taglia 50', quantity: '2', uom: 'PCS' },
    { code: 'GLV-02', description: 'Guanti in pelle, marrone, taglia L', quantity: '10', uom: 'PAIR' },
  ],
  transport: {
    reason: 'SALE',
    transportBy: 'CARRIER',
    carrier: { name: 'Trasporti Esempio S.r.l.', address: { line1: 'Via del Porto 3', postalCode: '40100', city: 'Bologna', country: 'IT' }, vatNumber: 'IT11111110009' },
    startAt: '2026-10-28T13:30:00Z',
    appearance: 'Scatole di cartone',
    packages: 3,
    grossWeightKg: '12.500',
    netWeightKg: '10.2',
    freight: 'FREE',
    destination: { name: 'Magazzino Est', line1: 'Via Esempio 9', postalCode: '40128', city: 'Bologna', province: 'BO', country: 'IT' },
  },
  ...fields,
})

const invoice = (fields: Partial<DocumentInput> = {}): DocumentInput => ({
  type: 'INVOICE_COPY',
  language: 'it',
  number: '2026/0101',
  date: '2026-10-05',
  currency: 'EUR',
  company: COMPANY,
  party: CUSTOMER,
  lines: [
    { code: 'JKT-01', description: 'Giacca in pelle', quantity: '2', uom: 'PCS', unitPrice: '250', amountMinor: 50000, vatRate: '22' },
    { description: 'Riparazione', quantity: '1', uom: 'PCS', unitPrice: '40.5', discountPercent: '10', amountMinor: 3645, vatRate: '22' },
  ],
  totals: { netMinor: 53645, vat: [{ rate: '22', taxableMinor: 53645, vatMinor: 11802 }], grossMinor: 65447 },
  invoice: { kind: 'TD01', sdiId: '9999999999', dueDate: '2026-11-04' },
  paymentTerms: 'Bonifico 30 gg',
  ...fields,
})

const factsOf = (document: ReturnType<typeof composeDocument>) => Object.fromEntries(document.facts.map((fact) => [fact.label, fact.value]))

describe('the company legal block (c.c. art. 2250)', () => {
  it('c.c. art. 2250: prints the registered office, register office and number, REA, paid-up capital and single shareholder under the name', () => {
    const document = composeDocument(ddt())
    expect(document.issuer).toEqual({
      heading: 'Mittente (cedente)',
      name: 'Pelletteria Fittizia S.r.l.',
      lines: [
        'Sede legale: Via dei Conciatori Finti 1, 20121 Milano (MI)',
        'P. IVA IT12345670009 · C.F. 12345670009',
        'Registro Imprese di MI n. 12345670009 · REA MI-0000001',
        'Capitale sociale versato € 10.000,00 · Società con socio unico',
        'PEC: amministrazione@pec.pelletteria-fittizia.example',
      ],
    })
  })

  it('c.c. art. 2250: repeats the legal line in every page footer, in English too', () => {
    expect(composeDocument(ddt()).footer).toEqual({
      legal:
        'Pelletteria Fittizia S.r.l. · Sede legale: Via dei Conciatori Finti 1, 20121 Milano (MI) · P. IVA IT12345670009 · REA MI-0000001 · ' +
        'Capitale sociale versato € 10.000,00 · Società con socio unico',
      text: 'Made up for tests',
      page: 'Pagina {page} di {pages}',
      continued: 'segue',
    })
    const english = composeDocument(ddt({ language: 'en' }))
    expect(english.footer.legal).toBe(
      'Pelletteria Fittizia S.r.l. · Registered office: Via dei Conciatori Finti 1, 20121 Milano (MI) · VAT no. IT12345670009 · REA MI-0000001 · ' +
        'Paid-up share capital €10,000.00 · Single-shareholder company',
    )
    expect(english.issuer.lines[2]).toBe('Companies Register of MI no. 12345670009 · REA MI-0000001')
    expect(pageLabel(english.footer.page, 2, 3)).toBe('Page 2 of 3')
  })

  it('c.c. art. 2250: says "in liquidazione" after the name, and prints no capital or single shareholder it does not know', () => {
    const company = { ...COMPANY, inLiquidation: true, shareCapital: null, soleShareholder: null }
    const document = composeDocument(ddt({ company }))
    expect(document.issuer.name).toBe('Pelletteria Fittizia S.r.l. in liquidazione')
    expect(document.issuer.lines.join('\n')).not.toMatch(/Capitale|socio unico/)
    expect(document.footer.legal).toMatch(/^Pelletteria Fittizia S\.r\.l\. in liquidazione · /)
  })

  it('c.c. art. 2250 c. 3 and c. 4: a company in liquidation with a single shareholder says both, in the header and every footer', () => {
    const company = { ...COMPANY, inLiquidation: true, soleShareholder: true }
    const italian = composeDocument(ddt({ company }))
    expect(italian.issuer.name).toBe('Pelletteria Fittizia S.r.l. in liquidazione')
    expect(italian.issuer.lines).toContain('Capitale sociale versato € 10.000,00 · Società con socio unico')
    expect(italian.footer.legal).toMatch(/^Pelletteria Fittizia S\.r\.l\. in liquidazione · .* · Società con socio unico$/)
    const english = composeDocument(ddt({ company, language: 'en' }))
    expect(english.issuer.name).toBe('Pelletteria Fittizia S.r.l. in liquidation')
    expect(english.footer.legal).toMatch(/ · Single-shareholder company$/)
    // A company that is neither says nothing about either.
    const plain = composeDocument(ddt({ company: { ...COMPANY, inLiquidation: false, soleShareholder: false } }))
    expect(JSON.stringify(plain)).not.toMatch(/liquidazione|socio unico/)
  })

  it('c.c. art. 2250: refuses a document while the company lacks its registered office, VAT number, codice fiscale or REA', () => {
    const company = { ...COMPANY, address: null, vatNumber: null, fiscalCode: '', reaOffice: 'MI', reaNumber: null }
    expect(documentProblems(ddt({ company })).map((problem) => problem.path)).toEqual(['company/address', 'company/vatNumber', 'company/fiscalCode', 'company/rea'])
    expect(() => composeDocument(ddt({ company }))).toThrow(ValidationError)
  })
})

describe('the DDT (DPR 472/1996)', () => {
  it('DPR 472/1996: prints the number, date, recipient, place of delivery, carrier and the goods with their quantities, and no prices', () => {
    const document = composeDocument(ddt())
    expect(document.title).toBe('Documento di trasporto (DDT)')
    expect(document.layout).toBe('DDT/1')
    expect(document.identity).toEqual([
      { label: 'Numero', value: '2026/000143' },
      { label: 'Data', value: '28/10/2026' },
    ])
    expect(document.blocks).toEqual([
      { heading: 'Destinatario (cessionario)', lines: ['Motoabbigliamento Immaginario S.p.A.', 'Viale delle Prove 42, 40121 Bologna (BO)', 'P. IVA IT76543210009'] },
      { heading: 'Luogo di destinazione', lines: ['Magazzino Est', 'Via Esempio 9, 40128 Bologna (BO)'] },
      { heading: 'Vettore', lines: ['Trasporti Esempio S.r.l.', 'Via del Porto 3, 40100 Bologna', 'P. IVA IT11111110009'] },
    ])
    expect(document.table.columns.map((column) => column.label)).toEqual(['Codice', 'Descrizione dei beni (natura e qualità)', 'Q.tà', 'U.M.'])
    expect(document.table.rows).toEqual([
      ['JKT-01', 'Giacca in pelle bovina nera, taglia 50', '2', 'pz'],
      ['GLV-02', 'Guanti in pelle, marrone, taglia L', '10', 'paia'],
    ])
    expect(document.totals).toEqual([])
    expect(document.signatures).toEqual(['Firma del conducente', 'Firma del vettore', 'Firma del destinatario'])
  })

  it('DPR 472/1996: prints the reason, who carries the goods, the start date and time (Rome), the appearance, packages and weights', () => {
    expect(factsOf(composeDocument(ddt()))).toEqual({
      'Vs. ordine': 'PO-7781 del 01/10/2026',
      'Causale del trasporto': 'Vendita',
      'Trasporto a cura del': 'Vettore',
      'Inizio trasporto (data e ora)': '28/10/2026 14:30',
      'Aspetto esteriore dei beni': 'Scatole di cartone',
      'Numero colli': '3',
      'Peso lordo (kg)': '12,5',
      'Peso netto (kg)': '10,2',
      Porto: 'Franco',
    })
    expect(factsOf(composeDocument(ddt({ language: 'en' })))).toMatchObject({
      'Reason for transport': 'Sale',
      'Transport by': 'Carrier',
      'Start of transport (date and time)': '28 Oct 2026, 14:30',
      'External appearance of the goods': 'Scatole di cartone',
      'Number of packages': '3',
      'Gross weight (kg)': '12.5',
    })
    // Summer time: 2026-07-01 08:00 UTC is 10:00 in Rome.
    const summer = ddt({ transport: { ...ddt().transport!, startAt: '2026-07-01T08:00:00Z' } })
    expect(factsOf(composeDocument(summer))['Inizio trasporto (data e ora)']).toBe('01/07/2026 10:00')
    // A company in Lahore: its own clock, and nothing of it in the company's data (no fingerprint and no kept copy changes by it).
    const lahore = attachClock({ ...COMPANY }, 'Asia/Karachi')
    expect(factsOf(composeDocument({ ...summer, company: lahore }))['Inizio trasporto (data e ora)']).toBe('01/07/2026 13:00')
    expect(JSON.stringify(lahore)).toBe(JSON.stringify(COMPANY))
    expect([clockOf(lahore), clockOf(COMPANY), clockOf({ ...lahore })]).toEqual(['Asia/Karachi', 'Europe/Rome', 'Europe/Rome'])
    const other = ddt({ transport: { ...ddt().transport!, reason: 'OTHER', reasonText: 'Mostra campionario' } })
    expect(factsOf(composeDocument(other))['Causale del trasporto']).toBe('Mostra campionario')
    const work = ddt({ transport: { ...ddt().transport!, reason: 'WORK_ON_ACCOUNT', reasonText: 'cucitura' } })
    expect(factsOf(composeDocument(work))['Causale del trasporto']).toBe('Conto lavorazione - cucitura')
  })

  it('W2b (B-W2b-19): the party is the "cessionario" only when the goods are sold to it; one switch prints W1\'s words on every DDT', () => {
    const headingOf = (reason: DdtReason, language: 'it' | 'en' = 'it') => composeDocument(ddt({ language, transport: { ...ddt().transport!, reason, reasonText: reason === 'OTHER' ? 'Mostra' : null } })).blocks[0]!.heading
    expect(headingOf('SALE')).toBe('Destinatario (cessionario)')
    for (const reason of ['WORK_ON_ACCOUNT', 'RETURN_FROM_WORK', 'RETURN', 'ON_APPROVAL', 'REPAIR', 'SAMPLE', 'TRANSFER', 'OTHER'] as const) expect(headingOf(reason)).toBe('Destinatario')
    expect(headingOf('SALE', 'en')).toBe('Recipient (consignee)')
    expect(headingOf('REPAIR', 'en')).toBe('Recipient')
    // The switch off: W1's words whatever the reason (until the accountant confirms the wording per reason).
    expect(ddtPartyHeading(DOCUMENT_WORDS.it, 'REPAIR', false)).toBe('Destinatario (cessionario)')
    expect(ddtPartyHeading(DOCUMENT_WORDS.it, 'REPAIR', true)).toBe('Destinatario')
    expect(DDT_PARTY_WORDS_PER_REASON).toBe(true)
  })

  it('W2b (B-W2b-19): names the record a DDT for another reason travels with: processing order, supplier claim, repair, RMA', () => {
    const references = [
      { kind: 'SUBCONTRACT_ORDER' as const, number: 'SC-0001', date: '2026-10-20' },
      { kind: 'SUPPLIER_CLAIM' as const, number: 'CLM-0002' },
      { kind: 'REPAIR_ORDER' as const, number: 'REP-0003' },
      { kind: 'RETURN_AUTHORISATION' as const, number: 'RMA-0004' },
    ]
    expect(factsOf(composeDocument(ddt({ references })))).toMatchObject({
      'Ordine di lavorazione': 'SC-0001 del 20/10/2026',
      'Reclamo al fornitore': 'CLM-0002',
      Riparazione: 'REP-0003',
      'Autorizzazione al reso (RMA)': 'RMA-0004',
    })
    expect(factsOf(composeDocument(ddt({ references, language: 'en' })))).toMatchObject({ 'Processing order': 'SC-0001 of 20 Oct 2026', 'Supplier claim': 'CLM-0002', Repair: 'REP-0003', 'Return authorisation (RMA)': 'RMA-0004' })
  })

  it('DPR 472/1996: refuses a DDT without its transport fields, a carrier\'s name, the recipient\'s address or the goods\' description', () => {
    const transport = { ...ddt().transport!, reason: 'OTHER' as const, reasonText: '', carrier: null, startAt: '2026-10-28 13:30', appearance: ' ', packages: 0, grossWeightKg: '0' }
    expect(documentProblems(ddt({ transport })).map((problem) => problem.path)).toEqual([
      'document/transport/reasonText',
      'document/transport/carrier',
      'document/transport/startAt',
      'document/transport/appearance',
      'document/transport/packages',
      'document/transport/grossWeightKg',
    ])
    expect(documentProblems(ddt({ transport: null })).map((problem) => problem.path)).toEqual(['document/transport'])
    expect(documentProblems(ddt({ party: { name: 'X', address: null } })).map((problem) => problem.path)).toEqual(['document/party/address'])
    expect(documentProblems(ddt({ lines: [{ description: '', quantity: '1.23456', uom: '' }] })).map((problem) => problem.path)).toEqual([
      'document/lines/0/description',
      'document/lines/0/quantity',
      'document/lines/0/uom',
    ])
  })
})

describe('the invoice copy', () => {
  it('says it is a courtesy copy and that the legal invoice is the electronic one sent through SdI, in Italian and English', () => {
    const italian = composeDocument(invoice())
    expect(italian.title).toBe('Fattura - copia di cortesia')
    expect(italian.notices).toEqual([
      "Copia di cortesia, priva di valore fiscale. L'originale è la fattura elettronica trasmessa tramite il Sistema di Interscambio (SdI), " +
        "consultabile nell'area riservata del sito dell'Agenzia delle Entrate.",
    ])
    const english = composeDocument(invoice({ language: 'en' }))
    expect(english.title).toBe('Invoice - courtesy copy')
    expect(english.notices[0]).toMatch(/^Courtesy copy with no fiscal value\. The original is the electronic invoice sent through the Italian exchange system \(SdI\)/)
  })

  it('prints prices, discounts, VAT per line, the totals, the SDI identity and the buyer\'s SDI code', () => {
    const document = composeDocument(invoice())
    expect(document.table.columns.map((column) => column.key)).toEqual(['code', 'description', 'quantity', 'uom', 'unitPrice', 'discount', 'vat', 'amount'])
    expect(document.table.rows).toEqual([
      ['JKT-01', 'Giacca in pelle', '2', 'pz', '250,00', '', '22%', '€ 500,00'],
      ['', 'Riparazione', '1', 'pz', '40,50', '10%', '22%', '€ 36,45'],
    ])
    expect(document.totals).toEqual([
      { label: 'Imponibile', value: '€ 536,45', strong: false },
      { label: 'IVA 22%', value: '€ 118,02', strong: false },
      { label: 'Totale documento', value: '€ 654,47', strong: true },
    ])
    expect(factsOf(document)).toEqual({ 'Tipo documento': 'TD01 Fattura', 'Identificativo SdI': '9999999999', Pagamento: 'Bonifico 30 gg', Scadenza: '04/11/2026' })
    expect(document.blocks[0]!.lines).toContain('Codice destinatario: FAKE001')
  })

  it('refuses totals that do not add up and a line without its VAT rate', () => {
    const totals = { netMinor: 53645, vat: [{ rate: '22', taxableMinor: 53645, vatMinor: 11802 }], grossMinor: 65448 }
    expect(documentProblems(invoice({ totals })).map((problem) => problem.path)).toEqual(['document/totals/grossMinor'])
    const lines = [{ description: 'Senza IVA', quantity: '1', uom: 'PCS', amountMinor: 100 }]
    expect(documentProblems(invoice({ lines, totals: { netMinor: 100, vat: [], grossMinor: 100 } })).map((problem) => problem.path)).toEqual(['document/lines/0/vatRate'])
  })

  it('prints a reverse-charge rate by its nature and a deducted deposit', () => {
    const document = composeDocument(
      invoice({
        language: 'en',
        lines: [{ description: 'Jackets', quantity: '2', uom: 'PCS', unitPrice: '250', amountMinor: 50000, vatRate: '0', vatNature: 'N3.2' }],
        totals: { netMinor: 50000, vat: [{ rate: '0', nature: 'N3.2', taxableMinor: 50000, vatMinor: 0 }], grossMinor: 50000, depositMinor: 15000, dueMinor: 35000 },
      }),
    )
    expect(document.table.rows[0]).toEqual(['', 'Jackets', '2', 'pcs', '250.00', '', 'N3.2', '€500.00'])
    expect(document.totals.map((row) => [row.label, row.value])).toEqual([
      ['Net amount', '€500.00'],
      ['No VAT (N3.2)', '€0.00'],
      ['Document total', '€500.00'],
      ['Deposit already invoiced', '-€150.00'],
      ['Amount due', '€350.00'],
    ])
  })
})

describe('what the invoice paper says of itself and of the payment', () => {
  it('is called what it is: a credit note and a debit note carry their own name, never "Invoice"', () => {
    const named = (kind: 'TD01' | 'TD04' | 'TD05' | 'TD24', language: 'it' | 'en') => composeDocument(invoice({ language, invoice: { kind } })).title
    expect([named('TD01', 'it'), named('TD04', 'it'), named('TD05', 'it'), named('TD24', 'it')]).toEqual(['Fattura - copia di cortesia', 'Nota di credito - copia di cortesia', 'Nota di debito - copia di cortesia', 'Fattura - copia di cortesia'])
    expect([named('TD01', 'en'), named('TD04', 'en'), named('TD05', 'en')]).toEqual(['Invoice - courtesy copy', 'Credit note - courtesy copy', 'Debit note - courtesy copy'])
    expect(composeDocument(invoice({ language: 'en', invoice: { kind: 'TD04' } })).meta.title).toBe('Credit note - courtesy copy 2026/0101')
  })

  const bank = { accountHolder: 'Pelletteria Fittizia S.r.l.', iban: 'IT00X0000000000000000000000', bic: 'FAKEITMMXXX', bankName: 'Banca Finta' }

  it('says where to pay: the bank, the account in groups of four, who holds it, what to write; each part when there are several', () => {
    const one = composeDocument(invoice({ language: 'en', payment: { method: 'MP05', bank, instalments: [{ dueDate: '2026-11-04', amountMinor: 65447 }] } }))
    expect(one.pay).toEqual({ heading: 'How to pay', lines: ['Banca Finta · IT00 X000 0000 0000 0000 0000 000', 'Account holder: Pelletteria Fittizia S.r.l. · BIC: FAKEITMMXXX', 'Please write: 2026/0101'] })
    const two = composeDocument(invoice({ payment: { bank: { iban: bank.iban }, instalments: [{ dueDate: '2026-11-04', amountMinor: 32724 }, { dueDate: '2026-12-04', amountMinor: 32723 }] } }))
    expect(two.pay).toEqual({ heading: 'Come pagare', lines: ['IT00 X000 0000 0000 0000 0000 000', 'Causale: 2026/0101', '€ 327,24 entro il 04/11/2026', '€ 327,23 entro il 04/12/2026'] })
  })

  it('names another way of paying without an account, and says nothing when the paper asks for no money', () => {
    expect(composeDocument(invoice({ language: 'en', payment: { method: 'MP08', bank } })).pay).toEqual({ heading: 'How to pay', lines: ['Payment: Payment card'] })
    expect(composeDocument(invoice({ payment: { method: 'MP05', bank: null } })).pay).toBeUndefined()
    expect(composeDocument(invoice()).pay).toBeUndefined()
  })

  it('says in words why no VAT applies, once per nature', () => {
    const lines = [{ description: 'Giacca', quantity: '1', uom: 'PCS', unitPrice: '500', amountMinor: 50000, vatRate: '0', vatNature: 'N3.2' }]
    const totals = { netMinor: 50000, vat: [{ rate: '0', nature: 'N3.2', taxableMinor: 50000, vatMinor: 0, reason: 'Non imponibile art. 41 DL 331/1993' }], grossMinor: 50000 }
    expect(composeDocument(invoice({ lines, totals })).vatReasons).toEqual(['N3.2: Non imponibile art. 41 DL 331/1993'])
    expect(composeDocument(invoice()).vatReasons).toBeUndefined()
  })

  it('goes out in Italian to who reads Italian, in English to everybody else', () => {
    expect(['it', 'IT', 'it-CH', null, '', undefined].map(paperLanguageOf)).toEqual(['it', 'it', 'it', 'it', 'it', 'it'])
    expect(['en', 'de', 'fr', 'es', 'ur'].map(paperLanguageOf)).toEqual(['en', 'en', 'en', 'en', 'en'])
  })
})

describe('a company outside Italy', () => {
  const abroad: CompanyLegal = {
    legalName: 'Seed Leather Works (made up)',
    address: { line1: 'Plot 0, Made-up Road', postalCode: '', city: 'Sialkot', country: 'PK' },
    vatNumber: null,
    fiscalCode: '0000000-0',
    reaOffice: null,
    reaNumber: null,
    shareCapital: null,
    currency: 'EUR',
  }

  it('prints its papers with an address and one tax number: no Italian register is asked for', () => {
    expect(documentProblems(invoice({ company: abroad }))).toEqual([])
    expect(documentProblems(ddt({ company: abroad }))).toEqual([])
    expect(documentProblems(invoice({ company: { ...abroad, address: null, fiscalCode: null, country: 'PK' } })).map((problem) => problem.path)).toEqual(['company/address', 'company/vatNumber'])
    // The same row in Italy lacks its Italian data.
    expect(documentProblems(invoice({ company: { ...abroad, address: { ...abroad.address!, postalCode: '20121', country: 'IT' } } })).map((problem) => problem.path)).toEqual(['company/vatNumber', 'company/rea'])
  })

  it('its paper is the invoice: no "courtesy copy", no SdI, no FatturaPA kind; its own tax number and register entry', () => {
    const paper = composeDocument(invoice({ language: 'en', company: { ...abroad, reaNumber: 'SECP-0' } }))
    expect(paper.title).toBe('Invoice')
    expect(paper.notices).toEqual([])
    expect(JSON.stringify(paper)).not.toMatch(/courtesy|SdI |exchange system|TD01|REA |DPR/)
    expect(paper.issuer.lines).toEqual(['Registered office: Plot 0, Made-up Road, Sialkot, Pakistan', 'NTN 0000000-0', 'Company register SECP-0'])
    expect(paper.footer.legal).toBe('Seed Leather Works (made up) · Registered office: Plot 0, Made-up Road, Sialkot, Pakistan · NTN 0000000-0 · Company register SECP-0')
    expect(composeDocument(invoice({ language: 'en', company: abroad, invoice: { kind: 'TD04' } })).title).toBe('Credit note')
    expect(composeDocument(ddt({ language: 'en', company: abroad })).title).toBe('Delivery note')
    // Its note names the country of a customer in Italy; between two addresses in Italy nobody needs it.
    const italy = { ...CUSTOMER, address: { line1: 'Via Esempio 9', postalCode: '20121', city: 'Milano', province: 'MI', country: 'IT' } }
    const partyOf = (company: CompanyLegal) => composeDocument(ddt({ language: 'en', company, party: italy })).blocks[0]!.lines.join(' ')
    expect(partyOf(abroad)).toContain('Via Esempio 9, 20121 Milano (MI), Italy')
    expect(partyOf(COMPANY)).not.toContain('Italy')
    // Any country has its name, not only the ones of the short list.
    expect(composeDocument(ddt({ language: 'en', party: { ...italy, address: { ...italy.address, country: 'PK' } } })).blocks[0]!.lines.join(' ')).toContain('Pakistan')
  })

  it('a proforma and a customs invoice of it name no Italian law', () => {
    const proforma = composeDocument({ ...invoice({ language: 'en', company: abroad }), type: 'PROFORMA', invoice: null, proforma: { purpose: 'CUSTOMS' } })
    expect(proforma.notices).toEqual(['Proforma invoice: this document is not an invoice. The invoice is issued when the goods leave.', 'Values stated for customs purposes.'])
    const later = composeDocument({ ...invoice({ language: 'it', company: abroad }), type: 'PROFORMA', invoice: null, proforma: { purpose: 'PREPAYMENT' }, totals: { netMinor: 1000, vat: [], grossMinor: 1000, vatLater: true } })
    expect(later.totals.slice(1).map((row) => row.label)).toEqual(['Imposta', 'Totale senza imposta'])
    // No deposit invoice follows: its money comes off the goods' invoice.
    const asked = (language: 'en' | 'it') => composeDocument({ ...invoice({ language, company: abroad }), type: 'PROFORMA', invoice: null, proforma: { purpose: 'PREPAYMENT' } }).notices[1]
    expect([asked('en'), asked('it')]).toEqual(['Payment request: what is paid is taken off the invoice of the goods.', 'Richiesta di pagamento: quanto pagato sarà tolto dalla fattura della merce.'])
    // From Italy too, when this deposit gets no invoice (a business of the EU); and the words to write at the bank are the deposit's own.
    const italian = (noDepositInvoice: boolean) => composeDocument({ ...invoice({ language: 'en', company: COMPANY }), type: 'PROFORMA', invoice: null, proforma: { purpose: 'PREPAYMENT', noDepositInvoice }, payment: { method: 'MP05', bank: { accountHolder: 'Seed Company A', iban: 'IT60X0542811101000000123456', bic: null, bankName: null }, reference: 'Deposit order SO-0012 D00000042' } })
    expect([italian(true).notices[1], italian(false).notices[1]]).toEqual(['Payment request: what is paid is taken off the invoice of the goods.', 'Payment request: the advance invoice is issued when the payment is received.'])
    expect(JSON.stringify(italian(true))).toContain('Deposit order SO-0012 D00000042')
    const customs = composeDocument({ ...invoice({ language: 'en', company: abroad }), type: 'COMMERCIAL_INVOICE', invoice: null, customs: { exporterEori: 'IT00000000000', reason: 'SALE_OF_GOODS', destinationCountry: 'CH', nonTaxableExport: true } })
    expect(customs.notices).toEqual(['Values declared for customs purposes.'])
  })
})

// ---- B-W2b-GB02 (G150): a self-invoice's copy prints the company as the buyer and the supplier as the seller.
describe('the self-invoice copy (TD16-TD19)', () => {
  it('prints the company under the buyer and the supplier under the seller, as its XML says; an invoice keeps its own', () => {
    for (const kind of ['TD16', 'TD17', 'TD18', 'TD19'] as const) {
      const self = composeDocument(invoice({ invoice: { kind, sdiId: null, dueDate: null } }))
      expect(self.issuer.heading, kind).toBe('Cessionario / committente')
      expect(self.blocks[0]!.heading, kind).toBe('Cedente / prestatore')
    }
    const english = composeDocument(invoice({ language: 'en', invoice: { kind: 'TD17', sdiId: null, dueDate: null } }))
    expect([english.issuer.heading, english.blocks[0]!.heading]).toEqual(['Buyer', 'Seller'])
    const sale = composeDocument(invoice())
    expect([sale.issuer.heading, sale.blocks[0]!.heading]).toEqual(['Cedente / prestatore', 'Cessionario / committente'])
  })
})
// ---- end B-W2b-GB02

describe('quote and purchase order', () => {
  it('prints a quote with its validity and totals, and a PO with its supplier, delivery and the order-number notice', () => {
    const quote = composeDocument({ ...invoice(), type: 'QUOTE', number: 'Q-2026-0007', validUntil: '2026-11-30', invoice: null, references: [{ kind: 'CUSTOMER_ORDER', number: 'RFQ-1' }] })
    expect(quote.title).toBe('Offerta')
    expect(quote.layout).toBe('QUOTE/2')
    expect(quote.blocks[0]!.heading).toBe('Cliente')
    expect(factsOf(quote)).toEqual({ 'Vs. ordine': 'RFQ-1', 'Valida fino al': '30/11/2026', Pagamento: 'Bonifico 30 gg' })
    expect(quote.totals.at(-1)).toEqual({ label: 'Totale offerta', value: '€ 654,47', strong: true })
    expect(quote.notices).toEqual([])

    const order = composeDocument({
      ...invoice(),
      type: 'PURCHASE_ORDER',
      language: 'en',
      number: 'PO-2026-0031',
      invoice: null,
      party: { name: 'Conceria Esempio S.p.A.', address: { line1: 'Via Concia 2', postalCode: '56029', city: 'Santa Croce sull\'Arno', province: 'PI', country: 'IT' } },
      deliveryDate: '2026-11-15',
      deliverTo: { name: 'Plant 1', line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', country: 'IT' },
      lines: [{ code: 'VAC-14', description: 'Cowhide 1.4 mm', quantity: '120.5', uom: 'M2', unitPrice: '18.125', amountMinor: 218406, deliveryDate: '2026-11-15' }],
      totals: { netMinor: 218406, vat: [{ rate: '22', taxableMinor: 218406, vatMinor: 48049 }], grossMinor: 266455 },
    })
    expect(order.title).toBe('Purchase order')
    expect(order.blocks.map((block) => block.heading)).toEqual(['Supplier', 'Deliver to'])
    expect(order.table.rows[0]).toEqual(['VAC-14', 'Cowhide 1.4 mm', '120.5', 'm²', '18.125', '15 Nov 2026', '€2,184.06'])
    expect(order.notices).toEqual(['Please quote this order number on your delivery note and invoice.'])

    // At home no country is named; to a supplier abroad every address says its own, ours at the head and at the foot too.
    const said = (composed: typeof order) => [composed.issuer.lines.join(' '), composed.footer.legal, composed.blocks[0]!.lines.join(' '), composed.blocks[1]!.lines.join(' ')]
    expect(said(order).filter((lines) => /Italy/.test(lines))).toEqual([])
    const abroad = composeDocument({
      ...invoice(),
      type: 'PURCHASE_ORDER',
      language: 'en',
      number: 'PO-2026-0032',
      invoice: null,
      party: { name: 'Beispiel Leder GmbH', address: { line1: 'Musterweg 2', postalCode: '70173', city: 'Stuttgart', country: 'DE' } },
      deliveryDate: '2026-11-15',
      deliverTo: { name: 'Plant 1', line1: 'Via dei Conciatori Finti 1', postalCode: '20121', city: 'Milano', country: 'IT' },
      lines: [{ code: 'VAC-14', description: 'Cowhide 1.4 mm', quantity: '120.5', uom: 'M2', unitPrice: '18.125', amountMinor: 218406, deliveryDate: '2026-11-15' }],
      totals: { netMinor: 218406, vat: [{ rate: '0', taxableMinor: 218406, vatMinor: 0 }], grossMinor: 218406 },
    })
    expect(said(abroad)).toEqual([expect.stringContaining('Italy'), expect.stringContaining('Italy'), expect.stringContaining('Germany'), expect.stringContaining('Italy')])
  })
})

describe('the packing list (B-W1-46, LOG-039)', () => {
  const packingList = (fields: Partial<DocumentInput> = {}): DocumentInput => ({
    type: 'PACKING_LIST',
    language: 'it',
    number: 'SH-2026-00007',
    date: '2026-10-28',
    currency: 'EUR',
    company: COMPANY,
    party: CUSTOMER,
    references: [{ kind: 'SALES_ORDER', number: 'SO-2026-00003' }],
    lines: [
      { code: 'JKT-01', description: 'Giacca in pelle, nero, taglia 50', quantity: '2', uom: 'PCS', parcel: '1' },
      { code: 'JKT-01', description: 'Giacca in pelle, nero, taglia 52', quantity: '1', uom: 'PCS', parcel: '2' },
    ],
    packing: { packages: 2, grossWeightKg: '6.5', shipTo: { name: 'Magazzino Est', line1: 'Via Esempio 9', postalCode: '40128', city: 'Bologna', province: 'BO', country: 'IT' } },
    ...fields,
  })

  it('prints each line with its parcel, the number of parcels, the weight and the place of delivery, and no prices', () => {
    const composed = composeDocument(packingList())
    expect(composed.title).toBe('Distinta colli')
    expect(composed.layout).toBe('PACKING_LIST/1')
    expect(composed.table.columns.map((column) => column.key)).toEqual(['parcel', 'code', 'goods', 'quantity', 'uom'])
    expect(composed.table.rows[1]).toEqual(['2', 'JKT-01', 'Giacca in pelle, nero, taglia 52', '1', 'pz'])
    expect(composed.facts).toEqual([
      { label: 'Ns. ordine', value: 'SO-2026-00003' },
      { label: 'Numero colli', value: '2' },
      { label: 'Peso lordo (kg)', value: '6,5' },
    ])
    expect(composed.blocks.map((block) => block.heading)).toEqual(['Destinatario', 'Luogo di destinazione'])
    expect(composed.totals).toEqual([])
    expect(composed.signatures).toEqual([])
    expect(composeDocument(packingList({ language: 'en' })).title).toBe('Packing list')
  })

  it('refuses a packing list without its parcels or a line without its parcel; the weight may wait', () => {
    expect(documentProblems(packingList({ packing: null }))).toEqual([{ path: 'document/packing', message: 'A packing list says how many parcels there are.', words: { en: 'A packing list says how many parcels there are.', it: 'Una distinta di imballo dice quanti sono i colli.' } }])
    const lines = [{ code: 'JKT-01', description: 'Giacca', quantity: '1', uom: 'PCS' }]
    expect(documentProblems(packingList({ lines, packing: { packages: 0 } }))).toEqual([
      { path: 'document/packing/packages', message: 'Give the number of parcels (at least 1).', words: { en: 'Give the number of parcels (at least 1).', it: 'Scrivi il numero dei colli (almeno 1).' } },
      { path: 'document/lines/0/parcel', message: 'Say which parcel the line is packed in.', words: { en: 'Say which parcel the line is packed in.', it: 'Scegli in quale collo è la riga.' } },
    ])
    expect(composeDocument(packingList({ packing: { packages: 2, grossWeightKg: null } })).facts.map((fact) => fact.label)).toEqual(['Ns. ordine', 'Numero colli'])
  })
})

describe('composition', () => {
  it('is deterministic and plain JSON, with metadata fixed by the input', () => {
    const first = composeDocument(ddt())
    expect(composeDocument(ddt())).toEqual(first)
    expect(JSON.parse(JSON.stringify(first))).toEqual(first)
    expect(first.meta).toEqual({
      title: 'Documento di trasporto (DDT) 2026/000143',
      author: 'Pelletteria Fittizia S.r.l.',
      subject: 'DDT/1 it',
      createdAt: '2026-10-27T23:00:00.000Z',
      keywords: 'DDT 2026/000143 2026-10-28',
    })
  })

  it('marks a sample with its banner, and refuses an unknown type or language', () => {
    expect(composeDocument(ddt({ sample: true })).banner).toBe('ESEMPIO - documento non valido')
    expect(composeDocument(ddt({ language: 'en', sample: true })).banner).toBe('SAMPLE - not a valid document')
    expect(documentProblems({ ...ddt(), type: 'RECEIPT' as never })).toEqual([{ path: 'document/type', message: 'Unknown document type.', words: { en: 'Unknown document type.', it: 'Questo tipo di documento non c’è.' } }])
    expect(documentProblems({ ...ddt(), language: 'de' as never })[0]?.path).toBe('document/language')
  })
})

// ---- B-CP-015 (customer page plan, the money wall D6; review B1): every priced document is born priced --------------------------
describe('pricedDocument: which documents show our selling prices (born priced)', () => {
  it('the quote, the invoice copy, the order confirmation, the proforma and the commercial invoice; never the DDT, the packing list or a purchase order', () => {
    expect(DOCUMENT_TYPES.filter(pricedDocument)).toEqual(['QUOTE', 'INVOICE_COPY', 'ORDER_CONFIRMATION', 'PROFORMA', 'COMMERCIAL_INVOICE'])
    expect(DOCUMENT_TYPES.filter((type) => !pricedDocument(type))).toEqual(['PURCHASE_ORDER', 'DDT', 'PACKING_LIST'])
  })

  it('every document type decides, once (a new type cannot be left out)', () => {
    expect(Object.keys(PRICED_DOCUMENT_TYPES).sort()).toEqual([...DOCUMENT_TYPES].sort())
    for (const type of DOCUMENT_TYPES) expect(typeof PRICED_DOCUMENT_TYPES[type], type).toBe('boolean')
  })

  it('a composed document carries its type, so the store call can ask the rule', () => {
    const composed = composeDocument({ ...ddt(), company: COMPANY })
    expect(composed.type).toBe('DDT')
    expect(pricedDocument(composed.type)).toBe(false)
  })
})
