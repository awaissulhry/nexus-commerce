import type { Prisma } from '@nexus/factory-db'
import type { CheckResult } from '@nexus/factory-domain/core/overrides'
import { DECLARATIONS_MANAGE } from '@nexus/factory-domain/product/compliance/permissions'
import { answerCheck, declaredNo, knownOf, PROTECTION_GOES, protectionCheck, protectionLost, sureOfNo, type ToldProduct } from '@nexus/factory-domain/product/styles/protection'
import { actorOf, type RequestContext } from '../../../core/context'
import type { PpeCategory } from '@nexus/factory-domain/product/styles/rules'
import type { CommandTx } from '../../../core/command'
import { COMMERCE_IMPORT_ACTION } from '../commerce-import/action'
import { mayWrite } from '../materials/store'

type Reads = Pick<CommandTx, 'salesOrderLine' | 'workOrder' | 'item' | 'complianceDocument' | 'ppeRegisterEntry' | 'productSafetyReport' | 'complaint' | 'repairOrder' | 'recallAction' | 'serviceCase' | 'accidentLogEntry' | 'auditLog'>

/**
 * The products of which a piece was made or sold, or is on its way to be: a confirmed order, work that was released, a move of its garments in
 * stock. One that was sold before this app shows itself by its papers (a declaration of conformity that was issued, an entry in the register of
 * protective clothing, a safety report, a line of the accident log, a complaint, a service case, a repair, a recall), or came from the shop,
 * where its pieces were sold. Each table is asked once for all of them.
 */
export async function madeOrSold(tx: Reads, styleIds: readonly string[]): Promise<ReadonlySet<string>> {
  return new Set([...(await madeHere(tx, styleIds)), ...(await cameFromShop(tx, styleIds))])
}

/** The same without what only came from the shop. */
export async function madeHere(tx: Reads, styleIds: readonly string[]): Promise<ReadonlySet<string>> {
  const found = new Set<string>()
  const add = (rows: readonly { readonly styleId: string | null }[]) => rows.forEach((row) => row.styleId && found.add(row.styleId))
  if (styleIds.length === 0) return found
  const styleId = { in: [...styleIds] }
  const of = { where: { styleId }, select: { styleId: true }, distinct: ['styleId' as const] }
  add(await tx.salesOrderLine.findMany({ ...of, where: { styleId, order: { is: { status: { notIn: ['PENDING_APPROVAL', 'CANCELLED'] } } } } }))
  add(await tx.workOrder.findMany({ ...of, where: { styleId, status: { notIn: ['DRAFT', 'CANCELLED'] } } }))
  add((await tx.item.findMany({ where: { variant: { is: { styleId } }, stockMoves: { some: {} } }, select: { variant: { select: { styleId: true } } } })).map((row) => ({ styleId: row.variant?.styleId ?? null })))
  add(await tx.complianceDocument.findMany({ ...of, where: { styleId, kind: 'DECLARATION_OF_CONFORMITY', status: { not: 'DRAFT' } } }))
  add(await tx.ppeRegisterEntry.findMany(of))
  add(await tx.productSafetyReport.findMany(of))
  add(await tx.complaint.findMany(of))
  add(await tx.repairOrder.findMany(of))
  add(await tx.serviceCase.findMany(of))
  add(await tx.accidentLogEntry.findMany(of))
  add(await tx.recallAction.findMany(of))
  return found
}

/** The products that the shop's file started. */
export async function cameFromShop(tx: Pick<Reads, 'auditLog'>, styleIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (styleIds.length === 0) return new Set()
  const rows = await tx.auditLog.findMany({ where: { recordType: 'Style', recordId: { in: [...styleIds] }, action: COMMERCE_IMPORT_ACTION }, select: { recordId: true }, distinct: ['recordId'] })
  return new Set(rows.map((row) => row.recordId))
}

/**
 * The products of these that somebody said "it does not protect" about without a reason that is kept, though they can (factory-domain
 * product/styles/protection `sureOfNo`): an answer from before the rule asked for one. The LAST answer counts; a copy has the one of what it was
 * copied from. Archived ones wait for nobody.
 */
