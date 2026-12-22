import { STANDING_PRINT } from '../print-start/store'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { openRules, rulePlace, structureOf, type StructureCategory, type StructureRuleFacts } from '@nexus/factory-domain/production/structures/rules'
import type { CommandCaller } from '../../../core/command'
import { officeContextOf } from '../../sales/orders/access'
import { madeLinesOf, OPEN_ORDER_STATUSES, openOverridesOf, readsAt, rulesOfCompany, structuresByIds, writesRulesAt, type MadeLine } from './facts'

/**
 * "What the new rule does now, where" (owr-s3-4 step 5; walk gap G5, design walk 122; prototype rules.js the new-rule window): before
 * a rule is made — or changed — the window names the open orders it would take and which of them change their structure.
 *
 *   GET /production/structure-rules/preview    production.structures.rules over the structure's company (and the customer, when
 *                                              one is named): the rule is put on the list where it would stand (a new one where
 *                                              rulePlace puts it; a changed one at its own place) and every open order not printed
 *                                              yet (PENDING_APPROVAL, CONFIRMED; no FIRST print) that the caller sees is read twice —
 *                                              with today's rules and with the rule — line by line (structureOf: by hand first, then
 *                                              the first rule that fits). Reads only; nothing is written.
 *
 * `fits`: the orders (and lines) the rule would give its structure. `changes`: each line whose structure moves (it took another
 * structure, or the normal way, before), from → to. A printed order kept its structures (./keep.ts): never in either list.
 */

/** How many open orders are read at most, and how many of each list are named (the rest counted). */
const PREVIEW_READ = 2000
const PREVIEW_SHOWN = 8
/** The id the rule being tried carries on the list (never a stored id). */
const TRIED = '00000000-0000-7000-8000-00000000d0d0'

const NOT_WRITER = 'You may read the rules but not change them: sales keeps them.'

export interface RulePreviewQuery {
  readonly ruleId?: string | undefined
  /** None: any customer. */
  readonly partyId?: string | undefined
  /** None: any category. */
  readonly category?: StructureCategory | undefined
  readonly structureId: string
}

/** How many changed lines the answer names (the rest are in `fits`' counts). */
const CHANGES_SHOWN = 50

/** GET /production/structure-rules/preview (see the module's head). */
export async function previewRule(caller: CommandCaller, query: RulePreviewQuery) {
  const context = officeContextOf(caller)
  const partyId = query.partyId ?? null
  const category = query.category ?? null
  return caller.withClient(async (client) => {
    const structure = (await structuresByIds(client, [query.structureId])).get(query.structureId)
    if (!structure || !readsAt(context, structure)) throw new NotFoundError('Order structure not found.')
    const companyId = structure.companyId
    if (!writesRulesAt(context, { companyId, partyId })) throw new ForbiddenError(NOT_WRITER)
    const rules = await rulesOfCompany(client, companyId)
    const editing = query.ruleId ? rules.find((rule) => rule.id === query.ruleId && !rule.closed) : undefined
    if (query.ruleId && !editing) throw new NotFoundError('Rule not found.')

    // The list with the rule on it: a changed rule at its own place (its id), a new one where rulePlace would put it.
    const triedId = editing?.id ?? TRIED
    const tried: StructureRuleFacts = { id: triedId, sortOrder: 0, partyId, category, structureId: query.structureId, active: true, closed: false, structureClosed: structure.closed }
    const open = openRules(rules)
    const others = open.filter((rule) => rule.id !== editing?.id)
    const index = editing ? open.findIndex((rule) => rule.id === editing.id) : rulePlace(tried, others)
    const withRule: StructureRuleFacts[] = [...others.slice(0, index), tried, ...others.slice(index)].map((rule, at) => ({ ...rule, sortOrder: at + 1 }))

    const orders = await client.salesOrder.findMany({
      where: { companyId, status: { in: [...OPEN_ORDER_STATUSES] }, prints: { none: STANDING_PRINT }, ...(partyId ? { partyId } : {}) },
      orderBy: { id: 'asc' },
      take: PREVIEW_READ,
      select: { id: true, number: true, companyId: true, partyId: true },
    })
    const seen = orders.filter((order) => readsAt(context, order))
    const linesOf = new Map<string, MadeLine[]>()
    for (const line of await madeLinesOf(client, seen.map((order) => order.id))) linesOf.set(line.orderId, [...(linesOf.get(line.orderId) ?? []), line])
    const overrides = await openOverridesOf(client, seen.map((order) => order.id))

    const fitOrders: { id: string; number: string }[] = []
    let fitLines = 0
    const changes: { orderId: string; orderNumber: string; lineId: string; label: string; from: string | null; to: string | null }[] = []
    for (const order of seen) {
      const override = overrides.get(order.id) ?? null
      let fits = false
      for (const line of linesOf.get(order.id) ?? []) {
        const facts = { partyId: order.partyId, category: line.category }
        const before = structureOf(facts, rules, override)
        const after = structureOf(facts, withRule, override)
        if (after.from === 'RULE' && after.ruleId === triedId) {
          fits = true
          fitLines += 1
        }
        if (before.structureId !== after.structureId) changes.push({ orderId: order.id, orderNumber: order.number, lineId: line.id, label: line.label, from: before.structureId, to: after.structureId })
      }
      if (fits) fitOrders.push({ id: order.id, number: order.number })
    }
    const names = await structuresByIds(client, changes.flatMap((change) => [change.from, change.to]))
    const side = (id: string | null) => ({ structureId: id, name: id === null ? null : (names.get(id)?.name ?? null) })
    return {
      fits: { count: fitOrders.length, lines: fitLines, orders: fitOrders.slice(0, PREVIEW_SHOWN) },
      changes: changes.slice(0, CHANGES_SHOWN).map((change) => ({ orderId: change.orderId, orderNumber: change.orderNumber, lineId: change.lineId, label: change.label, from: side(change.from), to: side(change.to) })),
      place: index + 1,
    }
  })
}
