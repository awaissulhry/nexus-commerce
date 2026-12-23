import { typeChanges } from '@nexus/factory-domain/compliance/type-changes/rules'
import type { CoverWaits } from '@nexus/factory-domain/product/new-product/rules'
import type { CommandTx } from '../../../core/command'
import { snapshotOf } from '../../compliance/type-changes/detect'

/**
 * "The certificate covers it too: same cut, same leather" is true of a thing, so it is written only when the thing is there: the product goes
 * into use in this press, with the leather, the lining, the protectors and the thread of the one it was made like (what a type examination
 * looks at). A draft can still get another leather, and a copy may leave a line behind: then nobody says it yet, and the answer says why.
 */
export async function coverWaits(tx: CommandTx, made: { readonly released: boolean; readonly fromRevisionId: string | null; readonly toRevisionId: string }): Promise<CoverWaits | null> {
  if (!made.released) return 'NOT_IN_USE'
  if (made.fromRevisionId === null) return 'OTHER_PARTS'
  return typeChanges(await snapshotOf(tx, made.fromRevisionId), await snapshotOf(tx, made.toRevisionId)).length > 0 ? 'OTHER_PARTS' : null
}
