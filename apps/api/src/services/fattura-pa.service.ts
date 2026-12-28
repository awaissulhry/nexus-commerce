/**
 * F.4 — FatturaPA XML readiness for SDI (Sistema di Interscambio).
 *
 * Italian B2B sales must be invoiced electronically via SDI in
 * FatturaPA XML format (schema v1.2.2). Most merchants don't talk
 * to SDI directly — they go through a commercial intermediary
 * (Aruba, Fatture in Cloud, TeamSystem, etc.) that handles SDI
 * authentication + retry + acknowledgement (ricevuta).
 *
 * Scope of this commit:
 *   ✓ Generate FatturaPA XML for a B2B order from F.1+F.2 data
 *   ✓ Endpoint to download the XML for manual upload to whichever
 *     service the operator uses
 *   ✓ Stub the dispatch API (env-flag-gated; commercial-provider
 *     integration is its own engagement)
 *   ✓ Mark FiscalInvoice.sdiStatus when dispatched
 *
 * Out of scope (follow-up):
 *   - Real SDI dispatch to a specific commercial provider
 *   - Inbound ricevuta handling (NS / RC / MC / NE responses)
 *   - Bollo virtuale calculation (€2 stamp duty for invoices
 *     >€77.47 without VAT — needs an additional schema field)
 *   - Multi-currency conversion to EUR (FatturaPA mandates EUR)
 *
 * Validation: the schema is strict about element ordering and
 * required vs optional. This commit produces structurally valid
 * XML for the B2B case (Cessionario with VAT number); B2C
 * "Privato" and PA "B2G" variants are stubs that throw "not
 * implemented" because their required fields differ.
 *
 * IMPORTANT: validate against the real SDI sandbox before
 * production use. The XML structure is rigid; field-level
 * formatting (decimal separator, date format, character set)
 * will reject otherwise-correct invoices. Aruba's sandbox is the
 * usual test bed.
 */

import prisma from '../db.js'
import { getInvoiceForOrder } from './fiscal-invoice.service.js'
import { getCreditNoteForRefund } from './credit-note.service.js'
import { logger } from '../utils/logger.js'
import { requireFatturaPaIssuer } from './business-identity.service.js'
import { businessPlace } from './numbers/period.js'
import { bolloOf, drawnCreditNote, drawnInvoice, PaperRefused, pieceDecimals, printedDay, reasonWithoutVat, stampOf, type Drawn } from './fiscal-paper.js'
import { keptWords, latin, listWords, partsMissing, streetOf, vatIdOf, type PaperBuyer, type PaperWords } from './orders/paper-buyer.js'
import { printedBuyer, type PrintedOrder } from './orders/printed-buyer.js'

const ENABLED = process.env.NEXUS_ENABLE_SDI_DISPATCH === 'true'

// The issuer is read per call: requireFatturaPaIssuer() (business-identity.service) — Xavia's NEXUS_ISSUER_*, each
// required, never a placeholder; any other business refused.

