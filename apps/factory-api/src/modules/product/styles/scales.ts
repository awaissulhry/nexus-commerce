import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { inWords, ConflictError, InvalidStateError, NotFoundError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import type { AddSizesBody, CreateScaleBody, ListScalesQuery, ReorderSizesBody, ScaleRow, ScaleView, UpdateScaleBody, UpdateSizeBody } from '@nexus/factory-domain/product/sizes/contracts'
import {
  insertSizes,
  measureUnitProblems,
  measureUnitsOf,
  normaliseScale,
  normaliseSize,
  reorderProblems,
  scaleOrder,
  scaleProblems,
  sequenceOf,
  sizeCodeChangeRefusal,
  sizeListProblems,
  sizeMachine,
  sizeProblems,
  sizeScaleMachine,
  type BodyMeasures,
  type MasterStatus,
  type SizeFields,
} from '@nexus/factory-domain/product/sizes/rules'
import { usualMeasuresOf, waitsForALook } from '@nexus/factory-domain/product/sizes/usual'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
// B-W2b-224 (PRD-049): a scale of two dimensions (size and fit): every size names its fit, refused in words before the database does.
import { fitProblems, normaliseFit } from '@nexus/factory-domain/product/grading/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { afterCursor, decodeCursor, encodeCursor } from './cursor'
import {
  assertMayWrite,
  bumpVersion,
  clearBodyMeasures,
  contextOf,
  invalid,
  isUniqueViolation,
  lockScale,
  prefixed,
  readScale,
  SCALE_COLUMNS,
  SCALE_SCOPE,
  SIZE_COLUMNS,
  type ScaleRowData,
  type SizeRowData,
} from './store'
// N33: the filter bar above the list.
import { SIZE_SCALE_FILTERS, yesNo } from '@nexus/factory-domain/views/filters/lists/products'
import { asksOf, filterWhere } from '../../../platform/list-filters/where'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The size scale library (A2 SCR-049, size scales tab; features PRD-047, PRD-022): scales with their ordered sizes and
 * body measures. While no style uses a scale its code and order may change; once one does, sizes are still added (at
 * the end or before a size), edited (label, measures) and archived, and a size's code changes only while nothing names
 * it (factory-domain product/sizes). Writes to a scale's sizes lock the scale row first (command()'s guard on the scale,
 * or `lockScale`), then the sizes; a style that picks sizes holds the scale FOR SHARE meanwhile.
 */

const SCALE_NOUN = 'size scale'

/** The scale's sizes as the order needs them, every status. */
const readSizes = (client: FactoryClient | CommandTx, scaleId: string): Promise<SizeRowData[]> =>
  client.size.findMany({ where: { scaleId }, select: SIZE_COLUMNS, orderBy: [{ seq: 'asc' }, { code: 'asc' }] })

const styleCountOf = (client: FactoryClient | CommandTx, scaleId: string): Promise<number> => client.style.count({ where: { sizeScaleId: scaleId } })

/**
 * The scale's size codes something names: a style's range or base size, a SKU, a BOM size quantity, certificate
 * coverage, a quote or order line's size or base size. Their codes never change.
 */
export async function sizeCodesInUse(client: FactoryClient | CommandTx, scaleId: string): Promise<Set<string>> {
  const styles = await client.style.findMany({ where: { sizeScaleId: scaleId }, select: { id: true, sizes: true, baseSize: true } })
  const used = new Set<string>()
  for (const style of styles) {
    for (const size of style.sizes) used.add(size)
    if (style.baseSize) used.add(style.baseSize)
  }
  if (styles.length === 0) return used
  const styleId = { in: styles.map((style) => style.id) }
  const add = (rows: readonly { size?: string | null; baseSize?: string | null; sizes?: readonly string[] }[]) => {
    for (const row of rows) {
      if (row.size) used.add(row.size)
      if (row.baseSize) used.add(row.baseSize)
      for (const size of row.sizes ?? []) used.add(size)
    }
  }
  add(await client.variant.findMany({ where: { styleId }, select: { size: true }, distinct: ['size'] }))
  add(await client.bomLineSize.findMany({ where: { bomLine: { styleId } }, select: { size: true }, distinct: ['size'] }))
  add(await client.certificateCoverage.findMany({ where: { styleId }, select: { sizes: true } }))
  add(await client.quoteLineSize.findMany({ where: { line: { styleId } }, select: { size: true }, distinct: ['size'] }))
  add(await client.quoteLine.findMany({ where: { styleId, baseSize: { not: null } }, select: { baseSize: true }, distinct: ['baseSize'] }))
  add(await client.salesOrderLineSize.findMany({ where: { line: { styleId } }, select: { size: true }, distinct: ['size'] }))
  add(await client.salesOrderLine.findMany({ where: { styleId, baseSize: { not: null } }, select: { baseSize: true }, distinct: ['baseSize'] }))
  return used
}

