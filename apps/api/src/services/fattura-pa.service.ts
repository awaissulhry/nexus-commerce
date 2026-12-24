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
import { assignInvoiceNumber, getInvoiceForOrder } from './fiscal-invoice.service.js'
import {
  assignCreditNoteNumber,
  getCreditNoteForRefund,
} from './credit-note.service.js'
import { logger } from '../utils/logger.js'
import { requireFatturaPaIssuer } from './business-identity.service.js'
import { bolloOf, drawPaper, drawUnkeptPaper, PaperRefused, pieceDecimals, reasonWithoutVat, type Drawn } from './fiscal-paper.js'
import { paperRule } from './paper-rule.js'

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
 * The XML is always in euro: an amount in pounds would stand there as euros. Looked at once the business counts what the buyer
 * paid (`kept`: the sums of a number, or the order that gets one now); a paper that says the goods only is as it always was, and
 * Insights › Tax names it (insights/wrong-papers.ts).
 */
async function requireEuro(known: { sums: { currency: string } | null } | null, orderCurrency: string | null): Promise<void> {
  const currency = known ? known.sums?.currency : (await paperRule()).on ? orderCurrency : null
  if ((currency ?? 'EUR') !== 'EUR') throw new PaperRefused(`The buyer paid in ${currency}, and an electronic invoice must be in euro. Nexus does not choose the exchange rate: your accountant makes this one.`)
}

function fmtDate(d: Date): string {
  // YYYY-MM-DD
  return d.toISOString().slice(0, 10)
}

function vatBare(vat: string): string {
  // Strip an "IT" prefix if present — IdPaese carries the country
  // code separately.
  return vat.replace(/^IT/i, '')
}

export interface FatturaPaResult {
  xml: string
  filename: string
  invoiceNumber: string
  fiscalYear: number
  sequenceNumber: number
}

/**
 * Generate FatturaPA XML for a B2B order. Lazy-assigns the F.2
 * invoice number when none has been issued yet.
 */
export async function generateFatturaPaXml(orderId: string): Promise<FatturaPaResult> {
  // O3 — the cedente: Xavia's NEXUS_ISSUER_*, all set; never another business's sale, never a placeholder.
  const ISSUER = requireFatturaPaIssuer()
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true },
  })
  if (!order) throw new Error(`Order ${orderId} not found`)

  if (order.fiscalKind !== 'B2B') {
    throw new Error(
      `Order ${orderId} is not B2B (fiscalKind=${order.fiscalKind ?? 'NULL'}); FatturaPA dispatch is required only for B2B sales. B2C uses corrispettivi (telematic receipts), B2G uses FPA (different schema).`,
    )
  }
  if (!order.partitaIva) {
    throw new Error(
      'This company has no VAT number (partita IVA). Open the order and press “Add tax code”: the tax code alone is not enough for a company.',
    )
  }

  const known = await getInvoiceForOrder(orderId)
  await requireEuro(known, order.currencyCode)
  // Why a line has 0 % VAT, asked before a number is taken: without it the tax office refuses the file.
  const noVat = reasonWithoutVat(order.items, known?.sums)
  const inv = known ?? (await assignInvoiceNumber(orderId))

  // Filename per SDI convention:
  //   {country}{vat}_{progressive}.xml
  // Progressive is alphanumeric, max 5 chars per invoice. We use
  // padded sequence number from the F.2 counter.
  const progressive = inv.sequenceNumber.toString(36).toUpperCase().padStart(5, '0').slice(-5)
  const filename = `${ISSUER.countryCode}${vatBare(ISSUER.vatNumber)}_${progressive}.xml`

  const ship = (order.shippingAddress ?? {}) as any
  const shipLine1 = ship.line1 ?? ship.AddressLine1 ?? ship.address1 ?? ship.street ?? ''
  const shipCity = ship.city ?? ship.City ?? ''
  const shipPostal = ship.postalCode ?? ship.PostalCode ?? ship.postal_code ?? ''
  const shipProvince = ship.state ?? ship.stateOrProvince ?? ship.StateOrRegion ?? 'XX'
  const shipCountry = ship.countryCode ?? ship.CountryCode ?? ship.country_code ?? 'IT'

  // The amounts: kept with the number; without kept sums the goods only, by the rule of its moment (fiscal-paper.ts).
  const paper = inv.sums ? drawPaper(inv.sums) : drawUnkeptPaper(order, inv.issuedAt)
  const { lines, rates, total } = xmlAmounts(paper, !!inv.sums)

  // FU.4 — bollo virtuale (€2). Italian fiscal law: VAT-exempt
  // portion >€77.47 triggers €2 stamp duty paid via virtual bollo.
  // Surfaces in FatturaPA as DatiBollo block under
  // DatiGeneraliDocumento.
  const bolloAmount = bolloOf(paper)
  const bolloApplies = bolloAmount > 0
  const grandTotal = total + bolloAmount

  const issuedAt = inv.issuedAt
  const codDest =
    order.codiceDestinatario && order.codiceDestinatario.length === 7
      ? order.codiceDestinatario
      : '0000000' // SDI default for "deliver to PEC fallback"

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
      <CodiceDestinatario>${escapeXml(codDest)}</CodiceDestinatario>
