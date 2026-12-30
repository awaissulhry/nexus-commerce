import { cutOrderIs, layIs } from '@nexus/factory-domain/core/italian-states'
import { z } from 'zod'
import { inWords, ForbiddenError } from '@nexus/factory-domain/core/errors'
import { defineContract, id, input } from '@nexus/factory-domain/core/contracts'
import { PRODUCTION_CUTTING_VIEW } from '@nexus/factory-domain/production/cutting/permissions'
import { PRODUCTION_CUTORDERS_MANAGE } from '@nexus/factory-domain/production/cutorders/permissions'
import { CUT_ORDER_LIMITS } from '@nexus/factory-domain/production/cutorders/rules'
import { command, type CommandCaller } from '../../../core/command'
import { may, notFound, officeOf, partiesOf, refuse } from './access'
import { cutOrderRecord } from './contract'
import { emitOrder } from './emit'
import { recordOf } from './read'
import { readCutOrder, readLayRolls, readLays, readLines } from './store'

/**
 * owr-s5-gh-plies (glitch hunt S5-05; the lead's pick 2, 2026-12-07): "Change plies…" — the office changes the plies a lay plans while
 * it is PLANNED or SPREADING (the Lay guard of 202610318501 allows exactly that), with the reason, audited. Before, the table met
 * `refusal/LAY_FULL` with no path: one ply more than planned (a roll end that gives one more, spares) could never be spread, and the
 * office could change plies only while the whole cut order was PLANNED. Now the cutter asks the office, the office changes the lay's
 * plies here, and the table spreads them. The cut order's lines keep their planned garments: the reconciliation shows the difference
 * (cut against ordered, with its reason), the true story. Never below what the lay's rolls already give (spread or allocated).
 */
export const changeLayPliesContract = defineContract({
  params: input({ cutOrderId: id(), layId: id() }),
  body: input({ version: z.number().int().min(1), plies: z.number().int().min(1).max(CUT_ORDER_LIMITS.pliesPerLay), reason: z.string().trim().min(1).max(CUT_ORDER_LIMITS.reason) }),
  response: { 200: cutOrderRecord },
})

/** POST /production/cut-orders/:cutOrderId/lays/:layId/plies {version, plies, reason} (production.cutorders.manage). */
export async function changeLayPlies(caller: CommandCaller, cutOrderId: string, layId: string, body: { readonly version: number; readonly plies: number; readonly reason: string }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const order = await caller.withClient((db) => readCutOrder(db, cutOrderId))
  if (!order || !may(context, PRODUCTION_CUTTING_VIEW, order, partiesOf(order))) return notFound('Cut order')
  if (!may(context, PRODUCTION_CUTORDERS_MANAGE, order!, partiesOf(order!))) throw new ForbiddenError('Planning cut orders needs the right to plan them at the site.', 'Per pianificare gli ordini di taglio serve il permesso di farlo nello stabilimento.')
  const { result } = await command(caller, { name: 'production.changeLayPlies', idempotencyKey, input: { cutOrderId, layId, ...body }, record: { type: 'CutOrder', id: cutOrderId, expectedVersion: body.version } }, async (tools) => {
    const { tx, now } = tools
    const current = (await readCutOrder(tx, cutOrderId))!
    if (current.kind !== 'FABRIC') refuse({ code: 'NOT_FABRIC', ...inWords(`Cut order ${current.number} cuts leather hide by hide: it has no lays.`, `L’ordine di taglio ${current.number} taglia la pelle pelle per pelle: non ha materassi.`) })
    if (current.status === 'PLANNED') refuse({ code: 'PLIES_IN_PLANNING', ...inWords(`Cut order ${current.number} is in planning: change its plan (its plies and lays) instead.`, `L’ordine di taglio ${current.number} è in pianificazione: cambia invece il suo piano (strati e materassi).`) })
    if (current.status !== 'RELEASED' && current.status !== 'IN_PROGRESS') refuse({ code: 'NOT_OPEN', ...inWords(`Cut order ${current.number} is ${current.status.toLowerCase()}: its lays do not change.`, `L’ordine di taglio ${current.number} è ${cutOrderIs(current.status)}: i suoi materassi non cambiano più.`) })
    const lay = (await readLays(tx, [cutOrderId])).find((row) => row.id === layId)
    if (!lay) return notFound('Lay')
    if (lay!.status !== 'PLANNED' && lay!.status !== 'SPREADING') {
      refuse({ code: 'PLIES_COUNTED', ...inWords(`Lay ${lay!.seq} is ${lay!.status.toLowerCase()}: its plies are counted at the table; change them while it is planned or being spread.`, `Il materasso ${lay!.seq} è ${layIs(lay!.status)}: i suoi strati si contano al tavolo. Si cambiano solo prima, o durante la stesura.`) })
    }
    const onRolls = (await readLayRolls(tx, [layId])).reduce((sum, row) => sum + row.plies, 0)
    if (body.plies < onRolls) {
      refuse({ code: 'PLIES_BELOW_ROLLS', ...inWords(`Lay ${lay!.seq} has ${onRolls} plies on its rolls already: plan ${onRolls} at least, or take a roll off first.`, `Il materasso ${lay!.seq} ha già ${onRolls} strati sui suoi rotoli: prevedine almeno ${onRolls}, o togli prima un rotolo.`) })
    }
    const reason = body.reason.trim()
    if (body.plies !== lay!.plies) await tx.lay.update({ where: { id: layId }, data: { plies: body.plies, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    const after = (await readCutOrder(tx, cutOrderId))!
    tools.audit({ action: 'production.changeLayPlies', recordType: 'CutOrder', recordId: cutOrderId, companyId: current.companyId, siteId: current.siteId, before: { lay: lay!.seq, plies: lay!.plies }, after: { lay: lay!.seq, plies: body.plies, onRolls }, reason })
    await emitOrder(tools, after, 'PLAN_CHANGED', [...new Set((await readLines(tx, [cutOrderId])).map((line) => line.workOrderId))])
    return recordOf(tx, context, after)
  })
  return result
}
