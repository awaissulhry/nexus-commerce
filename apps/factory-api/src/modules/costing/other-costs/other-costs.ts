import type { FactoryClient } from '@nexus/factory-db'
import { inWords, DomainError, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { holds } from '@nexus/factory-domain/core/permissions'
import type { CreateOtherCostBody, OtherCostsQuery, OtherCostsView, UpdateOtherCostBody } from '@nexus/factory-domain/costing/other-costs/contracts'
import { OTHER_COST_WORDS, otherCostAmountOk, otherCostNameOf, sameOtherCostName, type OtherCostCategory } from '@nexus/factory-domain/costing/other-costs/rules'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { command, StaleVersionError, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { contextOf } from '../../product/bom/store'
import { assertManage } from '../sheet-versions/versions'
import { companyFor, readStyleFor } from '../store'

/**
 * owb-pd-lm7s (S4 look match; design order-workflow-2026-11-25 cost.js otherOf, costXAdd, costX, costXDel; walk 101 "Cost now goes
 * up by € 6.50") — a style's other costs of ONE piece for one company (factory-db StyleOtherCost):
 *
 *   GET    /costing/styles/:styleId/other-costs[?companyId]                 the list, oldest first
 *   POST   /costing/styles/:styleId/other-costs { companyId?, name, category, amount }        → the list (201)
 *   PATCH  /costing/styles/:styleId/other-costs/:costId { version, name?, category?, amount? } → the list
 *   DELETE /costing/styles/:styleId/other-costs/:costId?version=                              → the list
 *
 * Who: the style as costing.view shows it (modules/costing/store readStyleFor: another customer's private-label product and a style
 * of a company out of reach are not found — the brand wall), the cost grain (403 in words without it: the list never shows a name
 * without its figure), and for a write costing.sheets.manage over the company. The company: the style's own; a tenant-wide style
 * the one asked (`companyId`), else the company the page works in, else refused in words. A name is once per style and company,
 * whatever its letter case (409 NAME_TAKEN; the database's partial unique holds a race); a stale version is 409. The live components
 * (../sheet-components/store loadComponentFacts) count every row as a TYPED line in every size, so Cost now, Keep and price against
 * cost include it at once. Each write is audited with its amount marked as a cost (the history shows it only with the grain).
 */

type Reader = FactoryClient | CommandTx

const COLUMNS = { id: true, name: true, category: true, amount: true, version: true, styleId: true, companyId: true } as const
const text = (value: { toString(): string }): string => decimalText(value.toString())
const refused = (status: 'conflict' | 'validation_failed', code: 'NAME_TAKEN' | 'AMOUNT', path: string): DomainError =>
  new DomainError(status, OTHER_COST_WORDS[code], [{ path, message: OTHER_COST_WORDS[code] }])
const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002' || /StyleOtherCost_one_name/.test(String((error as Error | null)?.message ?? ''))

interface CostScope {
  readonly styleId: string
  readonly companyId: string
}

/** The style and company of the list, with the rights of a read or a write (see the module comment). */
async function costScope(caller: CommandCaller, styleId: string, asked: string | undefined, path: string, write: boolean): Promise<CostScope> {
  const context = contextOf(caller)
  const style = await readStyleFor(caller, styleId)
  if (!holds(actorOf(context), 'money.cost')) throw new ForbiddenError(OTHER_COST_WORDS.NO_COST_GRAIN)
  // A tenant-wide product is costed for the company asked, else the company the page works in.
  const wanted = asked ?? (style.companyId === null && context.audience === 'office' ? context.companyId : undefined)
  const company = await companyFor(caller, style, wanted, path)
  if (company.id === null) throw new ValidationError(OTHER_COST_WORDS.NO_COMPANY, [{ path, message: OTHER_COST_WORDS.NO_COMPANY }])
  if (write) assertManage(caller, company.id)
  return { styleId: style.id, companyId: company.id }
}

/** The list of a style and company, oldest first. */
async function listOf(db: Reader, scope: CostScope): Promise<OtherCostsView> {
  const rows = await db.styleOtherCost.findMany({ where: { styleId: scope.styleId, companyId: scope.companyId }, select: COLUMNS, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  return { otherCosts: rows.map((row) => ({ id: row.id, name: row.name, category: row.category, amount: asMoney('cost', text(row.amount)), version: row.version })) }
}

/** No other row of the list has this name (whatever its letter case). */
async function assertNameFree(tx: CommandTx, scope: CostScope, name: string, except: string | null): Promise<void> {
  const rows = await tx.styleOtherCost.findMany({ where: { styleId: scope.styleId, companyId: scope.companyId }, select: { id: true, name: true } })
  if (rows.some((row) => row.id !== except && sameOtherCostName(row.name, name))) throw refused('conflict', 'NAME_TAKEN', 'body/name')
}

/** The scope of a row's write: the row's own company (a tenant-wide style's row names it), with the write's rights. */
async function rowScope(caller: CommandCaller, styleId: string, costId: string): Promise<CostScope> {
  const owner = isUuid(costId) ? await caller.withClient((db) => db.styleOtherCost.findUnique({ where: { id: costId }, select: { styleId: true, companyId: true } })) : null
  if (!owner || owner.styleId !== styleId) throw new NotFoundError('Other cost not found.')
  return costScope(caller, styleId, owner.companyId, 'params/costId', true)
}

/** A row of this style and company (another's, or an unknown id: not found). */
async function rowOf(tx: Reader, scope: CostScope, costId: string) {
  const row = isUuid(costId) ? await tx.styleOtherCost.findUnique({ where: { id: costId }, select: COLUMNS }) : null
  if (!row || row.styleId !== scope.styleId || row.companyId !== scope.companyId) throw new NotFoundError('Other cost not found.')
  return row
}

export async function listOtherCosts(caller: CommandCaller, styleId: string, query: OtherCostsQuery): Promise<OtherCostsView> {
  const scope = await costScope(caller, styleId, query.companyId, 'querystring/companyId', false)
  return caller.withClient((db) => listOf(db, scope))
}

export async function addOtherCost(caller: CommandCaller, styleId: string, body: CreateOtherCostBody, idempotencyKey?: string): Promise<OtherCostsView> {
  const scope = await costScope(caller, styleId, body.companyId, 'body/companyId', true)
  const name = otherCostNameOf(body.name)
  if (name === null) throw new ValidationError('Type the name of the cost first.', [{ path: 'body/name', ...inWords('Expected 1 to 80 characters on one line.', 'Da 1 a 80 caratteri, su una riga.') }], 'Prima scrivi il nome del costo.')
  // A money.cost field is optional in the contract (left out without the grain): a new cost needs it.
  const amount = body.amount
  if (amount === undefined || !otherCostAmountOk(amount)) throw refused('validation_failed', 'AMOUNT', 'body/amount')
  const { result } = await command(caller, { name: 'costing.addOtherCost', idempotencyKey, input: { styleId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await assertNameFree(tx, scope, name, null)
    const id = newId()
    await tx.styleOtherCost.create({
      data: { id, companyId: scope.companyId, styleId: scope.styleId, name, category: body.category, amount, createdAt: now, updatedAt: now, createdById: tools.context.audience === 'office' ? tools.context.actorId : null },
      select: { id: true },
    })
    tools.audit({ action: 'costing.addOtherCost', recordType: 'StyleOtherCost', recordId: id, companyId: scope.companyId, after: { styleId: scope.styleId, name, category: body.category, amount: markMoney('cost', amount) } })
    return listOf(tx, scope)
  }).catch((error: unknown) => {
    throw isUniqueViolation(error) ? refused('conflict', 'NAME_TAKEN', 'body/name') : error
  })
  return result
}

export async function changeOtherCost(caller: CommandCaller, styleId: string, costId: string, body: UpdateOtherCostBody, idempotencyKey?: string): Promise<OtherCostsView> {
  const scope = await rowScope(caller, styleId, costId)
  const name = body.name === undefined ? undefined : otherCostNameOf(body.name)
  if (name === null) throw new ValidationError('A cost needs a name. The old name stays.', [{ path: 'body/name', ...inWords('Expected 1 to 80 characters on one line.', 'Da 1 a 80 caratteri, su una riga.') }], 'Un costo ha bisogno di un nome: resta quello di prima.')
  if (body.amount !== undefined && !otherCostAmountOk(body.amount)) throw refused('validation_failed', 'AMOUNT', 'body/amount')
  const { result } = await command(caller, { name: 'costing.changeOtherCost', idempotencyKey, input: { styleId, costId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const row = await rowOf(tx, scope, costId)
    if (row.version !== body.version) throw new StaleVersionError('StyleOtherCost', costId, row.version, body.version)
    if (name !== undefined) await assertNameFree(tx, scope, name, costId)
    const next: { name?: string; category?: OtherCostCategory; amount?: string } = {
      ...(name === undefined ? {} : { name }),
      ...(body.category === undefined ? {} : { category: body.category }),
      ...(body.amount === undefined ? {} : { amount: body.amount }),
    }
    const changed = await tx.styleOtherCost.updateMany({ where: { id: costId, version: body.version }, data: { ...next, version: { increment: 1 }, updatedAt: now } })
    if (changed.count !== 1) throw new StaleVersionError('StyleOtherCost', costId, row.version + 1, body.version)
    tools.audit({
      action: 'costing.changeOtherCost',
      recordType: 'StyleOtherCost',
      recordId: costId,
      companyId: scope.companyId,
      before: { name: row.name, category: row.category, amount: markMoney('cost', text(row.amount)) },
      after: { name: next.name ?? row.name, category: next.category ?? row.category, amount: markMoney('cost', next.amount ?? text(row.amount)) },
    })
    return listOf(tx, scope)
  }).catch((error: unknown) => {
    throw isUniqueViolation(error) ? refused('conflict', 'NAME_TAKEN', 'body/name') : error
  })
  return result
}

export async function removeOtherCost(caller: CommandCaller, styleId: string, costId: string, version: number, idempotencyKey?: string): Promise<OtherCostsView> {
  const scope = await rowScope(caller, styleId, costId)
  const { result } = await command(caller, { name: 'costing.removeOtherCost', idempotencyKey, input: { styleId, costId, version } }, async (tools) => {
    const { tx } = tools
    const row = await rowOf(tx, scope, costId)
    if (row.version !== version) throw new StaleVersionError('StyleOtherCost', costId, row.version, version)
    const removed = await tx.styleOtherCost.deleteMany({ where: { id: costId, version } })
    if (removed.count !== 1) throw new StaleVersionError('StyleOtherCost', costId, row.version + 1, version)
    tools.audit({ action: 'costing.removeOtherCost', recordType: 'StyleOtherCost', recordId: costId, companyId: scope.companyId, before: { name: row.name, category: row.category, amount: markMoney('cost', text(row.amount)) } })
    return listOf(tx, scope)
  })
  return result
}