// ---- views --------------------------------------------------------------------------------------------------------------

function scaleRowView(row: ScaleRowData, sizes: readonly Pick<SizeRowData, 'code' | 'seq' | 'status'>[], styleCount: number): ScaleRow {
  return {
    id: row.id,
    companyId: row.companyId,
    code: row.code,
    name: row.name,
    dimensions: row.dimensions,
    usualMeasures: row.usualMeasures,
    codes: scaleOrder(sizes.filter((size) => size.status === 'ACTIVE')),
    styleCount,
    status: row.status,
    version: row.version,
    updatedAt: toUtcIso(row.updatedAt),
  }
}

function scaleViewOf(row: ScaleRowData, sizes: readonly SizeRowData[], styleCount: number, inUse: ReadonlySet<string>): ScaleView {
  const ordered = [...sizes].sort((a, b) => a.seq - b.seq || (a.code < b.code ? -1 : 1))
  return {
    ...scaleRowView(row, sizes, styleCount),
    sizes: ordered.map((size) => ({
      id: size.id,
      code: size.code,
      label: size.label,
      seq: size.seq,
      bodyMeasures: (size.bodyMeasures as BodyMeasures | null) ?? null,
      fitCode: size.fitCode,
      status: size.status,
      version: size.version,
      inUse: inUse.has(size.code),
    })),
    measureUnits: measureUnitsOf(ordered.map((size) => ({ bodyMeasures: (size.bodyMeasures as BodyMeasures | null) ?? null }))),
    createdAt: toUtcIso(row.createdAt),
    createdById: row.createdById,
  }
}

async function viewWith(client: FactoryClient | CommandTx, scaleId: string): Promise<ScaleView> {
  const row = await client.sizeScale.findUniqueOrThrow({ where: { id: scaleId }, select: SCALE_COLUMNS })
  return scaleViewOf(row, await readSizes(client, scaleId), await styleCountOf(client, scaleId), await sizeCodesInUse(client, scaleId))
}

// ---- reads --------------------------------------------------------------------------------------------------------------

const scaleWall = (actor: Actor): Prisma.SizeScaleWhereInput => scopeWhere(actor, PRODUCT_STYLES_VIEW, SCALE_SCOPE) as Prisma.SizeScaleWhereInput

/** N33: what the filter bar asks. */
const barWhere = (actor: Actor, term: string | undefined): Prisma.SizeScaleWhereInput =>
  filterWhere<typeof SIZE_SCALE_FILTERS, Prisma.SizeScaleWhereInput>(SIZE_SCALE_FILTERS, asksOf(actor, SIZE_SCALE_FILTERS, term), {
    status: ({ values }) => ({ status: { in: [...values] as ('ACTIVE' | 'ARCHIVED')[] } }),
    used: ({ values }) => {
      const used = yesNo(values)
      return used === undefined ? {} : { styles: used ? { some: {} } : { none: {} } }
    },
  })

/** The scales the caller may see, by code (SCR-049). */
export async function listScales(caller: CommandCaller, query: ListScalesQuery): Promise<{ scales: ScaleRow[]; nextCursor: string | null; count: number }> {
  const context = contextOf(caller)
  const search = query.q?.trim()
  const filters: Prisma.SizeScaleWhereInput[] = [
    scaleWall(actorOf(context)),
    barWhere(actorOf(context), query.f),
    query.status === 'ALL' ? {} : { status: query.status },
    search ? { OR: [{ code: { contains: search, mode: 'insensitive' } }, { name: { contains: search, mode: 'insensitive' } }] } : {},
    query.companyId ? { OR: [{ companyId: query.companyId }, { companyId: null }] } : {},
  ]
  const cursor = decodeCursor(query.cursor)
  return caller.withClient(async (client) => {
    const rows = await client.sizeScale.findMany({ where: { AND: [...filters, afterCursor(cursor)] }, select: SCALE_COLUMNS, orderBy: [{ code: 'asc' }, { id: 'asc' }], take: query.limit + 1 })
    const count = await client.sizeScale.count({ where: { AND: filters } })
    const page = rows.slice(0, query.limit)
    const ids = page.map((row) => row.id)
    const sizes = await client.size.findMany({ where: { scaleId: { in: ids } }, select: { scaleId: true, code: true, seq: true, status: true } })
    const styles = await client.style.groupBy({ by: ['sizeScaleId'], where: { sizeScaleId: { in: ids } }, _count: { _all: true } })
    const styleCount = new Map(styles.map((entry) => [entry.sizeScaleId, entry._count._all]))
    const last = page.at(-1)
    return {
      scales: page.map((row) => scaleRowView(row, sizes.filter((size) => size.scaleId === row.id), styleCount.get(row.id) ?? 0)),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null,
      count,
    }
  })
}

