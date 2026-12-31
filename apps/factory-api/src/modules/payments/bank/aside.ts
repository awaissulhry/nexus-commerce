import { saidAlways, DomainError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { BankLineAside } from '@nexus/factory-domain/payments/bank/import'
import { PAYMENTS_BANK_MATCH } from '@nexus/factory-domain/payments/bank/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { lockMatching, refreshSuggestions } from '../matching/suggest'
import { bankAccess } from './store'

/**
 * POST /payments/bank/lines/put-away (payments.bank.match): lines of the bank that match nothing of ours leave the list "to match" with one
 * press, one or several, all or none: a cost of the bank itself, or money that is no invoice of ours (a salary, a tax, a transfer between own
 * accounts). Nothing is booked by it: it says that nobody has to look at the line again. The way back is the same press without `as`: the line
 * is to match again, with the suggestions of now.
 */
export async function putAway(caller: CommandCaller, body: { readonly companyId: string; readonly lineIds: readonly string[]; readonly as: BankLineAside | null }, idempotencyKey?: string) {
  const { actorId } = bankAccess(caller, body.companyId, PAYMENTS_BANK_MATCH)
  const ids = [...new Set(body.lineIds)].sort()
  const { result } = await command(caller, { name: body.as ? 'payments.bank.putAway' : 'payments.bank.putBack', idempotencyKey, input: { ...body, lineIds: ids } }, async (tools) => {
    const { tx } = tools
    await lockMatching(tx, tools.context, body.companyId)
    const lines = await tx.bankLine.findMany({ where: { id: { in: ids }, companyId: body.companyId }, select: { id: true, amount: true, asides: { where: { backAt: null }, select: { id: true, kind: true } }, matches: { where: { acceptedAt: { not: null }, reversedAt: null }, select: { id: true } } } })
    if (lines.length !== ids.length) throw new NotFoundError('Bank line not found.')
    const issues: Issue[] = lines.flatMap((line) => {
      const code = body.as === null ? (line.asides.length === 0 ? 'NOT_AWAY' : null) : line.matches.length > 0 ? 'MATCHED' : body.as === 'BANK_COST' && line.amount > 0 ? 'MONEY_IN' : null
      return code ? [{ path: `line/${code}`, message: WHY[code] }] : []
    })
    if (issues.length > 0) throw new DomainError('conflict', issues[0]!.message, issues)
    // What stands is taken back (said again as something else: one after the other), then the new word is written.
    await tx.bankLineAside.updateMany({ where: { bankLineId: { in: ids }, backAt: null }, data: { backAt: tools.now, backById: actorId } })
    if (body.as) {
      await tx.bankMatch.deleteMany({ where: { bankLineId: { in: ids }, acceptedAt: null } })
      await tx.bankLineAside.createMany({ data: ids.map((bankLineId) => ({ id: newId(), companyId: body.companyId, bankLineId, kind: body.as!, putAwayAt: tools.now, putAwayById: actorId })) })
    }
    for (const line of lines) tools.audit({ recordType: 'BankLine', recordId: line.id, companyId: body.companyId, before: { aside: line.asides[0]?.kind ?? null }, after: { aside: body.as } })
    tools.emit({ type: 'bank_line.put_away', subject: ids[0]!, companyId: body.companyId, payload: { bankLineIds: ids, as: body.as } })
    if (!body.as) await refreshSuggestions(tools, body.companyId, ids)
    return { companyId: body.companyId, lineIds: ids, as: body.as }
  })
  return result
}

const WHY = {
  NOT_AWAY: saidAlways('This bank line is not put away: it is to match already.', 'Questo movimento non è messo da parte: aspetta già il suo posto.'),
  MATCHED: saidAlways('This bank line is matched already: take that back first.', 'Questo movimento ha già il suo posto: prima toglilo da lì.'),
  MONEY_IN: saidAlways('This money came in: it is no cost of the bank.', 'Questi soldi sono entrati: non sono una spesa della banca.'),
} as const
