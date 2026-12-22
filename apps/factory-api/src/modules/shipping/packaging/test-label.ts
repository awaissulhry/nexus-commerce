import { ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { cartonMarks, markLanguageOf, type MarkFacts, type MarkLanguage } from '@nexus/factory-domain/shipping/cartons/marks'
import { perShipmentRowsOf } from '@nexus/factory-domain/shipping/packaging/rules'
import type { CommandCaller } from '../../../core/command'
import { processEmail } from '../../../platform/email-out/service'
import { markLogoArt, marksPdf } from '../../../platform/print/layouts/shipping-marks'
import { markLogoBytes } from '../cartons/logos'
import { assertCompany, labelAfter, type LabelInput } from './packaging'

/**
 * "Print a test label" of Shipping › Box labels (2026-12-22): the label as it stands on the screen, saved or not, as a PDF of one
 * page. Writes nothing. What is in the box is invented: no shipment, customer or address of ours is read. A logo prints only when
 * this label may use it (markLogoBytes: the company's own, or this customer's); any other is left off, as on a real box.
 */

const SAMPLES: Readonly<Record<MarkLanguage, { style: string; colour: string; country: string; customer: string; street: string; typed: string }>> = Object.freeze({
  it: { style: 'Giacca racing', colour: 'Nero', country: 'IT', customer: 'Cliente di prova', street: 'Via Esempio 1', typed: 'Valore di prova' },
  en: { style: 'Racing jacket', colour: 'Black', country: 'IT', customer: 'Sample Customer', street: 'Via Esempio 1', typed: 'Sample value' },
})

function sampleFacts(language: MarkLanguage, typedRows: readonly string[]): MarkFacts {
  const words = SAMPLES[language]
  const content = { styleCode: 'JKT-02', styleName: words.style, colourwayCode: 'BLK', colourwayName: words.colour, batchNumber: 'LOT-0001', originCountry: words.country }
  return {
    sender: { name: 'Sample Maker', line1: 'Via Esempio 2', postalCode: '00100', city: 'Roma', country: words.country },
    shipTo: { name: words.customer, line1: words.street, postalCode: '20100', city: 'Milano', country: words.country },
    customerOrder: 'PO-0078',
    orderNumber: 'SO-0042',
    shipmentNumber: 'SH-SAMPLE',
    cartonNumber: 2,
    cartonCount: 3,
    contents: [
      { ...content, size: 'M', quantity: 4 },
      { ...content, size: 'L', quantity: 6 },
      { ...content, size: 'XL', quantity: 2 },
    ],
    grossWeightKg: '9.5000',
    netWeightKg: '8.9000',
    dimensionsCm: { length: '60.00', width: '40.00', height: '40.00' },
    values: Object.fromEntries(typedRows.map((id) => [id, words.typed])),
    webOrigin: processEmail().webOrigin,
  }
}

/** shipping.packaging.manage over the company (and the customer): the label of the template in the body, with sample facts. */
export async function testLabel(caller: CommandCaller, body: LabelInput & { companyId: string; partyId?: string | null | undefined; language: string }): Promise<Buffer> {
  const partyId = body.partyId ?? null
  assertCompany(caller, body.companyId, partyId)
  if (partyId !== null) {
    const party = isUuid(partyId) ? await caller.withClient((client) => client.party.findUnique({ where: { id: partyId }, select: { companyId: true } })) : null
    if (!party || (party.companyId !== null && party.companyId !== body.companyId)) {
      throw new ValidationError('Not a customer or brand of this company.', [{ path: 'body/partyId', message: 'Choose a customer or brand of the company.' }])
    }
  }
  const template = labelAfter({ rows: [], logos: [], showCode: true, language: body.language }, body)
  const marks = cartonMarks(template, sampleFacts(markLanguageOf(template.language), perShipmentRowsOf(template.rows).map((row) => row.id)))
  const art = await markLogoArt(await markLogoBytes(caller, body.companyId, marks.logos.map((logo) => logo.fileId), partyId))
  return marksPdf([marks], 1, art)
}