/** One scale with every size (archived ones too), which sizes are in use, and its measure units. */
export async function getScale(caller: CommandCaller, scaleId: string): Promise<ScaleView> {
  await readScale(caller, scaleId)
  return caller.withClient((client) => viewWith(client, scaleId))
}

// ---- writes -------------------------------------------------------------------------------------------------------------

const codeConflict = (code: string) => new ConflictError(`The size scale code ${code} is taken.`, `Il codice ${code} è già di un’altra scala taglie.`)
const audited = (size: SizeFields) => ({ code: size.code, label: size.label, bodyMeasures: size.bodyMeasures })

function openScale(status: MasterStatus): void {
  if (status !== 'ACTIVE') throw new InvalidStateError('This size scale is archived: reactivate it before changing it.', 'Questa scala taglie è archiviata: prima riattivala, poi cambiala.')
}

function changed(tools: CommandTools, scale: { id: string; code: string; companyId: string | null }): void {
  tools.emit({ type: 'size_scale.changed', subject: scale.id, companyId: scale.companyId, payload: { sizeScaleId: scale.id, code: scale.code } })
}

async function insertSizeRows(tools: CommandTools, scale: { id: string; companyId: string | null }, sizes: readonly SizeFields[], seqOf: ReadonlyMap<string, number>, fits: readonly (string | null)[] = []): Promise<void> {
  const { tx, now, context } = tools
  const createdById = context.audience === 'office' ? context.actorId : null
  const rows = sizes.map((size) => ({ id: newId(), size }))
  await tx.size.createMany({
    data: rows.map(({ id, size }, index) => ({
      id,
      scaleId: scale.id,
      code: size.code,
      label: size.label,
      fitCode: fits[index] ?? null,
      ...(size.bodyMeasures === null ? {} : { bodyMeasures: size.bodyMeasures as unknown as Prisma.InputJsonValue }),
      seq: seqOf.get(size.code)!,
      createdAt: now,
      updatedAt: now,
      createdById,
    })),
  })
  for (const [index, { id, size }] of rows.entries()) tools.audit({ recordType: 'Size', recordId: id, companyId: scale.companyId, after: { ...audited(size), seq: seqOf.get(size.code), status: 'ACTIVE', ...(fits[index] ? { fitCode: fits[index] } : {}) } })
}

/** The scale and its sizes written, audited and announced, inside the caller's command (its checks made before). Answers its id. */
export async function writeScaleInCommand(tools: CommandTools, scale: { readonly companyId: string | null; readonly fields: ReturnType<typeof normaliseScale>; readonly dimensions: CreateScaleBody['dimensions']; readonly sizes: readonly SizeFields[]; readonly fits: readonly (string | null)[]; /** The body measures are the usual ones: somebody checks them. */ readonly usualMeasures?: boolean }): Promise<string> {
  const { tx, now } = tools
  const { companyId, fields, dimensions, sizes, fits, usualMeasures = false } = scale
  const id = newId()
  await tx.sizeScale.create({
    data: { id, companyId, ...fields, dimensions, usualMeasures, createdAt: now, updatedAt: now, createdById: tools.context.audience === 'office' ? tools.context.actorId : null },
    select: { id: true },
  })
  await insertSizeRows(tools, { id, companyId }, sizes, sequenceOf(sizes.map((size) => size.code)), fits)
  tools.audit({ recordType: 'SizeScale', recordId: id, companyId, after: { ...fields, dimensions, ...(usualMeasures ? { usualMeasures } : {}), status: 'ACTIVE', sizes: sizes.map(audited) } })
  tools.emit({ type: 'size_scale.created', subject: id, companyId, payload: { sizeScaleId: id, code: fields.code } })
  return id
}