function escapeXml(s: unknown): string {
  if (s == null) return ''
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function fmtDecimal(n: number): string {
  // FatturaPA uses '.' decimal separator with 2 decimals.
  return n.toFixed(2)
}

/**
 * The lines, the sums by VAT rate and the total of an XML. `kept`: the paper has its sums (what the buyer paid); a discount
 * stands on its line (ScontoMaggiorazione, for one piece), so that (price − discount) × pieces is the line's sum. A paper that
 * says the goods only is written as it always was: two decimals for a piece, the VAT worked out from the base.
 */
function xmlAmounts(paper: Drawn, kept: boolean) {
  const rates = [...paper.byRate.entries()].map(([rate, sum]) => ({ rate, net: sum.net, vat: kept ? sum.vat : (sum.net * rate) / 100 }))
  return {
    lines: paper.lines.map((l, i) => ({ i: i + 1, name: l.name, qty: l.pieces, unit: kept ? pieceDecimals(l.eachNet) : fmtDecimal(l.eachNet), discount: l.eachDiscountNet > 0 ? pieceDecimals(l.eachDiscountNet) : null, net: l.net, vatRatePct: l.vatPercent })),
    rates,
    total: kept ? paper.gross : paper.lines.reduce((s, l) => s + l.net, 0) + rates.reduce((s, r) => s + r.vat, 0),
  }
}

/**
 * The XML is always in euro: an amount in pounds would stand there as euros. A number with kept sums knows its money; a paper
 * that says the goods only is as it always was, and Insights › Tax names it (insights/wrong-papers.ts).
 */
function requireEuro(currency: string | undefined): void {
  if ((currency ?? 'EUR') !== 'EUR') throw new PaperRefused(`The buyer paid in ${currency}, and an electronic invoice must be in euro. Nexus does not choose the exchange rate: your accountant makes this one.`)
}

function vatBare(vat: string): string {
  // Strip an "IT" prefix if present — IdPaese carries the country
  // code separately.
  return vat.replace(/^IT/i, '')
}

/** Letters and lengths as the file allows them. */
const inFile = (words: string, most: number): string => (latin(words) ?? '').slice(0, most).trim()

/** The buyer's block. What nobody knows is said in words, never filled in. */
function buyerBlock(buyer: PaperBuyer): { name: string; address: string } {
  const missing = partsMissing(buyer)
  if (missing.length) throw new PaperRefused(`The ${listWords(missing)} of the buyer ${missing.length > 1 ? 'are' : 'is'} not on this paper, and the tax office takes no electronic invoice without. Your accountant makes this one.`)
  if ([buyer.name, streetOf(buyer), buyer.city].some((words) => latin(words!) === null)) throw new PaperRefused('The tax office takes only Latin letters, and this buyer is written in other ones. Your accountant makes this one.')
  // Outside Italy the postcode is five zeros, and the real one stands with the street (rule of the tax office).
  const italy = buyer.country === 'IT'
  // 60 signs at most: the second line only when both fit (the printed page has both).
  const [line1, whole] = [buyer.street!, streetOf(buyer)].map((street) => latin(italy ? street : `${buyer.postalCode} ${street}`)!)
  return {
    name: inFile(buyer.name!, 80),
    address: [
      `<Indirizzo>${escapeXml(inFile(whole.length <= 60 ? whole : line1, 60))}</Indirizzo>`, `<CAP>${escapeXml(italy ? buyer.postalCode : '00000')}</CAP>`, `<Comune>${escapeXml(inFile(buyer.city!, 60))}</Comune>`,
      ...(buyer.province ? [`<Provincia>${escapeXml(buyer.province)}</Provincia>`] : []), `<Nazione>${escapeXml(buyer.country)}</Nazione>`,
    ].join('\n        '),
  }
}

interface XmlOrder { fiscalKind: string | null; partitaIva: string | null; codiceDestinatario: string | null; pecEmail: string | null }
const sdiCode = (code: string | null): string | null => (code?.length === 7 ? code : null)
/**
 * Whose tax number, and where the file goes. Italy: the seven signs of the company, else zeros and its PEC. Another country: the
 * letters of the VAT number are the country, a private buyer has seven zeros, and the file goes to XXXXXXX (rule of the format).
 */
function buyerTax(order: XmlOrder, buyer: PaperBuyer): { country: string; code: string; sdi: string; pec: string | null } {
  const { country, code } = order.partitaIva ? vatIdOf(order.partitaIva, buyer.country) : { country: buyer.country!, code: '0000000' }
  const typed = sdiCode(order.codiceDestinatario), own = typed === '0000000' ? null : typed
  return { country, code, sdi: own ?? (country === 'IT' ? '0000000' : 'XXXXXXX'), pec: country === 'IT' && !own ? order.pecEmail : null }
}
/** The same for a number from before: every buyer as an Italian one, as its file always said it. */
const buyerTaxAsPrinted = (order: XmlOrder): ReturnType<typeof buyerTax> => ({ country: 'IT', code: vatBare(order.partitaIva!), sdi: sdiCode(order.codiceDestinatario) ?? '0000000', pec: order.pecEmail })
/** Whom an electronic invoice is made for: a company with its VAT number, or a private buyer in another country. */
function requireXmlBuyer(order: XmlOrder, words: PaperWords | null): void {
  if (order.fiscalKind !== 'B2B' && words?.buyer.country && words.buyer.country !== 'IT') return
  if (order.fiscalKind !== 'B2B') throw new PaperRefused(`${order.fiscalKind === 'B2C' ? 'This buyer is a private person in Italy.' : 'Nobody marked this buyer in Italy as a company.'} Nexus makes the electronic invoice only for companies and for buyers in another country.`)
  if (!order.partitaIva) throw new PaperRefused('This company has no VAT number (partita IVA). Open the order and press “Add tax data”: the tax code alone is not enough for a company.')
}

/** The same for a number from before: as its file said it, with "N/A" for what was not found (printed-buyer.ts). */
function buyerBlockAsPrinted(order: PrintedOrder, issuedAt: Date): { name: string; address: string } {
  const { xml: was } = printedBuyer(order, issuedAt)
  return {
    name: was.name,
    address: [
      `<Indirizzo>${escapeXml(was.street)}</Indirizzo>`, `<CAP>${escapeXml(was.postalCode)}</CAP>`, `<Comune>${escapeXml(was.city)}</Comune>`,
      ...(was.province === null ? [] : [`<Provincia>${escapeXml(was.province)}</Provincia>`]), `<Nazione>${escapeXml(was.country)}</Nazione>`,
    ].join('\n        '),
  }
}

/** "Giacca da moto (SKU)"; the SKU alone for a number from before, and for the shipping. */
const lineWords = (name: string, words: PaperWords | null): string => {
  const title = words?.titles[name]
  return title ? inFile(`${latin(title) ?? title.replace(/[^\x20-\x7e\xa0-\xff]/g, '').trim()} (${name})`, 1000) : name
}

/** One letter for each year from 2027 to 2051. No C: the credit notes of 2026 begin with it. After 2051 this needs a new rule. */
const YEAR_LETTERS = 'ABDEFGHIJKLMNOPQRSTUVWXYZ'
/** Four signs of 36 behind the letter: "0001" to "TZZZ" for invoices (1,399,679 in a year), "U001" to "ZZZZ" for credit notes (279,935). */
const FIRST_NOTE = 30 * 36 ** 3
/**
 * The five signs in the name of an electronic file, the same as its ProgressivoInvio. The exchange office takes a name only once, and
 * the numbers of each year begin at 1 again: so the year stands in the name, from 2027 on. (Until then it did not: invoice 1 of 2027
 * would have had the name of invoice 1 of 2026.) A paper of 2026 or before keeps the name it always had, "00001" or "C0001": it may be
 * sent already. A number that has no place is refused, never cut: a cut name is the name of another paper.
 */
export function fileMark(kind: 'INVOICE' | 'CREDIT_NOTE', fiscalYear: number, sequence: number): string {
  const note = kind === 'CREDIT_NOTE', before = fiscalYear < 2027
  const letter = before ? (note ? 'C' : '') : YEAR_LETTERS[fiscalYear - 2027]
  const after = !before && note ? FIRST_NOTE : 0
  const end = !before && !note ? FIRST_NOTE : 36 ** (5 - (letter ?? '').length)
  if (letter === undefined || !Number.isInteger(sequence) || sequence < 1 || after + sequence >= end) {
    throw new PaperRefused(`Nexus has no file name for ${note ? 'credit note' : 'invoice'} ${sequence} of ${fiscalYear}: the tax office allows five signs, and they are used up. Tell the people who look after Nexus.`)
  }
  return letter + (after + sequence).toString(36).toUpperCase().padStart(5 - letter.length, '0')
}

export interface FatturaPaResult {
  xml: string
  filename: string
  invoiceNumber: string
  fiscalYear: number
  sequenceNumber: number
}

/**
 * Generate FatturaPA XML for a B2B order that has its invoice.
 * READ ONLY: without one it is refused, and no number is taken.
 */
export async function generateFatturaPaXml(orderId: string): Promise<FatturaPaResult> {
  // O3 — the cedente: Xavia's NEXUS_ISSUER_*, all set; never another business's sale, never a placeholder.
  const ISSUER = requireFatturaPaIssuer()
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true, fiscalInvoice: { select: { words: true } } },
  })
  if (!order) throw new Error(`Order ${orderId} not found`)

  // The electronic invoice carries the number of the invoice; it never takes one itself.
  const inv = await getInvoiceForOrder(orderId)
  if (!inv) throw new PaperRefused('This order has no invoice yet. Make the invoice first: then it has a number, and the electronic invoice can carry it.')
  // Who buys and what each line is called, kept with the number; a number from before says it as it always did.
  const words = keptWords(order.fiscalInvoice?.words)
  requireXmlBuyer(order, words)
  requireEuro(inv.sums?.currency)
  // Why a line has 0 % VAT: without it the tax office refuses the file.
  const noVat = reasonWithoutVat(order.items, inv.sums)

  // Filename per SDI convention:
  //   {country}{vat}_{progressive}.xml
  const progressive = fileMark('INVOICE', inv.fiscalYear, inv.sequenceNumber)
  const filename = `${ISSUER.countryCode}${vatBare(ISSUER.vatNumber)}_${progressive}.xml`

  const buyer = words ? buyerBlock(words.buyer) : buyerBlockAsPrinted(order, inv.issuedAt)

  // The amounts: kept with the number; without kept sums the goods only, by the rule of its moment (fiscal-paper.ts).
  const paper = drawnInvoice(inv, order)
  const { lines, rates, total } = xmlAmounts(paper, !!inv.sums)

  // Stamp duty: the block DatiBollo. The buyer never paid it, so it does not raise the total; on a number from before it did.
  const bolloAmount = words ? stampOf(paper, order.items) : bolloOf(paper)
  const bolloApplies = bolloAmount > 0
  const grandTotal = words ? total : total + bolloAmount
  const tax = words ? buyerTax(order, words.buyer) : buyerTaxAsPrinted(order)

  const day = printedDay(inv, (await businessPlace()).timeZone)

  // FatturaPA v1.2.2 (FPR12 = privati [B2B]).
  // Element ordering matters; do NOT reorder.
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="FPR12" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <FatturaElettronicaHeader>
    <DatiTrasmissione>
      <IdTrasmittente>
        <IdPaese>${escapeXml(ISSUER.countryCode)}</IdPaese>
        <IdCodice>${escapeXml(vatBare(ISSUER.vatNumber))}</IdCodice>
      </IdTrasmittente>
      <ProgressivoInvio>${escapeXml(progressive)}</ProgressivoInvio>
      <FormatoTrasmissione>FPR12</FormatoTrasmissione>
      <CodiceDestinatario>${escapeXml(tax.sdi)}</CodiceDestinatario>
