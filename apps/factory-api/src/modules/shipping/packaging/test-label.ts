import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { cartonMarks, markLanguageOf, type MarkLanguage } from '@nexus/factory-domain/shipping/cartons/marks'
import { sampleMarkFacts, sampleMarkValues } from '@nexus/factory-domain/shipping/cartons/sample'
import type { CommandCaller } from '../../../core/command'
import { processEmail } from '../../../platform/email-out/service'
import { markLogoArt, marksPdf } from '../../../platform/print/layouts/shipping-marks'
import { markLogoBytes } from '../cartons/logos'
import { boxSignInOf } from '../cartons/sign-in'
import { assertCompany, labelAfter, type LabelInput } from './packaging'

/**
 * "Print a test label" of Shipping › Box labels (2026-12-22): the label as it stands on the screen, saved or not, as a PDF of one
 * page. Writes nothing. What is in the box is the page's own sample (factory-domain cartons/sample); of ours only the name of the customer
 * whose label it is, and the company's code for the QR code's link. A logo prints only when
 * this label may use it (markLogoBytes: the company's own, or this customer's); any other is left off, as on a real box.
 */

/** What stands for a value typed on each shipment (the page's word, factory-web warehouse-box-labels `label.sample`). */
const TYPED: Readonly<Record<MarkLanguage, string>> = Object.freeze({ en: 'Sample', it: 'Esempio' })

/** shipping.packaging.manage over the company (and the customer): the label of the template in the body, with sample facts. */
export async function testLabel(caller: CommandCaller, body: LabelInput & { companyId: string; partyId?: string | null | undefined; language: string }): Promise<Buffer> {
  const partyId = body.partyId ?? null
  assertCompany(caller, body.companyId, partyId)
  let customer: string | null = null
  if (partyId !== null) {
    const party = isUuid(partyId) ? await caller.withClient((client) => client.party.findUnique({ where: { id: partyId }, select: { companyId: true, legalName: true } })) : null
    if (!party || (party.companyId !== null && party.companyId !== body.companyId)) {
      throw new ValidationError('Not a customer or brand of this company.', [{ path: 'body/partyId', ...inWords('Choose a customer or brand of the company.', 'Scegli un cliente o un marchio della società.') }], 'Non è un cliente o un marchio di questa società.')
    }
    customer = party.legalName
  }
  const template = labelAfter({ rows: [], logos: [], showCode: true, language: body.language }, body)
  const signIn = await caller.withClient((client) => boxSignInOf(client, body))
  const values = sampleMarkValues(template.rows, TYPED[markLanguageOf(template.language)])
  const marks = cartonMarks(template, sampleMarkFacts({ customer, values, webOrigin: processEmail().webOrigin, signIn }))
  const art = await markLogoArt(await markLogoBytes(caller, body.companyId, marks.logos.map((logo) => logo.fileId), partyId))
  return marksPdf([marks], 1, art)
}
