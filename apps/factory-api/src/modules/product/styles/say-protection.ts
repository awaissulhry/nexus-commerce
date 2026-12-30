import type { Prisma } from '@nexus/factory-db'
import { ConflictError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { designerMayWrite } from '@nexus/factory-domain/product/drafts/refusals'
import { DECLARATIONS_MANAGE } from '@nexus/factory-domain/product/compliance/permissions'
import { beforeAgain, maySayBack, sayPlan, type SayLeft } from '@nexus/factory-domain/product/styles/say-protection'
import type { PpeCategory } from '@nexus/factory-domain/product/styles/rules'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { mayDesign, mayManage, type DraftState } from '../drafts/may-edit'
import { mayWrite } from '../materials/store'
import { cameFromShop, madeHere, madeOrSold, unsureNoes } from './protection'
import { contextOf } from './store'
import { styleWall } from './styles'
import { QUALITY_INSPECTIONS_RECORD } from '@nexus/factory-domain/quality/final/permissions'
import { saidWhileAlone } from '../../../platform/approvals/alone'

/**
 * POST /product/styles/say-protection: "Does it protect the rider?", for one product or for many, in one command (factory-domain
 * product/styles/say-protection decides). Who may edit a product answers for it. Products somebody answered for meanwhile, and those this
 * person may not answer for, stay as they are and are named; one reason counts for all of a press. It is no change of the product (nobody
 * had said it), so the edit rule of its lifecycle does not ask for a change order.
 *
 * POST /product/styles/say-protection/undo takes that answer back, by who gave it, while nothing of the product changed since.
 */

export const SAY_PROTECTION = 'product.styles.sayProtection'

const COLUMNS = { id: true, code: true, name: true, nameI18n: true, description: true, companyId: true, productType: true, status: true, version: true, ppeCategory: true, protectionSaid: true, ppeStandard: true, ppeClass: true } as const satisfies Prisma.StyleSelect

async function lockedStyles(tools: CommandTools, ids: readonly string[]) {
  const { tx, context } = tools
  await tx.$queryRaw`SELECT 1 FROM "Style" WHERE "id" = ANY(${[...ids].sort()}::uuid[]) ORDER BY "id" FOR UPDATE`
  const rows = await tx.style.findMany({ where: { AND: [styleWall(actorOf(context)), { id: { in: [...ids] } }] }, select: COLUMNS, orderBy: [{ code: 'asc' }, { id: 'asc' }] })
  if (rows.length < ids.length) throw new NotFoundError('Style not found.', 'Il modello non si trova.')
  return rows
}

/** The state of each product's newest version (who only designs writes while that is a draft). */
async function newestOf(tx: CommandTx, styles: readonly { readonly id: string }[]): Promise<ReadonlyMap<string, DraftState>> {
  const rows = await tx.styleRevision.findMany({ where: { styleId: { in: styles.map((style) => style.id) } }, select: { styleId: true, status: true }, orderBy: { revision: 'asc' } })
  return new Map(rows.map((row) => [row.styleId, row.status]))
}
/** Who may edit the product answers for it, and takes the answer back. */
const mayAnswer = (context: RequestContext, style: { readonly companyId: string | null }, newest: DraftState | undefined): boolean =>
  mayManage(context, style.companyId) || (mayDesign(context, style.companyId) && designerMayWrite(newest ?? null))

export interface SayBody {
  readonly styleIds: readonly string[]
  readonly protects: boolean
  readonly override?: OverrideInput | undefined
}

type SayAnswer = { said: { id: string; code: string; name: string; version: number }[]; left: { id: string; code: string; name: string; because: SayLeft }[] }
/** Nothing was left to answer: the command ends without a change (and without a row in the history), and says what stays open. */
class NothingToSay extends Error {
  constructor(readonly answer: SayAnswer) {
    super('nothing to say')
  }
}

export async function sayProtection(caller: CommandCaller, body: SayBody, idempotencyKey?: string): Promise<SayAnswer> {
  const context = contextOf(caller)
  const { result } = await command(caller, { name: SAY_PROTECTION, idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    const styles = await lockedStyles(tools, [...new Set(body.styleIds)])
    const newest = await newestOf(tx, styles)
    // "Yes" takes nothing away: only a "no" asks what is out there.
    const again = new Set((await unsureNoes(tx, { id: { in: styles.filter((style) => style.protectionSaid).map((style) => style.id) } })).map((row) => row.id))
    const out = body.protects ? new Set<string>() : await madeOrSold(tx, styles.filter((style) => !style.protectionSaid || again.has(style.id)).map((style) => style.id))
    const shop = out.size === 0 ? new Set<string>() : await cameFromShop(tx, [...out])
    const here = shop.size === 0 ? out : await madeHere(tx, [...shop])
    const rows = styles.map((style) => {
      const mayEdit = mayAnswer(context, style, newest.get(style.id))
      return { ...style, unsureNo: again.has(style.id), open: style.status !== 'ARCHIVED', mayEdit, mayDeclare: mayWrite(actorOf(context), DECLARATIONS_MANAGE, style.companyId), outThere: out.has(style.id), fromShop: shop.has(style.id) && !here.has(style.id) }
    })
    const plan = sayPlan(rows, body.protects)
    if (plan.say.length === 0 && plan.left.every((entry) => entry.because === 'EDIT')) throw new ForbiddenError('Who may edit the product says if it protects its rider.', 'Se il prodotto protegge chi lo porta lo dice chi può cambiare il prodotto.')
    await passChecks(tools, plan.check ? [plan.check] : [], body.override)
    const ppeCategory: PpeCategory = body.protects ? 'CATEGORY_II' : 'NOT_PPE'
    const left = plan.left.map(({ row, because }) => ({ id: row.id, code: row.code, name: row.name, because }))
    if (plan.say.length === 0) throw new NothingToSay({ said: [], left })
    await tx.style.updateMany({ where: { id: { in: plan.say.map((row) => row.id) } }, data: { protectionSaid: true, ppeCategory, version: { increment: 1 }, updatedAt: now } })
    for (const row of plan.say) {
      // "It does not protect" lets who is alone check their own work: said so.
      const said = body.protects || context.audience !== 'office' ? {} : await saidWhileAlone(tx, { companyId: row.companyId, personId: context.actorId, permission: QUALITY_INSPECTIONS_RECORD })
      tools.audit({ recordType: 'Style', recordId: row.id, companyId: row.companyId, before: { ppeCategory: row.ppeCategory, protectionSaid: row.protectionSaid }, after: { ppeCategory, protectionSaid: true, ...said } })
      tools.emit({ type: 'style.updated', subject: row.id, companyId: row.companyId, payload: { styleId: row.id, code: row.code, fields: ['ppeCategory', 'protectionSaid'] } })
    }
    return { said: plan.say.map((row) => ({ id: row.id, code: row.code, name: row.name, version: row.version + 1 })), left }
  }).catch((error: unknown) => {
    if (error instanceof NothingToSay) return { result: error.answer }
    throw error
  })
  return result
}

export interface SayBackBody {
  readonly styles: readonly { readonly id: string; readonly version: number }[]
}

export async function sayProtectionBack(caller: CommandCaller, body: SayBackBody, idempotencyKey?: string) {
  const { result } = await command(caller, { name: 'product.styles.sayProtectionBack', idempotencyKey, input: body }, async (tools) => {
    const { tx, now, context } = tools
    if (context.audience !== 'office') throw new ForbiddenError()
    const asked = new Map(body.styles.map((entry) => [entry.id, entry.version]))
    const styles = await lockedStyles(tools, [...asked.keys()])
    const answers = await tx.auditLog.findMany({ where: { action: SAY_PROTECTION, recordType: 'Style', recordId: { in: styles.map((style) => style.id) } }, select: { recordId: true, before: true, actorId: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
    // The LAST answer of each product counts, whoever gave it: only one's own is taken back.
    const last = new Map(answers.map((row) => [row.recordId, row]))
    const beforeOf = new Map([...last].map(([id, row]) => [id, row.actorId === context.actorId ? ((row.before as { ppeCategory?: PpeCategory; protectionSaid?: boolean } | null) ?? null) : null]))
    /** What it goes back to: as nobody had said it, or (a "no" that was answered once more) as ./say-protection says. */
    const backTo = (style: (typeof styles)[number]): { readonly ppeCategory: PpeCategory; readonly protectionSaid: boolean } | null => {
      const before = beforeOf.get(style.id)
      return !before?.ppeCategory ? null : before.protectionSaid === true ? beforeAgain(style.ppeCategory) : { ppeCategory: before.ppeCategory, protectionSaid: false }
    }
    const newest = await newestOf(tx, styles)
    const open: typeof styles = []
    const kept: typeof styles = []
    for (const style of styles) {
      const before = backTo(style)?.ppeCategory ?? null
      const back = before !== null && mayAnswer(context, style, newest.get(style.id)) && style.protectionSaid && style.version === asked.get(style.id) && maySayBack({ ppeCategory: style.ppeCategory, ppeStandard: style.ppeStandard, ppeClass: style.ppeClass }, before)
      ;(back ? open : kept).push(style)
    }
    if (open.length === 0) throw new ConflictError('It was changed since: answer it again on the product’s page.', 'Nel frattempo è cambiato: rispondi di nuovo nella pagina del prodotto.')
    for (const style of open) {
      const { ppeCategory, protectionSaid } = backTo(style)!
      await tx.style.update({ where: { id: style.id }, data: { protectionSaid, ppeCategory, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.audit({ recordType: 'Style', recordId: style.id, companyId: style.companyId, before: { ppeCategory: style.ppeCategory, protectionSaid: true }, after: { ppeCategory, protectionSaid } })
      tools.emit({ type: 'style.updated', subject: style.id, companyId: style.companyId, payload: { styleId: style.id, code: style.code, fields: ['ppeCategory', 'protectionSaid'] } })
    }
    const named = (rows: typeof styles) => rows.map((row) => ({ id: row.id, code: row.code, name: row.name }))
    const stands = new Set(open.filter((style) => backTo(style)!.protectionSaid).map((style) => style.id))
    return { open: named(open.filter((style) => !stands.has(style.id))), stands: named(open.filter((style) => stands.has(style.id))), kept: named(kept) }
  })
  return result
}