export async function unsureNoes(db: Pick<CommandTx, 'style' | 'productTypeProfile' | '$queryRaw'>, where: Prisma.StyleWhereInput): Promise<{ readonly id: string; readonly companyId: string | null; readonly updatedAt: Date }[]> {
  const noes = await db.style.findMany({
    where: { AND: [where, { protectionSaid: true, ppeCategory: 'NOT_PPE', status: { not: 'ARCHIVED' } }] },
    select: { id: true, companyId: true, updatedAt: true, name: true, nameI18n: true, description: true, productType: true, productTypeProfileId: true, ppeCategory: true, protectionSaid: true, copiedFromStyleId: true },
  })
  const kinds = new Map((await db.productTypeProfile.findMany({ where: { id: { in: [...new Set(noes.flatMap((style) => style.productTypeProfileId ?? []))] } }, select: { id: true, name: true } })).map((kind) => [kind.id, kind.name]))
  const kindOf = (style: (typeof noes)[number]) => kinds.get(style.productTypeProfileId ?? '') ?? null
  const open = noes.filter((style) => !sureOfNo(style, false, kindOf(style)))
  if (open.length === 0) return []
  const ids = [...new Set(open.flatMap((style) => [style.id, ...(style.copiedFromStyleId ? [style.copiedFromStyleId] : [])]))]
  const answers = await db.$queryRaw<{ id: string; copied: boolean; codes: unknown }[]>`
    SELECT DISTINCT ON ("recordId") "recordId"::text AS "id", "action" = 'product.styles.duplicate' AS "copied", "after" #> '{overridden,codes}' AS "codes"
      FROM "AuditLog"
     WHERE "recordType" = 'Style' AND "recordId" = ANY(${ids}::uuid[]) AND (jsonb_exists("after", 'ppeCategory') OR jsonb_exists("after", 'protectionSaid'))
     ORDER BY "recordId", "at" DESC, "id" DESC`
  const kept = new Map(answers.map((row) => [row.id, { copied: row.copied, reason: Array.isArray(row.codes) && row.codes.includes(PROTECTION_GOES) }]))
  const reasonKept = (style: (typeof open)[number]): boolean => {
    const own = kept.get(style.id)
    return own?.reason === true || (own?.copied === true && style.copiedFromStyleId !== null && kept.get(style.copiedFromStyleId)?.reason === true)
  }
  return open.filter((style) => !sureOfNo(style, reasonKept(style), kindOf(style))).map(({ id, companyId, updatedAt }) => ({ id, companyId, updatedAt }))
}

/**
 * The stop of a change that takes a product's protection away (factory-domain product/styles/protection); null: nothing to ask. A product nobody
 * spoke about yet counts as protective until now, and riding clothing asks in any case, also after a "yes" and before its first piece.
 */
export async function protectionStop(
  tx: CommandTx,
  context: RequestContext,
  style: ToldProduct & { readonly id: string; readonly companyId: string | null; readonly ppeCategory: PpeCategory; readonly protectionSaid: boolean },
  to: PpeCategory,
): Promise<CheckResult | null> {
  const lost = protectionLost(style.protectionSaid ? style.ppeCategory : 'CATEGORY_II', to)
  if (!lost) return null
  const out = (await madeOrSold(tx, [style.id])).has(style.id)
  const shop = out && !(await madeHere(tx, [style.id])).has(style.id)
  const mayDeclare = mayWrite(actorOf(context), DECLARATIONS_MANAGE, style.companyId)
  if (style.protectionSaid && out) return protectionCheck(lost, mayDeclare)
  const named = knownOf(style)
  if (!out && named === 'HARMLESS') return null
  const [here, none] = [[style.name], [] as string[]]
  return answerCheck({ usual: named === 'PROTECTS' ? here : none, unsure: named === 'UNSURE' ? here : none, out: named === 'HARMLESS' && !shop ? here : none, shop: named === 'HARMLESS' && shop ? here : none, lost, mayDeclare })
}

/** The same for a product that is being made with "no" from the start, unless it is harmless for sure, by its words or by its `kind`. */
export function declarationStop(
  context: RequestContext,
  style: ToldProduct & { readonly companyId: string | null; readonly ppeCategory: PpeCategory; readonly protectionSaid: boolean },
  kind?: string | null,
): CheckResult | null {
  const lost = style.protectionSaid ? declaredNo(style, style.ppeCategory, kind) : null
  if (!lost) return null
  const usual = knownOf(style, kind) === 'PROTECTS'
  return answerCheck({ usual: usual ? [style.name] : [], unsure: usual ? [] : [style.name], out: [], lost, mayDeclare: mayWrite(actorOf(context), DECLARATIONS_MANAGE, style.companyId) })
}
