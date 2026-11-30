import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { openRules, rulePlace, structureOf, type StructureCategory, type StructureRuleFacts } from '@nexus/factory-domain/production/structures/rules'
import type { CommandCaller } from '../../../core/command'
import { officeContextOf } from '../../sales/orders/access'
import { madeLinesOf, OPEN_ORDER_STATUSES, openOverridesOf, readsAt, rulesOfCompany, structuresByIds, writesRulesAt, type MadeLine } from './facts'

/**
 * "What the new rule does now, where" (owr-s3-4 step 5; walk gap G5, design walk 122; prototype rules.js the new-rule window): before
 * a rule is made — or changed — the window names the open orders it would take and which of them change their structure.
 *
 *   POST /production/structure-rules/preview   production.structures.rules over the structure's company (and the customer, when
 *                                              one is named): the rule is put on the list where it would stand (a new one where
 *                                              rulePlace puts it; a changed one at its own place) and every open order not printed
 *                                              yet (PENDING_APPROVAL, CONFIRMED; no FIRST print) that the caller sees is read twice —
 *                                              with today's rules and with the rule — line by line (structureOf: by hand first, then
 *                                              the first rule that fits). Reads only; nothing is written.
 *
 * `takes`: the orders a line of which the rule would give its structure. `changes`: the orders whose structure moves (a line that
 * took another structure, or the normal way, before). A printed order kept its structures (./keep.ts): never in either list.
 */

/** How many open orders are read at most, and how many of each list are named (the rest counted). */
const PREVIEW_READ = 2000
const PREVIEW_SHOWN = 8
/** The id the rule being tried carries on the list (never a stored id). */
const TRIED = '00000000-0000-7000-8000-00000000d0d0'

const NOT_WRITER = 'You may read the rules but not change them: sales keeps them.'

export interface RulePreviewBody {
  readonly ruleId?: string | undefined
  readonly partyId: string | null
  readonly category: StructureCategory | null
  readonly structureId: string
}

/** POST /production/structure-rules/preview (see the module's head). */
export async function previewRule(caller: CommandCaller, body: RulePreviewBody) {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const structure = (await structuresByIds(client, [body.structureId])).get(body.structureId)
    if (!structure || !readsAt(context, structure)) throw new NotFoundError('Order structure not found.')
    const companyId = structure.companyId
    if (!writesRulesAt(context, { companyId, partyId: body.partyId })) throw new ForbiddenError(NOT_WRITER)
    const rules = await rulesOfCompany(client, companyId)
    const editing = body.ruleId ? rules.find((rule) => rule.id === body.ruleId && !rule.closed) : undefined
    if (body.ruleId && !editing) throw new NotFoundError('Rule not found.')

    // The list with the rule on it: a changed rule at its own place (its id), a new one where rulePlace would put it.
    const triedId = editing?.id ?? TRIED
    const tried: StructureRuleFacts = { id: triedId, sortOrder: 0, partyId: body.partyId, category: body.category, structureId: body.structureId, active: true, closed: false, structureClosed: structure.closed }
    const others = openRules(rules).filter((rule) => rule.id !== editing?.id)
    const open = openRules(rules)
    const index = editing ? open.findIndex((rule) => rule.id === editing.id) : rulePlace(tried, others)
    const withRule: StructureRuleFacts[] = [...others.slice(0, index), tried, ...others.slice(index)].map((rule, at) => ({ ...rule, sortOrder: at + 1 }))

    const orders = await client.salesOrder.findMany({
      where: { companyId, status: { in: [...OPEN_ORDER_STATUSES] }, prints: { none: { kind: 'FIRST' } }, ...(body.partyId ? { partyId: body.partyId } : {}) },
      orderBy: [{ number: 'asc' }, { id: 'asc' }],
      take: PREVIEW_READ,
      select: { id: true, number: true, companyId: true, partyId: true },
    })
    const seen = orders.filter((order) => readsAt(context, order))
    const linesOf = new Map<string, MadeLine[]>()
    for (const line of await madeLinesOf(client, seen.map((order) => order.id))) linesOf.set(line.orderId, [...(linesOf.get(line.orderId) ?? []), line])
    const overrides = await openOverridesOf(client, seen.map((order) => order.id))

    const takes: { id: string; number: string }[] = []
    const changes: { id: string; number: string; from: string | null; to: string | null }[] = []
    for (const order of seen) {
      const override = overrides.get(order.id) ?? null
      let taken = false
      let from: string | null | undefined
      let to: string | null | undefined
      for (const line of linesOf.get(order.id) ?? []) {
        const facts = { partyId: order.partyId, category: line.category }
        const before = structureOf(facts, rules, override)
        const after = structureOf(facts, withRule, override)
        if (after.from === 'RULE' && after.ruleId === triedId) taken = true
        if (before.structureId !== after.structureId && from === undefined) {
          from = before.structureId
          to = after.structureId
        }
      }
      if (taken) takes.push({ id: order.id, number: order.number })
      if (from !== undefined) changes.push({ id: order.id, number: order.number, from, to: to ?? null })
    }
    const names = await structuresByIds(client, changes.flatMap((change) => [change.from, change.to]))
    const ref = (id: string | null) => (id === null ? null : { id, name: names.get(id)?.name ?? '' })
    return {
      takes: { count: takes.length, orders: takes.slice(0, PREVIEW_SHOWN) },
      changes: { count: changes.length, orders: changes.slice(0, PREVIEW_SHOWN).map((change) => ({ id: change.id, number: change.number, from: ref(change.from), to: ref(change.to) })) },
      place: index + 1,
    }
  })
}
