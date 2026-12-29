import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import { ForbiddenError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { CE_CHECKED_ACTION, type CeCheckedBody } from '@nexus/factory-domain/product/bom/contracts'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { contextOf } from '../materials/store'
import { styleScope } from '../styles/store'
import { readRevisionFor } from './store'

/**
 * owr-s5-f5 (PRODUCTS row 8; design prototype mat.js:47-48 + :75 `prodCeOk`) — "It is checked" on the Materials tab.
 *
 * The flag "CE: check the certificate again" is worked out on the web (the draft against the released revision: a CE material taken
 * out, a CE line the customer sends). This command keeps WHICH of those marks a person checked — no column: ONE audit row
 * (`product.bom.ceChecked`) on the draft revision, `before {ce: CHECK_AGAIN}`, `after {ce: CHECKED, marks}`; the product's What changed
 * says it ("CE certificate · Check again → Checked", factory-domain product/history/rules). The BOM read sends the newest row's marks
 * (./store ceCheckedOf); a mark not among them shows the flag again.
 *
 *   who      compliance.certificates.manage (the route; owner and quality inspector) over the style's company and brand, AND
 *            product.bom.view over it (readRevisionFor: another brand's or company's style is not found).
 *   state    a DRAFT revision only (a released one has nothing to check against: 409 in words).
 *   version  none: the revision's version does not move (no `record`; the BOM's writes do not guard it either).
 */

export async function checkCe(caller: CommandCaller, styleId: string, revisionId: string, body: CeCheckedBody, idempotencyKey?: string): Promise<{ ceChecked: string[] }> {
  const context = contextOf(caller)
  const { style, revision } = await readRevisionFor(caller, styleId, revisionId)
  if (!can(actorOf(context), CERTIFICATES_MANAGE, styleScope(style))) throw new ForbiddenError('Saying the CE certificate is checked needs the right to manage certificates.', 'Per dire che il certificato CE è controllato ti serve il permesso di gestire i certificati.')
  if (revision.status !== 'DRAFT') throw new InvalidStateError(`Version ${revision.revision} is not a draft: only a draft has a CE check to say.`, `La versione ${revision.revision} non è una bozza: il controllo CE si dice solo di una bozza.`)
  const marks = [...new Set(body.marks)]
  const { result } = await command(caller, { name: CE_CHECKED_ACTION, idempotencyKey, input: { styleId, revisionId, marks } }, async (tools) => {
    tools.audit({ action: CE_CHECKED_ACTION, recordType: 'StyleRevision', recordId: revisionId, companyId: style.companyId, before: { ce: 'CHECK_AGAIN' }, after: { ce: 'CHECKED', marks } })
    return { ceChecked: marks }
  })
  return result
}