${order.pecEmail ? `      <PECDestinatario>${escapeXml(order.pecEmail)}</PECDestinatario>\n` : ''}    </DatiTrasmissione>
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
          <IdPaese>IT</IdPaese>
          <IdCodice>${escapeXml(vatBare(order.partitaIva))}</IdCodice>
        </IdFiscaleIVA>
${order.codiceFiscale ? `        <CodiceFiscale>${escapeXml(order.codiceFiscale)}</CodiceFiscale>\n` : ''}        <Anagrafica>
          <Denominazione>${escapeXml(order.customerName)}</Denominazione>
        </Anagrafica>
      </DatiAnagrafici>
      <Sede>
        <Indirizzo>${escapeXml(shipLine1 || 'N/A')}</Indirizzo>
        <CAP>${escapeXml(shipPostal || '00000')}</CAP>
        <Comune>${escapeXml(shipCity || 'N/A')}</Comune>
        <Provincia>${escapeXml(shipProvince)}</Provincia>
        <Nazione>${escapeXml(shipCountry)}</Nazione>
      </Sede>
    </CessionarioCommittente>
  </FatturaElettronicaHeader>
  <FatturaElettronicaBody>
    <DatiGenerali>
      <DatiGeneraliDocumento>
        <TipoDocumento>TD01</TipoDocumento>
        <Divisa>EUR</Divisa>
        <Data>${escapeXml(fmtDate(issuedAt))}</Data>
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
        <Descrizione>${escapeXml(l.name)}</Descrizione>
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
 * Generate a FatturaPA TD04 credit note XML for a refund. Lazy-
 * assigns the F1.4 credit note number when none has been issued yet.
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

  if (order.fiscalKind !== 'B2B') {
    throw new Error(
      `Order ${order.id} is not B2B (fiscalKind=${order.fiscalKind ?? 'NULL'}); FatturaPA TD04 dispatch applies only to B2B sales. B2C uses corrispettivi void on the cassa fiscale.`,
    )
  }
  if (!order.partitaIva) {
    throw new Error(
      `Order ${order.id} missing partitaIva — required for B2B FatturaPA credit note.`,
    )
  }

  // Lookup the original invoice — TD04 MUST reference it via
  // DatiFattureCollegate. Without an invoice there is nothing to
  // credit; refuse rather than fabricate a reference.
  const originalInvoice = await getInvoiceForOrder(order.id)
  if (!originalInvoice) {
    throw new Error(
      `Order ${order.id} has no FiscalInvoice — credit note cannot reference a non-existent invoice. Issue the invoice first (POST /api/orders/${order.id}/fiscal-invoice).`,
    )
  }

  const known = await getCreditNoteForRefund(refundId)
  await requireEuro(known, order.currencyCode)
  const noVat = reasonWithoutVat(order.items, known?.sums)
  const cn = known ?? (await assignCreditNoteNumber(refundId))

  // Filename per SDI convention. We reuse the (year, seq) of the
  // credit-note counter — base36 progressive max-5 chars, prefixed
  // with "C" so credit-note filenames don't collide with invoices
  // when uploaded to the same provider.
  const progressive =
    'C' +
    cn.sequenceNumber
      .toString(36)
      .toUpperCase()
      .padStart(4, '0')
      .slice(-4)
  const filename = `${ISSUER.countryCode}${vatBare(ISSUER.vatNumber)}_${progressive}.xml`

  const ship = (order.shippingAddress ?? {}) as any
  const shipLine1 = ship.line1 ?? ship.AddressLine1 ?? ship.address1 ?? ship.street ?? ''
  const shipCity = ship.city ?? ship.City ?? ''
  const shipPostal = ship.postalCode ?? ship.PostalCode ?? ship.postal_code ?? ''
  const shipProvince = ship.state ?? ship.stateOrProvince ?? ship.StateOrRegion ?? 'XX'
  const shipCountry = ship.countryCode ?? ship.CountryCode ?? ship.country_code ?? 'IT'

  // The credit note is the refunded amount, shared over the lines as they were paid; kept with its number. Without kept sums:
  // the refund's part of the full price of each line, by the rule of its moment.
  const paper = cn.sums ? drawPaper(cn.sums) : drawUnkeptPaper(order, cn.issuedAt, { paidBackCents: cn.amountCents })
  const { lines, rates, total: grandTotal } = xmlAmounts(paper, !!cn.sums)

  const issuedAt = cn.issuedAt
  // For credit notes the <Numero> field carries the materialised
  // number WITHOUT the "NC-" UI prefix (which we add purely for
  // operator clarity). SDI expects the bare year-scoped sequence.
  const sdiNumero = `${cn.sequenceNumber.toString().padStart(5, '0')}/${cn.fiscalYear}`

  const codDest =
    order.codiceDestinatario && order.codiceDestinatario.length === 7
      ? order.codiceDestinatario
      : '0000000'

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
      <CodiceDestinatario>${escapeXml(codDest)}</CodiceDestinatario>