${tax.pec ? `      <PECDestinatario>${escapeXml(tax.pec)}</PECDestinatario>\n` : ''}    </DatiTrasmissione>
    <CedentePrestatore>
      <DatiAnagrafici>
        <IdFiscaleIVA>
          <IdPaese>${escapeXml(ISSUER.countryCode)}</IdPaese>
          <IdCodice>${escapeXml(vatBare(ISSUER.vatNumber))}</IdCodice>
        </IdFiscaleIVA>
        <CodiceFiscale>${escapeXml(ISSUER.fiscalCode)}</CodiceFiscale>
        <Anagrafica>
          <Denominazione>${escapeXml(ISSUER.name)}</Denominazione>
        </Anagrafica>
        <RegimeFiscale>${escapeXml(ISSUER.regime)}</RegimeFiscale>
      </DatiAnagrafici>
      <Sede>
        <Indirizzo>${escapeXml(ISSUER.address)}</Indirizzo>
        <CAP>${escapeXml(ISSUER.postalCode)}</CAP>
        <Comune>${escapeXml(ISSUER.city)}</Comune>
        <Provincia>${escapeXml(ISSUER.province)}</Provincia>
        <Nazione>${escapeXml(ISSUER.country)}</Nazione>
      </Sede>
    </CedentePrestatore>
    <CessionarioCommittente>
      <DatiAnagrafici>
        <IdFiscaleIVA>
          <IdPaese>${escapeXml(tax.country)}</IdPaese>
          <IdCodice>${escapeXml(tax.code)}</IdCodice>
        </IdFiscaleIVA>