/** product.styles.createScale: a scale with its sizes, from small to large. */
export async function createScale(caller: CommandCaller, body: CreateScaleBody, idempotencyKey?: string): Promise<ScaleView> {
  const context = contextOf(caller)
  const companyId = body.companyId ?? null
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, companyId, SCALE_NOUN)
  const fields = normaliseScale(body)
  const sizes = body.sizes.map(normaliseSize)
  const fits = body.sizes.map((size) => normaliseFit(size.fitCode))
  const issues = [
    ...prefixed(scaleProblems(fields)),
    ...prefixed(sizeListProblems(sizes)),
    ...prefixed(fitProblems(body.dimensions, sizes.map((size, index) => ({ code: size.code, fitCode: fits[index] ?? null })), 'sizes', `Size scale ${fields.code}`)),
  ]
  if (issues.length > 0) throw invalid(issues, SCALE_NOUN)

  const { result } = await command(caller, { name: 'product.styles.createScale', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    if (companyId !== null && !(await tx.company.findUnique({ where: { id: companyId }, select: { id: true } }))) {
      throw invalid([{ path: 'body/companyId', ...inWords('No such company.', 'Questa società non c’è.') }], SCALE_NOUN)
    }
    if (await tx.sizeScale.findFirst({ where: { code: fields.code }, select: { id: true } })) throw codeConflict(fields.code)
    return viewWith(tx, await writeScaleInCommand(tools, { companyId, fields, dimensions: body.dimensions, sizes, fits }))
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw codeConflict(fields.code)
    throw error
  })
  return result
}