${order.pecEmail ? `      <PECDestinatario>${escapeXml(order.pecEmail)}</PECDestinatario>\n` : ''}    </DatiTrasmissione>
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
          <IdPaese>IT</IdPaese>
          <IdCodice>${escapeXml(vatBare(order.partitaIva))}</IdCodice>
        </IdFiscaleIVA>
${order.codiceFiscale ? `        <CodiceFiscale>${escapeXml(order.codiceFiscale)}</CodiceFiscale>\n` : ''}        <Anagrafica>
          <Denominazione>${escapeXml(order.customerName)}</Denominazione>
        </Anagrafica>
      </DatiAnagrafici>
      <Sede>
        <Indirizzo>${escapeXml(shipLine1 || 'N/A')}</Indirizzo>
        <CAP>${escapeXml(shipPostal || '00000')}</CAP>
        <Comune>${escapeXml(shipCity || 'N/A')}</Comune>
        <Provincia>${escapeXml(shipProvince)}</Provincia>
        <Nazione>${escapeXml(shipCountry)}</Nazione>
      </Sede>
    </CessionarioCommittente>
  </FatturaElettronicaHeader>
  <FatturaElettronicaBody>
    <DatiGenerali>
      <DatiGeneraliDocumento>
        <TipoDocumento>TD04</TipoDocumento>
        <Divisa>EUR</Divisa>
        <Data>${escapeXml(fmtDate(issuedAt))}</Data>
        <Numero>${escapeXml(sdiNumero)}</Numero>
        <ImportoTotaleDocumento>${fmtDecimal(grandTotal)}</ImportoTotaleDocumento>
${cn.causale ? `        <Causale>${escapeXml(cn.causale)}</Causale>\n` : ''}      </DatiGeneraliDocumento>
      <DatiFattureCollegate>
        <IdDocumento>${escapeXml(originalInvoice.invoiceNumber)}</IdDocumento>
        <Data>${escapeXml(fmtDate(originalInvoice.issuedAt))}</Data>
      </DatiFattureCollegate>
    </DatiGenerali>
    <DatiBeniServizi>
${lines
  .map(
    (l) => `      <DettaglioLinee>
        <NumeroLinea>${l.i}</NumeroLinea>
        <Descrizione>${escapeXml(l.name)}</Descrizione>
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