${order.codiceFiscale ? `        <CodiceFiscale>${escapeXml(order.codiceFiscale)}</CodiceFiscale>\n` : ''}        <Anagrafica>
          <Denominazione>${escapeXml(buyer.name)}</Denominazione>
        </Anagrafica>
      </DatiAnagrafici>
      <Sede>
        ${buyer.address}
      </Sede>
    </CessionarioCommittente>
  </FatturaElettronicaHeader>
  <FatturaElettronicaBody>
    <DatiGenerali>
      <DatiGeneraliDocumento>
        <TipoDocumento>TD01</TipoDocumento>
        <Divisa>EUR</Divisa>
        <Data>${escapeXml(day)}</Data>
        <Numero>${escapeXml(inv.invoiceNumber)}</Numero>
${bolloApplies ? `        <DatiBollo>
          <BolloVirtuale>SI</BolloVirtuale>
          <ImportoBollo>${fmtDecimal(bolloAmount)}</ImportoBollo>
        </DatiBollo>\n` : ''}        <ImportoTotaleDocumento>${fmtDecimal(grandTotal)}</ImportoTotaleDocumento>
      </DatiGeneraliDocumento>
    </DatiGenerali>
    <DatiBeniServizi>
${lines
  .map(
    (l) => `      <DettaglioLinee>
        <NumeroLinea>${l.i}</NumeroLinea>
        <Descrizione>${escapeXml(lineWords(l.name, words))}</Descrizione>
        <Quantita>${fmtDecimal(l.qty)}</Quantita>
        <PrezzoUnitario>${l.unit}</PrezzoUnitario>
${l.discount ? `        <ScontoMaggiorazione>
          <Tipo>SC</Tipo>
          <Importo>${l.discount}</Importo>
        </ScontoMaggiorazione>\n` : ''}        <PrezzoTotale>${fmtDecimal(l.net)}</PrezzoTotale>
        <AliquotaIVA>${fmtDecimal(l.vatRatePct)}</AliquotaIVA>
${l.vatRatePct === 0 && noVat ? `        <Natura>${noVat.code}</Natura>\n` : ''}      </DettaglioLinee>`,
  )
  .join('\n')}
