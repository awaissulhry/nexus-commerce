import type { FactoryClient } from '@nexus/factory-db'
import { saidOf, ConflictError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import type { GeneratedSkus, GenerateSkusBody, StyleView, UpdateSkuBody } from '@nexus/factory-domain/product/styles/contracts'
import { generatePlan, isEmptyPlan, isOffered, skuClashes, skuMachine, type MatrixPlan } from '@nexus/factory-domain/product/styles/matrix'
import { PRODUCT_STYLES_MANAGE } from '@nexus/factory-domain/product/styles/permissions'
import { parseGtin, skuProblem } from '@nexus/factory-domain/product/styles/sku'
import { namesAgain } from '../commerce-import/take-back'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
// B-W2b-227: the edit rule of a barcode change and the shipped SKU's GTIN in words.
import { requireEditRule } from '../lifecycle/edit-rule'
import { shippedCells, shippedGtinWords } from '../gtin/store'
import {
  assertMayWrite,
  bumpVersion,
  COLOURWAY_COLUMNS,
  contextOf,
  isUniqueViolation,
  lockStyle,
  offerOf,
  readParts,
  readStyle,
  styleViewInTx,
  styleViewOf,
  VARIANT_COLUMNS,
} from './store'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The colour x size SKU matrix (feature PRD-005; factory-domain product/styles/matrix and sku): generating the SKUs,
 * one cell switched on or off, a barcode (GTIN) per SKU, and `applyMatrixPlan`, which every command that changes what
 * a style offers (its range, its colourways) calls with factory-domain's plan. A SKU is never deleted: off is ARCHIVED.
 * Every SKU written has its own audit row, and the style one more that lists them; one `style.skus_changed` event.
 */

export interface MatrixStyle {
  readonly id: string
  readonly code: string
  readonly companyId: string | null
}

export interface AppliedPlan {
  readonly created: readonly { readonly id: string; readonly colourwayId: string; readonly size: string; readonly sku: string }[]
  readonly archived: number
  readonly restored: number
}

const skuConflict = (skus: readonly string[]) =>
  new ConflictError(`SKU ${skus.slice(0, 5).join(', ')}${skus.length > 5 ? ' …' : ''} exists already in the tenant: change the style or colourway code before making it.`, `Lo SKU ${skus.slice(0, 5).join(', ')}${skus.length > 5 ? ' …' : ''} c’è già: prima cambia il codice del modello o del colore.`)

/** The SKUs of the plan that may not be made: too long or odd (a 400), or taken in the tenant (a 409). */
async function checkNewSkus(client: FactoryClient | CommandTx, plan: MatrixPlan): Promise<void> {
  const problems = plan.create.map((entry) => skuProblem(entry.sku)).filter((problem): problem is string => problem !== null)
  if (problems.length > 0) throw new ValidationError('The SKUs cannot be made.', problems.slice(0, 20).map((message) => ({ path: 'sku', message })), 'Gli SKU non si possono fare.')
  if (plan.create.length === 0) return
  const taken = await client.variant.findMany({ where: { sku: { in: plan.create.map((entry) => entry.sku) } }, select: { sku: true } })
  const clashes = skuClashes(plan, new Set(taken.map((row) => row.sku)))
  if (clashes.length > 0) throw skuConflict(clashes)
}

/**
 * Writes a matrix plan inside a command, after the style's lock: new SKUs, SKUs off and on again. Answers what it did
 * (nothing for an empty plan); the caller emits the event (`emitSkus`).
 */
export async function applyMatrixPlan(tools: CommandTools, style: MatrixStyle, plan: MatrixPlan, action?: Permission): Promise<AppliedPlan> {
  if (isEmptyPlan(plan)) return { created: [], archived: 0, restored: 0 }
  const { tx, now, context } = tools
  await checkNewSkus(tx, plan)
  const createdById = context.audience === 'office' ? context.actorId : null
  const created = plan.create.map((entry) => ({ id: newId(), ...entry }))
  if (created.length > 0) {
    await tx.variant.createMany({ data: created.map((entry) => ({ id: entry.id, styleId: style.id, colourwayId: entry.colourwayId, size: entry.size, sku: entry.sku, createdAt: now, updatedAt: now, createdById })) })
  }
  const moved = async (ids: readonly string[], status: 'ACTIVE' | 'ARCHIVED') => {
    if (ids.length === 0) return []
    const rows = await tx.variant.findMany({ where: { id: { in: [...ids] }, styleId: style.id }, select: { id: true, sku: true, status: true } })
    await tx.variant.updateMany({ where: { id: { in: rows.map((row) => row.id) } }, data: { status, version: { increment: 1 } } })
    return rows
  }
  const archived = await moved(plan.archive, 'ARCHIVED')
  const restored = await moved(plan.restore, 'ACTIVE')
  if (restored.length > 0) await namesAgain(tools, style.id)
  const at = { ...(action ? { action } : {}), recordType: 'Variant', companyId: style.companyId } as const
  for (const entry of created) tools.audit({ ...at, recordId: entry.id, after: { sku: entry.sku, colourwayId: entry.colourwayId, size: entry.size, status: 'ACTIVE' } })
  for (const row of archived) tools.audit({ ...at, recordId: row.id, before: { status: row.status }, after: { status: 'ARCHIVED' } })
  for (const row of restored) tools.audit({ ...at, recordId: row.id, before: { status: row.status }, after: { status: 'ACTIVE' } })
  tools.audit({
    ...(action ? { action } : {}),
    recordType: 'Style',
    recordId: style.id,
    companyId: style.companyId,
    after: { skus: { created: created.map((entry) => entry.sku), archived: archived.map((row) => row.sku), restored: restored.map((row) => row.sku) } },
  })
  return { created, archived: archived.length, restored: restored.length }
}

/** The style.skus_changed event of what a command did to the SKUs (none when nothing). */
export function emitSkus(tools: CommandTools, style: MatrixStyle, applied: AppliedPlan, updated = 0): void {
  if (applied.created.length + applied.archived + applied.restored + updated === 0) return
  tools.emit({
    type: 'style.skus_changed',
    subject: style.id,
    companyId: style.companyId,
    payload: { styleId: style.id, code: style.code, created: applied.created.length, archived: applied.archived, restored: applied.restored, updated },
  })
}

/**
 * A product goes into use for the first time and nobody made its SKUs: each colour and size it is released for gets one, so it can be
 * ordered at once. A person who made some of them chose which; then nothing is added. A SKU that cannot be made (its code is taken) never
 * holds the release: the order that names it asks, as before.
 */
export async function skusAtFirstUse(tools: CommandTools, style: MatrixStyle, revisionId: string): Promise<void> {
  await makeFirstSkus(tools, style, await tools.tx.styleRevision.findUniqueOrThrow({ where: { id: revisionId }, select: { releasedColourwayIds: true, releasedSizes: true } }))
}

/**
 * The same at its first order. With a version in force: the colours and sizes that version is released for. When the order comes before the first release:
 * everything the product says itself, for that is no question to the person who confirms.
 */
export async function skusAtFirstOrder(tools: CommandTools, style: MatrixStyle): Promise<void> {
  if (!(await hasNoSku(tools.tx, style.id))) return
  await lockStyle(tools.tx, style.id) // Two first orders in one moment: the second finds them made.
  const inForce = await tools.tx.styleRevision.findFirst({ where: { styleId: style.id, status: 'RELEASED' }, orderBy: { revision: 'desc' }, select: { releasedColourwayIds: true, releasedSizes: true } })
  await makeFirstSkus(tools, style, inForce ?? { releasedColourwayIds: [], releasedSizes: [] })
}

/** Nobody made a SKU of this product yet, in no colour, also none that was switched off again. */
export const hasNoSku = async (db: FactoryClient | CommandTx, styleId: string): Promise<boolean> => (await db.variant.findFirst({ where: { styleId }, select: { id: true } })) === null

async function makeFirstSkus(tools: CommandTools, style: MatrixStyle, scope: { readonly releasedColourwayIds: readonly string[]; readonly releasedSizes: readonly string[] }): Promise<void> {
  const { tx } = tools
  if (!(await hasNoSku(tx, style.id))) return
  const { sizes } = await tx.style.findUniqueOrThrow({ where: { id: style.id }, select: { sizes: true } })
  const colourways = await tx.colourway.findMany({ where: { styleId: style.id }, select: COLOURWAY_COLUMNS, orderBy: [{ createdAt: 'asc' }, { code: 'asc' }] })
  const whole = generatePlan(style.code, offerOf(sizes, colourways), [])
  const plan = { ...whole, create: whole.create.filter((cell) => (scope.releasedColourwayIds.length === 0 || scope.releasedColourwayIds.includes(cell.colourwayId)) && (scope.releasedSizes.length === 0 || scope.releasedSizes.includes(cell.size))) }
  try {
    await checkNewSkus(tx, plan)
  } catch (error) {
    if (error instanceof ConflictError || error instanceof ValidationError) return
    throw error
  }
  emitSkus(tools, style, await applyMatrixPlan(tools, style, plan))
}

function openStyle(status: string): void {
  if (status === 'ARCHIVED') throw new InvalidStateError('This style is archived: reactivate it before changing its SKUs.', 'Questo modello è archiviato: prima riattivalo, poi cambia i suoi SKU.')
}

/**
 * product.styles.generateSkus: a SKU for every colourway and size of the range that has none (PRD-005). A cell switched
 * off stays off. `dryRun` answers the SKUs it would make and writes nothing. Generating also starts the matrix
 * following the style's range and colourways (factory-domain matrix).
 */
export async function generateSkus(caller: CommandCaller, styleId: string, body: GenerateSkusBody, idempotencyKey?: string): Promise<GeneratedSkus> {
  const context = contextOf(caller)
  const seen = await readStyle(caller, styleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId)
  openStyle(seen.status)
  const describe = (created: readonly { colourwayId: string; size: string; sku: string }[], codes: ReadonlyMap<string, string>) =>
    created.map((entry) => ({ colourwayId: entry.colourwayId, colourwayCode: codes.get(entry.colourwayId) ?? '', size: entry.size, sku: entry.sku }))

  if (body.dryRun) {
    const { plan, parts } = await caller.withClient(async (client) => {
      const parts = await readParts(client, seen)
      const plan = generatePlan(seen.code, offerOf(seen.sizes, parts.colourways), parts.variants)
      await checkNewSkus(client, plan)
      return { plan, parts }
    })
    const codes = new Map(parts.colourways.map((colourway) => [colourway.id, colourway.code]))
    return { dryRun: true, skus: describe(plan.create, codes), style: styleViewOf(seen, parts) }
  }

  const { result } = await command(caller, { name: 'product.styles.generateSkus', idempotencyKey, input: { styleId, ...body } }, async (tools) => {
    const { tx } = tools
    const locked = await lockStyle(tx, styleId)
    openStyle(locked.status)
    const row = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { sizes: true } })
    const colourways = await tx.colourway.findMany({ where: { styleId }, select: COLOURWAY_COLUMNS, orderBy: [{ createdAt: 'asc' }, { code: 'asc' }] })
    const variants = await tx.variant.findMany({ where: { styleId }, select: VARIANT_COLUMNS })
    const plan = generatePlan(locked.code, offerOf(row.sizes, colourways), variants)
    const style = { id: styleId, code: locked.code, companyId: locked.companyId }
    const applied = await applyMatrixPlan(tools, style, plan)
    // Nothing to make is still an answer: one audit row says the matrix was asked for and was complete.
    if (applied.created.length === 0) tools.audit({ recordType: 'Style', recordId: styleId, companyId: locked.companyId, after: { skus: { created: [] } } })
    emitSkus(tools, style, applied)
    const codes = new Map(colourways.map((colourway) => [colourway.id, colourway.code]))
    return { dryRun: false, skus: describe(applied.created, codes), style: await styleViewInTx(tools, styleId) }
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('Another SKU was made at the same time: load the style and generate again.', 'Un altro SKU è stato fatto nello stesso momento: rileggi il modello e riprova.')
    throw error
  })
  return result
}

