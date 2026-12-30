import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { ISSUABLE_STATUSES } from '@nexus/factory-domain/inventory/issue/rules'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { INVENTORY_ISSUE } from '@nexus/factory-domain/inventory/permissions'
import { GIVE_ALL_COMMAND } from '@nexus/factory-domain/inventory/stock-now/acts'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import { COMMAND_SETTINGS, runCommand, type CommandCaller } from '../../../core/command'
import { pickingWorkOrder } from '../issue/picking'
import { lockWorkOrderIssues, readAtWorkOrder, readPickHeader } from '../issue/store'
import { insteadOf } from '../substitutions/store'
import { giveRefused } from './give'
import { giveForWork, type WorkMaterial } from './for-work'

/**
 * "GIVE ALL TO THIS WORK", one press in the office (inventory.issue over the work's site and customer): every material the work still needs
 * leaves the stock for it, as far as nobody has to choose (./for-work); what an approved substitute stands for is not needed any more. What is short, on hold or here in several lots is left out and named.
 * The moves share one key, so one press takes all of it back (./acts).
 */

const ALL_MS = 60_000

export async function giveAllToWork(caller: CommandCaller, workOrderId: string, idempotencyKey?: string) {
  // The brand wall: work of a customer this person does not reach is not found, as one nobody knows.
  const { context, workOrder } = await pickingWorkOrder(caller, workOrderId, INVENTORY_ISSUE)
  const { result } = await runCommand(
    caller,
    { name: GIVE_ALL_COMMAND, idempotencyKey, input: { workOrderId } },
    async (tools) => {
      const { tx } = tools
      await lockWorkOrderIssues(tx, context.tenantId, workOrder.id)
      const work = await readPickHeader(tx, workOrder.id)
      if (!work) throw new NotFoundError('Work order not found.')
      if (!ISSUABLE_STATUSES.includes(work.status)) throw giveRefused('NO_WORK', 'This work is not open for material: it is not started yet, on hold, or finished.')
      const planned = await tx.workOrderMaterial.groupBy({ by: ['itemId', 'itemColourId'], where: { workOrderId: work.id }, _sum: { baseQuantity: true } })
      const at = await readAtWorkOrder(tx, work.siteId, work.id)
      const instead = await insteadOf(tx, work.id)
      const materials = planned
        .map((row): WorkMaterial => {
          const got = at.filter((held) => held.itemId === row.itemId && held.itemColourId === row.itemColourId).reduce((sum, held) => sum.plus(held.quantity), ZERO)
          return { itemId: row.itemId, itemColourId: row.itemColourId, needs: quantityText(Dec.max(ZERO, new Dec(row._sum.baseQuantity?.toString() ?? '0').minus(got).minus(instead(row)))) }
        })
        // One order for everybody's locks.
        .sort((a, b) => `${a.itemId}|${a.itemColourId ?? ''}`.localeCompare(`${b.itemId}|${b.itemColourId ?? ''}`))
      const done = await giveForWork(tools, { tenantId: context.tenantId, work, materials, rulesOf: () => ({ oldestFirst: false, partly: false }), key: `${GIVE_ALL_COMMAND}:${idempotencyKey ?? `g-${newId()}`}`, permission: INVENTORY_ISSUE })
      // The press is kept also when nothing went: somebody looked, and what was missing is said.
      tools.audit({ action: 'inventory.gaveAllToWork', recordType: 'WorkOrder', recordId: work.id, companyId: work.companyId, siteId: work.siteId, after: { given: done.given.map(({ itemId, itemColourId, quantity, hides }) => ({ itemId, itemColourId, quantity, hides })), leftOut: done.leftOut.map(({ itemId, itemColourId, why }) => ({ itemId, itemColourId, why })) } })
      return { ...done, nothing: materials.every((row) => !new Dec(row.needs).gt(0)) }
    },
    { ...COMMAND_SETTINGS, timeoutMs: ALL_MS },
  )
  return result
}