${rates
  .map(
    ({ rate, net, vat }) => `      <DatiRiepilogo>
        <AliquotaIVA>${fmtDecimal(rate)}</AliquotaIVA>
${rate === 0 && noVat ? `        <Natura>${noVat.code}</Natura>\n` : ''}        <ImponibileImporto>${fmtDecimal(net)}</ImponibileImporto>
        <Imposta>${fmtDecimal(vat)}</Imposta>
        <EsigibilitaIVA>I</EsigibilitaIVA>
${rate === 0 && noVat ? `        <RiferimentoNormativo>${escapeXml(noVat.paper)}</RiferimentoNormativo>\n` : ''}      </DatiRiepilogo>`,
  )
  .join('\n')}
    </DatiBeniServizi>
  </FatturaElettronicaBody>
</p:FatturaElettronica>
`

  return {
    xml,
    filename,
    invoiceNumber: inv.invoiceNumber,
    fiscalYear: inv.fiscalYear,
    sequenceNumber: inv.sequenceNumber,
  }
}

/**
 * Stub for SDI dispatch. Real implementation goes through a
 * commercial intermediary (Aruba / Fatture in Cloud / TeamSystem)
 * — each has its own auth scheme + acknowledgement loop. Until
 * the operator picks one, this commit ships the XML download
 * (manual upload path) and an env-flag-gated dispatch stub.
 *
 * dryRun (default): marks FiscalInvoice.sdiStatus='PENDING' so
 * the operator surface shows the queued state without actually
 * submitting.
 *
 * Real path (NEXUS_ENABLE_SDI_DISPATCH=true): throws
 * NOT_IMPLEMENTED with a path-forward message — the follow-up
 * commit wires whichever provider Xavia picks.
 */
export async function dispatchToSdi(orderId: string): Promise<{
  status: 'PENDING' | 'SENT' | 'NOT_IMPLEMENTED'
  message: string
  invoiceNumber?: string
}> {
  const result = await generateFatturaPaXml(orderId)

  if (!ENABLED) {
    await prisma.fiscalInvoice.update({
      where: { orderId },
      data: { sdiStatus: 'PENDING' },
    })
    logger.info('fattura-pa: dryRun marked PENDING', {
      orderId,
      invoiceNumber: result.invoiceNumber,
    })
    return {
      status: 'PENDING',
      message:
        'dryRun: invoice queued locally with sdiStatus=PENDING. Set NEXUS_ENABLE_SDI_DISPATCH=true and ship the commercial-provider integration to actually submit to SDI.',
      invoiceNumber: result.invoiceNumber,
    }
  }

  return {
    status: 'NOT_IMPLEMENTED',
    message:
      'Real SDI dispatch not implemented in this commit. Follow-up: pick a commercial provider (Aruba / Fatture in Cloud / TeamSystem), wire their REST API + auth, handle the ricevuta callback (NS / RC / MC / NE).',
  }
}

// ── F1.4 — Italian nota di credito (TD04) ────────────────────────────
//
// DPR 633/72 Art. 26: every refund of a sale invoice MUST be matched
// by a credit note, otherwise the VAT remains owed to the state.
//
// FatturaPA differences vs TD01 invoice:
//   - <TipoDocumento>TD04</TipoDocumento>  (resa merce / sconti / abbuoni)
//   - <DatiFattureCollegate> block under <DatiGenerali> referencing
//     the original invoice (IdDocumento + Data)
//   - Amounts kept POSITIVE on TD04 (not negative); the TD04 type
//     itself signals the inverse direction. SDI rejects negative
//     amounts on TD04.
//
// The credit note can be partial (refundCents < invoice total) — the
// only rule is amounts must reconcile against the original.
//
// Active for B2B FatturaPA orders. B2C corrispettivi (telematic
// receipts) use a different correction flow on the cassa fiscale
// hardware; we still allocate a local credit-note number for fiscal
// audit but skip SDI dispatch (sdiStatus='NOT_APPLICABLE').

export interface CreditNoteXmlResult {
  xml: string
  filename: string
  creditNoteNumber: string
  fiscalYear: number
  sequenceNumber: number
  amountCents: number
  currencyCode: string
}

/**
 * Generate a FatturaPA TD04 credit note XML for a refund whose
 * credit note has its number. READ ONLY: no number is taken.
 * Throws when the underlying order is not B2B (no FatturaPA invoice
 * to credit against — operator should use the B2C corrispettivi
 * void flow instead).
 */
export async function generateCreditNoteXml(
  refundId: string,
): Promise<CreditNoteXmlResult> {
  // O3 — the cedente: Xavia's NEXUS_ISSUER_*, all set; never another business's refund, never a placeholder.
  const ISSUER = requireFatturaPaIssuer()
  const refund = await prisma.refund.findUnique({
    where: { id: refundId },
    include: {
      creditNote: { select: { words: true } },
      return: {
        include: {
          order: { include: { items: true } },
        },
      },
    },
  })
  if (!refund) throw new Error(`Refund ${refundId} not found`)
  const order = refund.return?.order
  if (!order) throw new Error(`Refund ${refundId} has no underlying order`)

  const words = keptWords(refund.creditNote?.words)
  requireXmlBuyer(order, words)

  // Lookup the original invoice — TD04 MUST reference it via
  // DatiFattureCollegate. Without an invoice there is nothing to
  // credit; refuse rather than fabricate a reference.
  const originalInvoice = await getInvoiceForOrder(order.id)
  if (!originalInvoice) {
    throw new Error(
      `Order ${order.id} has no FiscalInvoice — credit note cannot reference a non-existent invoice. Issue the invoice first (POST /api/orders/${order.id}/fiscal-invoice).`,
    )
  }

  const cn = await getCreditNoteForRefund(refundId)
  if (!cn) throw new PaperRefused('The credit note of this refund has no number yet. Give it its number first, in the return.')
  requireEuro(cn.sums?.currency)
  const noVat = reasonWithoutVat(order.items, cn.sums)

  // Filename per SDI convention: never the name of an invoice, never the one of another year.
  const progressive = fileMark('CREDIT_NOTE', cn.fiscalYear, cn.sequenceNumber)
  const filename = `${ISSUER.countryCode}${vatBare(ISSUER.vatNumber)}_${progressive}.xml`

  const buyer = words ? buyerBlock(words.buyer) : buyerBlockAsPrinted(order, cn.issuedAt)

  // The credit note is the refunded amount, shared over the lines as they were paid; kept with its number. Without kept sums:
  // the refund's part of the full price of each line, by the rule of its moment.
  const paper = drawnCreditNote(cn, order)
  const { lines, rates, total: grandTotal } = xmlAmounts(paper, !!cn.sums)

  const { timeZone } = await businessPlace()
  // For credit notes the <Numero> field carries the materialised
  // number WITHOUT the "NC-" UI prefix (which we add purely for
  // operator clarity). SDI expects the bare year-scoped sequence.
  const sdiNumero = `${cn.sequenceNumber.toString().padStart(5, '0')}/${cn.fiscalYear}`

  const tax = words ? buyerTax(order, words.buyer) : buyerTaxAsPrinted(order)

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="FPR12" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <FatturaElettronicaHeader>
    <DatiTrasmissione>
      <IdTrasmittente>
        <IdPaese>${escapeXml(ISSUER.countryCode)}</IdPaese>
        <IdCodice>${escapeXml(vatBare(ISSUER.vatNumber))}</IdCodice>
      </IdTrasmittente>
      <ProgressivoInvio>${escapeXml(progressive)}</ProgressivoInvio>
      <FormatoTrasmissione>FPR12</FormatoTrasmissione>
      <CodiceDestinatario>${escapeXml(tax.sdi)}</CodiceDestinatario>
${tax.pec ? `      <PECDestinatario>${escapeXml(tax.pec)}</PECDestinatario>\n` : ''}    </DatiTrasmissione>
    <CedentePrestatore>
      <DatiAnagrafici>
        <IdFiscaleIVA>
          <IdPaese>${escapeXml(ISSUER.countryCode)}</IdPaese>
          <IdCodice>${escapeXml(vatBare(ISSUER.vatNumber))}</IdCodice>
        </IdFiscaleIVA>
        <CodiceFiscale>${escapeXml(ISSUER.fiscalCode)}</CodiceFiscale>
        <Anagrafica>
          <Denominazione>${escapeXml(ISSUER.name)}</Denominazione>
        </Anagrafica>
        <RegimeFiscale>${escapeXml(ISSUER.regime)}</RegimeFiscale>
      </DatiAnagrafici>
      <Sede>
        <Indirizzo>${escapeXml(ISSUER.address)}</Indirizzo>
        <CAP>${escapeXml(ISSUER.postalCode)}</CAP>
        <Comune>${escapeXml(ISSUER.city)}</Comune>
        <Provincia>${escapeXml(ISSUER.province)}</Provincia>
        <Nazione>${escapeXml(ISSUER.country)}</Nazione>
      </Sede>
    </CedentePrestatore>
    <CessionarioCommittente>
      <DatiAnagrafici>
        <IdFiscaleIVA>
          <IdPaese>${escapeXml(tax.country)}</IdPaese>
          <IdCodice>${escapeXml(tax.code)}</IdCodice>
        </IdFiscaleIVA>
${order.codiceFiscale ? `        <CodiceFiscale>${escapeXml(order.codiceFiscale)}</CodiceFiscale>\n` : ''}        <Anagrafica>
          <Denominazione>${escapeXml(buyer.name)}</Denominazione>
        </Anagrafica>
      </DatiAnagrafici>
      <Sede>
        ${buyer.address}
      </Sede>
    </CessionarioCommittente>
  </FatturaElettronicaHeader>
  <FatturaElettronicaBody>
    <DatiGenerali>
      <DatiGeneraliDocumento>
        <TipoDocumento>TD04</TipoDocumento>
        <Divisa>EUR</Divisa>
        <Data>${escapeXml(printedDay(cn, timeZone))}</Data>
        <Numero>${escapeXml(sdiNumero)}</Numero>
        <ImportoTotaleDocumento>${fmtDecimal(grandTotal)}</ImportoTotaleDocumento>
${cn.causale ? `        <Causale>${escapeXml(words ? inFile(cn.causale, 200) : cn.causale)}</Causale>\n` : ''}      </DatiGeneraliDocumento>
      <DatiFattureCollegate>
        <IdDocumento>${escapeXml(originalInvoice.invoiceNumber)}</IdDocumento>
        <Data>${escapeXml(printedDay(originalInvoice, timeZone))}</Data>
      </DatiFattureCollegate>
    </DatiGenerali>
    <DatiBeniServizi>
${lines
  .map(
    (l) => `      <DettaglioLinee>
        <NumeroLinea>${l.i}</NumeroLinea>
        <Descrizione>${escapeXml(lineWords(l.name, words))}</Descrizione>
        <Quantita>${fmtDecimal(l.qty)}</Quantita>
        <PrezzoUnitario>${l.unit}</PrezzoUnitario>
        <PrezzoTotale>${fmtDecimal(l.net)}</PrezzoTotale>
        <AliquotaIVA>${fmtDecimal(l.vatRatePct)}</AliquotaIVA>
