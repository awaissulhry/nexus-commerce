import { CERTIFICATES_MANAGE } from '@nexus/factory-domain/compliance/certificates/permissions'
import { mayTick } from '@nexus/factory-domain/product/save-and-use/rules'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { ownDay } from '../../../core/today'
import { holderNamed } from '../../../platform/tasks/ask-holder'
import { emptyParts, type OpenCode } from '@nexus/factory-domain/product/new-product/open'
import { mayStayEmpty } from '@nexus/factory-domain/product/new-product/rules'
import { releaseGate, RELEASE_OVERRIDABLE } from '@nexus/factory-domain/product/release/gate'
import { stopSaid } from '@nexus/factory-domain/product/release/said'
import { certificatesTouched } from '../../compliance/type-changes/detect'
import { EditRefusedError, editRuleCheck } from '../lifecycle/edit-rule'
import { contextOf, findRevision, readRevisionFor, STYLE_COLUMNS } from '../bom/store'
import { loadGate, type Reader } from '../release/facts'
import type { LookView, SaveBody } from './contract'
import { planOrders, type OrderPlan } from './orders'
import { assertMaySave, versionSeen, writeVersion } from './save'
import { maySeeOrder } from './who'

/**
 * POST /product/styles/:styleId/save-and-use/look — what "Save and use it" would do with this change, said BEFORE the press: which orders that
 * wait take the new version and which keep theirs (./orders.ts), which certificates the change touches, what is still empty, and what would stop it. The same steps as the press, in
 * one transaction that is always rolled back: the version, its number and every row of it are gone again. What only asks
 * a reason (the full way of a factory that changes a product by a change order) is passed here by itself and said; any other refusal is the press's own.
 */
export async function lookFirst(caller: CommandCaller, styleId: string, body: SaveBody): Promise<LookView> {
  const context = contextOf(caller)
  const { style, revision } = await readRevisionFor(caller, styleId, body.revisionId)
  assertMaySave(context, style.companyId, revision.status, body)
  const found = await tried(caller, styleId, body)
  const actor = actorOf(context)
  return {
    orders: found.orders.filter((order) => maySeeOrder(actor, order)).map((order) => ({ id: order.id, number: order.number, version: order.version, yesTo: order.yesTo, why: order.why, takes: order.why === null, mayTick: mayTick(order.why) })),
    certificates: found.certificates.map((number) => ({ number })),
    empty: [...found.empty],
    stops: found.stops.map((stop) => ({ ...stop })),
    checker: found.certificates.length === 0 ? null : await holderNamed(caller, { permission: CERTIFICATES_MANAGE, roleFirst: 'quality_inspector', companyId: style.companyId, partyId: style.brandPartyId }),
  }
}

interface Found {
  readonly orders: readonly OrderPlan[]
  readonly certificates: readonly string[]
  readonly empty: readonly OpenCode[]
  readonly stops: readonly { readonly code: string | null; readonly words: string; readonly said: { readonly en: string; readonly it: string } | null; readonly asks: boolean }[]
}
/** Carries the answer out of the transaction and rolls it back. */
class RolledBack extends Error {
  constructor(readonly found: Found) {
    super('The look before the press, rolled back.')
  }
}

async function tried(caller: CommandCaller, styleId: string, body: SaveBody): Promise<Found> {
  try {
    await command(caller, { name: 'product.lookBeforeSave', input: { styleId, ...body } }, async (tools) => {
      const { tx } = tools
      const seen = await versionSeen(tools, styleId, body)
      const was = await tx.styleRevision.findFirst({ where: { styleId, status: 'RELEASED' }, select: { id: true } })
      const rule = seen.status === 'RELEASED' ? await editRuleCheck(tx, styleId, 'NEW_REVISION') : null
      const target = await writeVersion(tools, styleId, seen, rule ? { ...body, override: { codes: [rule.code], reason: 'The look before the press, rolled back.' } } : body)
      const to = await tx.styleRevision.findUniqueOrThrow({ where: { id: target }, select: { id: true, revision: true } })
      const { orders } = await planOrders(tx, styleId, to, body.orders)
      const touched = await certificatesTouched(tx, { styleId, revisionId: target, previousRevisionId: was && was.id !== target ? was.id : null })
      const style = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: STYLE_COLUMNS })
      const gate = releaseGate((await loadGate(tx as Reader, style, await findRevision(tx, styleId, target), { today: await ownDay(tx, style.companyId, tools.now), actor: null })).facts)
      const stops = [
        ...(rule ? [{ code: rule.code, words: rule.words, said: stopSaid(rule.code) ?? null, asks: true }] : []),
        ...gate.blockers.filter((blocker) => !mayStayEmpty(blocker.code)).map((blocker) => ({ code: blocker.code, words: blocker.message, said: stopSaid(blocker.code) ?? null, asks: RELEASE_OVERRIDABLE.has(blocker.code) })),
      ]
      throw new RolledBack({ orders, empty: emptyParts(gate.blockers.map((blocker) => blocker.code)), stops: stops.filter((stop, index) => stops.findIndex((one) => one.words === stop.words) === index), certificates: [...new Set(touched.map((one) => one.certificate.number))] })
    })
  } catch (error) {
    if (error instanceof RolledBack) return error.found
    if (error instanceof EditRefusedError) return { orders: [], certificates: [], empty: [], stops: [{ code: null, words: error.message, said: null, asks: false }] }
    throw error
  }
  throw new Error('The look before the press ended without its answer.')
}