/** The usual body measures into every size that has none; how many (0: they are not for this list). A measure somebody wrote is never touched. */
async function fillUsualMeasures(tools: CommandTools, scale: ScaleRowData): Promise<number> {
  const { tx, now } = tools
  const sizes = await readSizes(tx, scale.id)
  const units = measureUnitsOf(sizes.map((size) => ({ bodyMeasures: (size.bodyMeasures as BodyMeasures | null) ?? null })))
  const bare = sizes.filter((size) => size.status === 'ACTIVE' && size.bodyMeasures === null)
  const usual = bare.map((size) => normaliseSize({ code: size.code, label: size.label, bodyMeasures: usualMeasuresOf(size.code) }))
  // Half a list is never filled: one size without a usual body, or a list in other units, is the maker's own list.
  if (usual.some((size) => size.bodyMeasures === null) || measureUnitProblems(usual, units).length > 0) return 0
  let filled = 0
  for (const [index, size] of bare.entries()) {
    const fields = usual[index]!
    await tx.size.update({ where: { id: size.id }, data: { bodyMeasures: fields.bodyMeasures as unknown as Prisma.InputJsonValue, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
    tools.audit({ recordType: 'Size', recordId: size.id, companyId: scale.companyId, before: { bodyMeasures: null }, after: { bodyMeasures: fields.bodyMeasures } })
    filled++
  }
  return filled
}

/** Somebody wrote a size's own body measures: the list is looked at once none of its sizes says the usual ones any more. */
async function lookedAtOwn(tools: CommandTools, scaleId: string): Promise<void> {
  const { tx } = tools
  const scale = await tx.sizeScale.findUniqueOrThrow({ where: { id: scaleId }, select: { usualMeasures: true, companyId: true } })
  if (!scale.usualMeasures) return
  const sizes = (await readSizes(tx, scaleId)).filter((size) => size.status === 'ACTIVE')
  if (sizes.some((size) => waitsForALook(scale, { code: size.code, bodyMeasures: (size.bodyMeasures as BodyMeasures | null) ?? null }))) return
  await tx.sizeScale.update({ where: { id: scaleId }, data: { usualMeasures: false }, select: { id: true } })
  tools.audit({ recordType: 'SizeScale', recordId: scaleId, companyId: scale.companyId, before: { usualMeasures: true }, after: { usualMeasures: false } })
}

/** product.styles.updateScale: its name; its code only while no style uses it; what is said of its usual body measures (versioned). */
export async function updateScale(caller: CommandCaller, scaleId: string, body: UpdateScaleBody, idempotencyKey?: string): Promise<ScaleView> {
  const context = contextOf(caller)
  const seen = await readScale(caller, scaleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId, SCALE_NOUN)
  openScale(seen.status)
  const next = normaliseScale({ code: body.code ?? seen.code, name: body.name ?? seen.name })
  const issues = prefixed(scaleProblems(next))
  if (issues.length > 0) throw invalid(issues, SCALE_NOUN)

  const { result } = await command(
    caller,
    { name: 'product.styles.updateScale', idempotencyKey, input: { scaleId, ...body }, record: { type: 'SizeScale', id: scaleId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const row = await tx.sizeScale.findUniqueOrThrow({ where: { id: scaleId }, select: SCALE_COLUMNS })
      openScale(row.status)
      if (next.code !== row.code) {
        const styles = await styleCountOf(tx, scaleId)
        if (styles > 0) throw new ConflictError(`${styles} style(s) use this scale: its code stays ${row.code}.`, `${styles} modelli usano questa scala: il suo codice resta ${row.code}.`)
        if (await tx.sizeScale.findFirst({ where: { code: next.code, id: { not: scaleId } }, select: { id: true } })) throw codeConflict(next.code)
      }
      const filled = body.usualMeasures === 'FILL_IN' ? await fillUsualMeasures(tools, row) : 0
      if (body.usualMeasures === 'FILL_IN' && filled === 0) throw new ConflictError('The usual body measures are not for the sizes of this list: write their own.', 'Le misure usuali del corpo non sono per le taglie di questa lista: scrivi le sue.')
      const usualMeasures = body.usualMeasures === undefined ? row.usualMeasures : body.usualMeasures !== 'ARE_RIGHT'
      await tx.sizeScale.update({ where: { id: scaleId }, data: { ...next, usualMeasures }, select: { id: true } })
      tools.audit({ recordType: 'SizeScale', recordId: scaleId, companyId: row.companyId, before: { code: row.code, name: row.name, usualMeasures: row.usualMeasures }, after: { ...next, usualMeasures } })
      changed(tools, { id: scaleId, code: next.code, companyId: row.companyId })
      return viewWith(tx, scaleId)
    },
  ).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw codeConflict(next.code)
    throw error
  })
  return result
}

/** product.styles.addSizes: sizes added before a size or at the end (also to a scale in use); a code it had is restored instead. */
export async function addSizes(caller: CommandCaller, scaleId: string, body: AddSizesBody, idempotencyKey?: string): Promise<ScaleView> {
  const context = contextOf(caller)
  const seen = await readScale(caller, scaleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId, SCALE_NOUN)
  openScale(seen.status)
  const sizes = body.sizes.map(normaliseSize)
  const fits = body.sizes.map((size) => normaliseFit(size.fitCode))
  const issues = [...prefixed(sizeListProblems(sizes)), ...prefixed(fitProblems(seen.dimensions, sizes.map((size, index) => ({ code: size.code, fitCode: fits[index] ?? null })), 'sizes', `Size scale ${seen.code}`))]
  if (issues.length > 0) throw invalid(issues, SCALE_NOUN)

  const { result } = await command(
    caller,
    { name: 'product.styles.addSizes', idempotencyKey, input: { scaleId, ...body }, record: { type: 'SizeScale', id: scaleId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const row = await tx.sizeScale.findUniqueOrThrow({ where: { id: scaleId }, select: SCALE_COLUMNS })
      openScale(row.status)
      const current = await readSizes(tx, scaleId)
      const archived = sizes.filter((size) => current.some((entry) => entry.code === size.code && entry.status === 'ARCHIVED'))
      if (archived.length > 0) throw new ConflictError(`The scale had size ${archived.map((size) => sizeShown(size.code)).join(', ')}; restore it instead.`, `La scala aveva già la taglia ${archived.map((size) => sizeShown(size.code)).join(', ')}: ripristina quella.`)
      const problems = prefixed(sizeListProblems(sizes, { taken: current.map((entry) => entry.code), units: measureUnitsOf(current.map((entry) => ({ bodyMeasures: (entry.bodyMeasures as BodyMeasures | null) ?? null }))) }))
      const order = insertSizes(current, sizes.map((size) => size.code), body.before)
      if (!order.ok) problems.push(...prefixed(order.issues))
      if (problems.length > 0 || !order.ok) throw invalid(problems, SCALE_NOUN)
      const seqOf = sequenceOf(order.order)
      for (const entry of current) {
        const seq = seqOf.get(entry.code)!
        if (seq !== entry.seq) await tx.size.update({ where: { id: entry.id }, data: { seq }, select: { id: true } })
      }
      await insertSizeRows(tools, row, sizes, seqOf, fits)
      tools.audit({ recordType: 'SizeScale', recordId: scaleId, companyId: row.companyId, before: { order: scaleOrder(current) }, after: { order: order.order, added: sizes.map(audited) } })
      changed(tools, row)
      return viewWith(tx, scaleId)
    },
  ).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('A size of this code was added at the same time: load the scale again.', 'Una taglia con questo codice è stata aggiunta nello stesso momento: rileggi la scala.')
    throw error
  })
  return result
}

/** product.styles.reorderSizes: the order of every size, while no style uses the scale (their ranges keep its order). */
export async function reorderSizes(caller: CommandCaller, scaleId: string, body: ReorderSizesBody, idempotencyKey?: string): Promise<ScaleView> {
  const context = contextOf(caller)
  const seen = await readScale(caller, scaleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId, SCALE_NOUN)
  openScale(seen.status)

  const { result } = await command(
    caller,
    { name: 'product.styles.reorderSizes', idempotencyKey, input: { scaleId, ...body }, record: { type: 'SizeScale', id: scaleId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const row = await tx.sizeScale.findUniqueOrThrow({ where: { id: scaleId }, select: SCALE_COLUMNS })
      openScale(row.status)
      const styles = await styleCountOf(tx, scaleId)
      if (styles > 0) throw new ConflictError(`${styles} style(s) use this scale: its order stays (their ranges keep it). Add sizes before a size instead.`, `${styles} modelli usano questa scala: il suo ordine resta. Aggiungi invece le taglie prima di un’altra.`)
      const current = await readSizes(tx, scaleId)
      const problems = reorderProblems(scaleOrder(current), body.codes)
      if (problems.length > 0) throw invalid(prefixed(problems), SCALE_NOUN)
      const seqOf = sequenceOf(body.codes)
      for (const entry of current) {
        const seq = seqOf.get(entry.code)!
        if (seq !== entry.seq) await tx.size.update({ where: { id: entry.id }, data: { seq }, select: { id: true } })
      }
      tools.audit({ recordType: 'SizeScale', recordId: scaleId, companyId: row.companyId, before: { order: scaleOrder(current) }, after: { order: [...body.codes] } })
      changed(tools, row)
      return viewWith(tx, scaleId)
    },
  )
  return result
}

/**
 * product.styles.updateSize: a size's label and body measures; its code only while nothing names it; `status`
 * ARCHIVED takes it out of new ranges (styles keep it), ACTIVE restores it. Versioned per size, after the scale's lock.
 */
export async function updateSize(caller: CommandCaller, scaleId: string, sizeId: string, body: UpdateSizeBody, idempotencyKey?: string): Promise<ScaleView> {
  const context = contextOf(caller)
  const seen = await readScale(caller, scaleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId, SCALE_NOUN)
  openScale(seen.status)
  if (!isUuid(sizeId)) throw new NotFoundError('Size not found.', 'La taglia non si trova.')
  const found = await caller.withClient((client) => client.size.findUnique({ where: { id: sizeId }, select: { scaleId: true } }))
  if (!found || found.scaleId !== scaleId) throw new NotFoundError('Size not found.', 'La taglia non si trova.')

  const { result } = await command(caller, { name: 'product.styles.updateSize', idempotencyKey, input: { scaleId, sizeId, ...body } }, async (tools) => {
    const { tx } = tools
    const scale = await lockScale(tx, scaleId, 'update')
    if (!scale) throw new NotFoundError('Size scale not found.', 'La scala taglie non si trova.')
    openScale(scale.status)
    await bumpVersion(tx, 'size', sizeId, body.version)
    const sizes = await readSizes(tx, scaleId)
    const current = sizes.find((entry) => entry.id === sizeId)!
    const others = sizes.filter((entry) => entry.id !== sizeId)
    const before: SizeFields = { code: current.code, label: current.label, bodyMeasures: (current.bodyMeasures as BodyMeasures | null) ?? null }
    const next = normaliseSize({
      code: body.code ?? current.code,
      label: body.label === undefined ? current.label : body.label,
      bodyMeasures: body.bodyMeasures === undefined ? before.bodyMeasures : body.bodyMeasures,
    })
    const problems: Issue[] = [
      ...prefixed(sizeProblems(next)),
      ...prefixed(measureUnitProblems([next], measureUnitsOf(others.map((entry) => ({ bodyMeasures: (entry.bodyMeasures as BodyMeasures | null) ?? null }))), '')).map((issue) => ({
        ...issue,
        path: issue.path.replace(/^body\/0\//, 'body/'),
      })),
    ]
    if (problems.length > 0) throw invalid(problems, 'size')
    if (next.code !== current.code) {
      const refusal = sizeCodeChangeRefusal(current.code, await sizeCodesInUse(tx, scaleId))
      if (refusal) throw new ConflictError(refusal)
      if (others.some((entry) => entry.code === next.code)) throw new ConflictError(`The scale has size ${next.code} already.`, `La scala ha già la taglia ${next.code}.`)
    }
    // B-W2b-224 (PRD-049): the fit, as the code, only while nothing names the size; one on a two-dimension scale, none on one.
    const fit = body.fitCode === undefined ? current.fitCode : normaliseFit(body.fitCode)
    if (fit !== current.fitCode) {
      const fitIssues = fitProblems(seen.dimensions, [{ code: next.code, fitCode: fit }], 'body', `Size scale ${scale.code}`).map((issue) => ({ ...issue, path: 'body/fitCode' }))
      if (fitIssues.length > 0) throw invalid(fitIssues, 'size')
      if ((await sizeCodesInUse(tx, scaleId)).has(current.code)) throw new ConflictError(`Size ${current.code} is in use (a style's range, a SKU, a BOM, a certificate or an order names it): its fit never changes.`, `La taglia ${current.code} è in uso (in un modello, uno SKU, una distinta, un certificato o un ordine): la sua vestibilità non cambia mai.`)
    }
    const move = body.status !== undefined && body.status !== current.status ? body.status : undefined
    if (move) assertTransition(sizeMachine, current.status, move)
    await tx.size.update({
      where: { id: sizeId },
      data: { code: next.code, label: next.label, ...(next.bodyMeasures === null ? {} : { bodyMeasures: next.bodyMeasures as unknown as Prisma.InputJsonValue }), ...(move ? { status: move } : {}), ...(fit !== current.fitCode ? { fitCode: fit } : {}) },
      select: { id: true },
    })
    if (next.bodyMeasures === null && before.bodyMeasures !== null) await clearBodyMeasures(tx, sizeId)
    if (body.bodyMeasures !== undefined) await lookedAtOwn(tools, scaleId)
    const after = { ...audited(next), status: move ?? current.status, ...(fit !== current.fitCode ? { fitCode: fit } : {}) }
    tools.audit({ recordType: 'Size', recordId: sizeId, companyId: scale.companyId, before: { ...audited(before), status: current.status, ...(fit !== current.fitCode ? { fitCode: current.fitCode } : {}) }, after })
    tools.audit({ recordType: 'SizeScale', recordId: scaleId, companyId: scale.companyId, after: { size: { id: sizeId, ...after } } })
    changed(tools, { id: scaleId, code: scale.code, companyId: scale.companyId })
    return viewWith(tx, scaleId)
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('The scale has a size with this code already.', 'La scala ha già una taglia con questo codice.')
    throw error
  })
  return result
}

/** product.styles.archiveScale / reactivateScale: out of new use (no new style picks it; styles keep it) and back. */
export async function moveScale(caller: CommandCaller, scaleId: string, to: MasterStatus, body: { version: number; reason?: string | undefined }, idempotencyKey?: string): Promise<ScaleView> {
  const context = contextOf(caller)
  const seen = await readScale(caller, scaleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId, SCALE_NOUN)
  const { result } = await command(
    caller,
    {
      name: to === 'ARCHIVED' ? 'product.styles.archiveScale' : 'product.styles.reactivateScale',
      idempotencyKey,
      input: { scaleId, ...body },
      record: { type: 'SizeScale', id: scaleId, expectedVersion: body.version, transition: { machine: sizeScaleMachine, to } },
    },
    async (tools) => {
      const { tx, record } = tools
      tools.audit({ recordType: 'SizeScale', recordId: scaleId, companyId: seen.companyId, before: { status: record!.from }, after: { status: to }, ...(body.reason ? { reason: body.reason } : {}) })
      changed(tools, seen)
      return viewWith(tx, scaleId)
    },
  )
  return result
}