${l.vatRatePct === 0 && noVat ? `        <Natura>${noVat.code}</Natura>\n` : ''}      </DettaglioLinee>`,
  )
  .join('\n')}
${rates
  .map(
    ({ rate, net, vat }) => `      <DatiRiepilogo>
        <AliquotaIVA>${fmtDecimal(rate)}</AliquotaIVA>
${rate === 0 && noVat ? `        <Natura>${noVat.code}</Natura>\n` : ''}        <ImponibileImporto>${fmtDecimal(net)}</ImponibileImporto>
        <Imposta>${fmtDecimal(vat)}</Imposta>
        <EsigibilitaIVA>I</EsigibilitaIVA>
${rate === 0 && noVat ? `        <RiferimentoNormativo>${escapeXml(noVat.paper)}</RiferimentoNormativo>\n` : ''}      </DatiRiepilogo>`,
  )
  .join('\n')}
    </DatiBeniServizi>
  </FatturaElettronicaBody>
</p:FatturaElettronica>
`

  return {
    xml,
    filename,
    creditNoteNumber: cn.creditNoteNumber,
    fiscalYear: cn.fiscalYear,
    sequenceNumber: cn.sequenceNumber,
    amountCents: cn.amountCents,
    currencyCode: cn.currencyCode,
  }
}