/**
 * product.styles.updateSku: one cell switched off (ARCHIVED) or on again (ACTIVE: only a cell the style offers, PRD-005),
 * and its barcode set, changed or removed (GTIN, check digit checked, unique in the tenant). Versioned per SKU.
 */
export async function updateSku(caller: CommandCaller, styleId: string, skuId: string, body: UpdateSkuBody, idempotencyKey?: string): Promise<StyleView> {
  const context = contextOf(caller)
  const seen = await readStyle(caller, styleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId)
  openStyle(seen.status)
  if (!isUuid(skuId)) throw new NotFoundError('SKU not found.', 'Lo SKU non si trova.')
  const before = await caller.withClient((client) => client.variant.findUnique({ where: { id: skuId }, select: VARIANT_COLUMNS }))
  if (!before || before.styleId !== styleId) throw new NotFoundError('SKU not found.', 'Lo SKU non si trova.')
  let gtin: string | null | undefined
  if (body.gtin === null) gtin = null
  else if (body.gtin !== undefined) {
    const parsed = parseGtin(body.gtin)
    if (!parsed.ok) throw new ValidationError('The SKU is not valid.', [{ path: 'body/gtin', ...saidOf(parsed) }], 'Lo SKU così non va bene.')
    gtin = parsed.gtin
  }
  if (gtin === undefined && body.status === undefined) return styleViewOf(seen, await caller.withClient((client) => readParts(client, seen)))

  const { result } = await command(caller, { name: 'product.styles.updateSku', idempotencyKey, input: { styleId, skuId, ...body } }, async (tools) => {
    const { tx } = tools
    const locked = await lockStyle(tx, styleId)
    openStyle(locked.status)
    await bumpVersion(tx, 'variant', skuId, body.version)
    const current = await tx.variant.findUniqueOrThrow({ where: { id: skuId }, select: VARIANT_COLUMNS })
    const move = body.status !== undefined && body.status !== current.status ? body.status : undefined
    if (move) {
      assertTransition(skuMachine, current.status, move)
      if (move === 'ACTIVE') {
        const style = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { sizes: true } })
        const colourways = await tx.colourway.findMany({ where: { styleId }, select: { id: true, code: true, status: true } })
        if (!isOffered(offerOf(style.sizes, colourways), current)) {
          throw new InvalidStateError(`SKU ${current.sku} is not offered: its colourway is archived or size ${sizeShown(current.size)} is not in the range. Change the style first.`, `Lo SKU ${current.sku} non è offerto: il suo colore è archiviato, o la taglia ${sizeShown(current.size)} non è tra quelle del modello. Prima cambia il modello.`)
        }
      }
    }
    if (gtin !== undefined && gtin !== null && gtin !== current.gtin) {
      const holder = await tx.variant.findFirst({ where: { gtin, id: { not: skuId } }, select: { sku: true } })
      if (holder) throw new ConflictError(`GTIN ${gtin} is on SKU ${holder.sku} already.`, `Il GTIN ${gtin} è già dello SKU ${holder.sku}.`)
    }
    // B-W2b-227: a barcode is the style's DETAILS (its edit rule), and a shipped SKU's GTIN stays — in words before the database.
    if (gtin !== undefined && gtin !== current.gtin) await requireEditRule(tx, styleId, 'DETAILS')
    if (gtin !== undefined && gtin !== current.gtin && current.gtin !== null && (await shippedCells(tx, styleId)).has(`${current.colourwayId}|${current.size}`)) {
      throw new ConflictError(shippedGtinWords(current.sku, current.gtin))
    }
    const data = { ...(gtin === undefined ? {} : { gtin }), ...(move ? { status: move } : {}) }
    const shape = (row: { gtin: string | null; status: string }) => ({ ...(gtin === undefined ? {} : { gtin: row.gtin }), ...(move ? { status: row.status } : {}) })
    if (Object.keys(data).length > 0) await tx.variant.update({ where: { id: skuId }, data, select: { id: true } })
    if (move === 'ACTIVE') await namesAgain(tools, styleId)
    tools.audit({ recordType: 'Variant', recordId: skuId, companyId: locked.companyId, before: { sku: current.sku, ...shape(current) }, after: { sku: current.sku, ...shape({ gtin: gtin === undefined ? current.gtin : gtin, status: move ?? current.status }) } })
    const style = { id: styleId, code: locked.code, companyId: locked.companyId }
    emitSkus(tools, style, { created: [], archived: move === 'ARCHIVED' ? 1 : 0, restored: move === 'ACTIVE' ? 1 : 0 }, gtin !== undefined ? 1 : 0)
    return styleViewInTx(tools, styleId)
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('This GTIN is on another SKU already.', 'Questo GTIN è già di un altro SKU.')
    throw error
  })
  return result
}