/**
 * Stub for credit-note SDI dispatch. Mirrors dispatchToSdi() — the
 * commercial-provider integration is the same call shape; only the
 * XML payload differs (TD04 vs TD01).
 */
export async function dispatchCreditNoteToSdi(refundId: string): Promise<{
  status: 'PENDING' | 'SENT' | 'NOT_IMPLEMENTED'
  message: string
  creditNoteNumber?: string
}> {
  const result = await generateCreditNoteXml(refundId)

  if (!ENABLED) {
    await prisma.creditNote.update({
      where: { refundId },
      data: { sdiStatus: 'PENDING' },
    })
    logger.info('credit-note: dryRun marked PENDING', {
      refundId,
      creditNoteNumber: result.creditNoteNumber,
    })
    return {
      status: 'PENDING',
      message:
        'dryRun: credit note queued locally with sdiStatus=PENDING. Set NEXUS_ENABLE_SDI_DISPATCH=true and ship the commercial-provider integration to actually submit to SDI.',
      creditNoteNumber: result.creditNoteNumber,
    }
  }

  return {
    status: 'NOT_IMPLEMENTED',
    message:
      'Real SDI TD04 dispatch not implemented in this commit. Follow-up: pick a commercial provider, wire REST API + auth, handle the ricevuta callback (NS / RC / MC / NE).',
  }
}
