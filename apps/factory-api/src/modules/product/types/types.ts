import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { said, saidOf, inWords, ConflictError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere, type ScopeColumns } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { COSTING_RATES_MANAGE } from '@nexus/factory-domain/costing/permissions'
import { roughInUse } from '@nexus/factory-domain/costing/keep/standard'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { PRODUCT_SETTINGS_MANAGE } from '@nexus/factory-domain/product/lifecycle/permissions'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import { asksAgain } from '@nexus/factory-domain/product/styles/protection'
import type { ProductType } from '@nexus/factory-domain/product/styles/rules'
import type { CreateTypeBody, ListTypesQuery, SetStyleTypeBody, StyleTypeView, TypeStatusBody, TypeView, UpdateTypeBody } from '@nexus/factory-domain/product/types/contracts'
import {
  effectiveType,
  inheritedPpeProblems,
  missingAttributes,
  parentCircle,
  REQUIRABLE_ATTRIBUTES,
  styleDefaultsOf,
  TYPE_LIMITS,
  typeProblems,
  type StyleDefaults,
  type TypeRow,
} from '@nexus/factory-domain/product/types/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { requireEditRule } from '../lifecycle/edit-rule'
import { madeOrSold } from '../styles/protection'
import { assertMayWrite, contextOf, isUniqueViolation, readStyle, typeNameOf } from '../styles/store'
// B-W2b-283 (FU1:04): who changed the type last ("Changed by" without audit.read).
import { changedByOf, updatedByOf } from '../settings/changed-by'

/**
 * Product types (B-W2b-221; PRD-008; design products.settings psettings.types; factory-db ProductTypeProfile; rules in
 * factory-domain product/types): a kind of garment refined, with what its styles must have and the defaults a new style of it
 * starts with; a child inherits its parent's (walked up here, `chainOf`).
 *
 *   GET   /product/types[?productType&status&companyId]   product.styles.view: every type the caller may see, each with its own
 *                                                          values and what it gives after inheritance
 *   GET   /product/types/:typeId                          product.styles.view
 *   POST  /product/types                                  product.settings.manage over its company (a tenant-wide type: over
 *                                                          every company)
 *   PATCH /product/types/:typeId                          the same, at its version; owr-s4-5 step 2: `roughStandardCost` also
 *                                                          asks costing.rates.manage (the right that writes the costing
 *                                                          settings) and the cost grain (the grain filter refuses the body)
 *   POST  /product/types/:typeId/archive | restore        the same: archived, never deleted (its styles keep it)
 *   GET   /product/styles/:styleId/type                   product.styles.view: the style's type, what it still misses of
 *                                                          the type's required attributes (B-W2b-231's release check), where
 *                                                          it differs from the type's defaults
 *   PUT   /product/styles/:styleId/type                   product.styles.manage: {version, typeId | null}; a change of the
 *                                                          style's spec, so its edit rule applies
 *
 * A new style takes its type's defaults in W1's create (styles/styles.ts reads `typeDefaultsForNewStyle`). Every refusal of
 * the database's ProductTypeProfile_check and Style_w2b4_depth is said here first, in words. Each write is ONE command:
 * audit row, product_type.changed (a style's type: style.updated).
 */

const TYPE_SCOPE: ScopeColumns = { company: { field: 'companyId', nullable: true } }
const MAX_DEPTH = TYPE_LIMITS.depth

const TYPE_SELECT = {
  id: true,
  companyId: true,
  code: true,
  name: true,
  nameI18n: true,
  productType: true,
  parentId: true,
  requiredAttributes: true,
  defaultSizeScaleId: true,
  labelTemplateId: true,
  measurementTemplateId: true,
  defaultPpeCategory: true,
  defaultPpeStandard: true,
  defaultPpeClass: true,
  routeTemplateId: true,
  routeTemplate: { select: { id: true, name: true, status: true } },
  status: true,
  version: true,
  updatedAt: true,
  // B-W2b-283 (FU1:04).
  updatedById: true,
  // owr-s4-5 step 2: the rough standard cost of one piece (minor units, the cost grain).
  roughStandardCost: true,
} as const satisfies Prisma.ProductTypeProfileSelect
type Row = Prisma.ProductTypeProfileGetPayload<{ select: typeof TYPE_SELECT }>

type Reader = FactoryClient | CommandTx

const fits = (rowCompany: string | null, ownerCompany: string | null): boolean => rowCompany === null || rowCompany === ownerCompany
const invalid = (issues: readonly Issue[]): ValidationError => new ValidationError('The product type is not valid.', issues, 'Il tipo di prodotto così non va bene.')

/** The type and its parents, the type first (at most MAX_DEPTH; a circle the database refuses stops the walk). */
export async function chainOf(db: Reader, first: Row): Promise<Row[]> {
  const chain = [first]
  let parentId = first.parentId
  while (parentId !== null && chain.length < MAX_DEPTH && !chain.some((row) => row.id === parentId)) {
    const parent = await db.productTypeProfile.findUnique({ where: { id: parentId }, select: TYPE_SELECT })
    if (!parent) break
    chain.push(parent)
    parentId = parent.parentId
  }
  return chain
}

const asTypeRow = (row: Row): TypeRow => row

/** The ready route the type's products take: its own, else its parent's (and so on up); a closed one gives nothing, and the next one up counts. */
export function routeInUse(chain: readonly Row[]): { readonly id: string; readonly name: string } | null {
  const found = chain.find((row) => row.routeTemplate?.status === 'OPEN')?.routeTemplate
  return found ? { id: found.id, name: found.name } : null
}

/** One type as the caller reads it: own values, what it gives after inheritance, its references, children and styles. */
async function typeViewOf(db: Reader, row: Row): Promise<TypeView> {
  const chain = await chainOf(db, row)
  const effective = effectiveType(chain.map(asTypeRow))
  const parent = row.parentId === null ? null : (chain[1] ?? null)
  const scaleId = effective.defaults.defaultSizeScaleId.value
  const labelId = effective.defaults.labelTemplateId.value
  const templateId = effective.defaults.measurementTemplateId.value
  const sizeScale = scaleId === null ? null : await db.sizeScale.findUnique({ where: { id: scaleId }, select: { id: true, code: true, name: true } })
  const labelTemplate = labelId === null ? null : await db.labelTemplate.findUnique({ where: { id: labelId }, select: { id: true, code: true, name: true, revision: true } })
  const measurementTemplate = templateId === null ? null : await db.measurementTemplate.findUnique({ where: { id: templateId }, select: { id: true, code: true, name: true } })
  const children = await db.productTypeProfile.findMany({ where: { parentId: row.id }, select: { id: true, code: true, name: true }, orderBy: [{ code: 'asc' }] })
  const styles = await db.style.count({ where: { productTypeProfileId: row.id } })
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    nameI18n: (row.nameI18n ?? null) as Record<string, string> | null,
    companyId: row.companyId,
    productType: row.productType,
    parent: parent ? { id: parent.id, code: parent.code, name: parent.name } : null,
    status: row.status,
    version: row.version,
    updatedAt: toUtcIso(row.updatedAt),
    // B-W2b-283 (FU1:04): the person who changed it last (null: nobody recorded since the column came).
    changedBy: await changedByOf(db, row.updatedById),
    own: {
      requiredAttributes: [...row.requiredAttributes],
      defaultSizeScaleId: row.defaultSizeScaleId,
      labelTemplateId: row.labelTemplateId,
      measurementTemplateId: row.measurementTemplateId,
      defaultPpeCategory: row.defaultPpeCategory,
      defaultPpeStandard: row.defaultPpeStandard,
      defaultPpeClass: row.defaultPpeClass,
    },
    effective: { requiredAttributes: effective.requiredAttributes.map((entry) => ({ ...entry })), defaults: effective.defaults as TypeView['effective']['defaults'] },
    refs: { sizeScale: sizeScale ? { ...sizeScale } : null, labelTemplate: labelTemplate ? { ...labelTemplate } : null, measurementTemplate: measurementTemplate ? { ...measurementTemplate } : null },
    route: { own: row.routeTemplate ? { id: row.routeTemplate.id, name: row.routeTemplate.name } : null, inUse: routeInUse(chain) },
    children: children.map((child) => ({ ...child })),
    styles,
    // owr-s4-5 step 2: the own value and the one in use (own, else up the chain); the grain filter drops both without the cost grain.
    roughStandardCost: asMoney('cost', row.roughStandardCost),
    roughStandardCostInUse: asMoney('cost', { value: roughInUse(chain)?.roughStandardCost ?? null, fromTypeId: roughInUse(chain)?.id ?? null }),
  }
}

/** The type as the caller may see it (else 404). */
async function readType(caller: CommandCaller, typeId: string): Promise<Row> {
  const context = contextOf(caller)
  const row = await caller.withClient((client) => client.productTypeProfile.findUnique({ where: { id: typeId }, select: TYPE_SELECT }))
  if (!row || !can(actorOf(context), PRODUCT_STYLES_VIEW, { companyId: row.companyId })) throw new NotFoundError('Product type not found.', 'Il tipo di prodotto non si trova.')
  return row
}

/** GET /product/types */
export async function listTypes(caller: CommandCaller, query: ListTypesQuery): Promise<TypeView[]> {
  const context = contextOf(caller)
  const where: Prisma.ProductTypeProfileWhereInput = {
    AND: [
      scopeWhere(actorOf(context), PRODUCT_STYLES_VIEW, TYPE_SCOPE) as Prisma.ProductTypeProfileWhereInput,
      query.status === 'ALL' ? {} : { status: query.status },
      query.productType ? { productType: query.productType } : {},
      query.companyId ? { OR: [{ companyId: query.companyId }, { companyId: null }] } : {},
    ],
  }
  return caller.withClient(async (client) => {
    const rows = await client.productTypeProfile.findMany({ where, select: TYPE_SELECT, orderBy: [{ productType: 'asc' }, { code: 'asc' }, { id: 'asc' }] })
    const views: TypeView[] = []
    for (const row of rows) views.push(await typeViewOf(client, row))
    return views
  })
}

/** GET /product/types/:typeId */
export async function getType(caller: CommandCaller, typeId: string): Promise<TypeView> {
  const row = await readType(caller, typeId)
  return caller.withClient((client) => typeViewOf(client, row))
}

// ---- checks against other records -----------------------------------------------------------------------------------------

/** The type's fields after the change, as the checks read them. */
interface TypeDraft {
  readonly id: string
  readonly companyId: string | null
  readonly code: string
  readonly name: string
  readonly productType: ProductType
  readonly parentId: string | null
  readonly requiredAttributes: readonly string[]
  readonly defaultSizeScaleId: string | null
  readonly labelTemplateId: string | null
  readonly measurementTemplateId: string | null
  readonly defaultPpeCategory: Row['defaultPpeCategory']
  readonly defaultPpeStandard: string | null
  readonly defaultPpeClass: string | null
  readonly routeTemplateId: string | null
}

/** owr-s4-29: what the inherited PPE rules read — the type's own PPE fields, its parent (what it inherits) and its kind. */
const PPE_INPUTS = ['defaultPpeCategory', 'defaultPpeStandard', 'defaultPpeClass', 'parentId', 'productType'] as const

/** Every rule of the database's ProductTypeProfile_check, in words, for the fields set or changed (`changed`). */
async function draftProblems(tx: CommandTx, draft: TypeDraft, changed: ReadonlySet<string>): Promise<Issue[]> {
  const issues: Issue[] = typeProblems(draft).map((issue) => ({ path: `body/${issue.path}`, ...saidOf(issue) }))
  const owner = draft.companyId
  const whose = owner === null ? 'every company' : "the type's company"
  if (changed.has('code') && (await tx.productTypeProfile.findFirst({ where: { code: draft.code, id: { not: draft.id } }, select: { id: true } }))) {
    issues.push({ path: 'body/code', ...inWords(`The product type code ${draft.code} is taken.`, `Il codice ${draft.code} è già di un altro tipo di prodotto.`) })
  }
  let parentChain: Row[] = []
  if (draft.parentId !== null) {
    const parent = await tx.productTypeProfile.findUnique({ where: { id: draft.parentId }, select: TYPE_SELECT })
    const at = 'body/parentId'
    if (!parent) issues.push({ path: at, ...inWords('No such product type.', 'Questo tipo di prodotto non c’è.') })
    else {
      parentChain = await chainOf(tx, parent)
      if (parent.id === draft.id || parentCircle(draft.id, parentChain)) issues.push({ path: at, ...inWords(`${parent.code} is this type or one of its children: no circle of types.`, `${parent.code} è questo tipo, o uno sotto di lui: un tipo non sta sotto se stesso.`) })
      else if (parent.productType !== draft.productType) issues.push({ path: at, ...inWords(`${parent.code} is a type of ${parent.productType.toLowerCase()}, not ${draft.productType.toLowerCase()}.`, `${parent.code} è un altro tipo di capo.`) })
      else if (!fits(parent.companyId, owner)) issues.push({ path: at, ...inWords(`${parent.code} is not a type of ${whose}.`, `${parent.code} è di un’altra società.`) })
      else if (changed.has('parentId') && parent.status === 'ARCHIVED') issues.push({ path: at, ...inWords(`${parent.code} is archived.`, `${parent.code} è archiviato.`) })
    }
  }
  if (changed.has('defaultSizeScaleId') && draft.defaultSizeScaleId !== null) {
    const scale = await tx.sizeScale.findUnique({ where: { id: draft.defaultSizeScaleId }, select: { code: true, status: true, companyId: true } })
    const at = 'body/defaultSizeScaleId'
    if (!scale) issues.push({ path: at, ...inWords('No such size scale.', 'Questa scala taglie non c’è.') })
    else if (scale.status !== 'ACTIVE') issues.push({ path: at, ...inWords(`Size scale ${scale.code} is archived.`, `La scala taglie ${scale.code} è archiviata.`) })
    else if (!fits(scale.companyId, owner)) issues.push({ path: at, ...inWords(`Size scale ${scale.code} is not of ${whose}.`, `La scala taglie ${scale.code} è di un’altra società.`) })
  }
  if (changed.has('routeTemplateId') && draft.routeTemplateId !== null) {
    const route = await tx.routeTemplate.findUnique({ where: { id: draft.routeTemplateId }, select: { name: true, status: true, companyId: true } })
    const at = 'body/routeTemplateId'
    if (!route) issues.push({ path: at, ...inWords('No such ready route.', 'Questo percorso già pronto non c’è.') })
    else if (route.status !== 'OPEN') issues.push({ path: at, ...inWords(`The ready route "${route.name}" is closed.`, `Il percorso già pronto «${route.name}» è chiuso.`) })
    else if (!fits(route.companyId, owner)) issues.push({ path: at, ...inWords(`The ready route "${route.name}" is not of ${whose}.`, `Il percorso già pronto «${route.name}» è di un’altra società.`) })
  }
  if (changed.has('labelTemplateId') && draft.labelTemplateId !== null) {
    const label = await tx.labelTemplate.findUnique({ where: { id: draft.labelTemplateId }, select: { code: true, status: true, companyId: true } })
    const at = 'body/labelTemplateId'
    if (!label) issues.push({ path: at, ...inWords('No such label template.', 'Questo modello di etichetta non c’è.') })
    else if (label.status === 'RETIRED') issues.push({ path: at, ...inWords(`Label template ${label.code} is retired.`, `Il modello di etichetta ${label.code} non si usa più.`) })
    else if (!fits(label.companyId, owner)) issues.push({ path: at, ...inWords(`Label template ${label.code} is not of ${whose}.`, `Il modello di etichetta ${label.code} è di un’altra società.`) })
  }
  if ((changed.has('measurementTemplateId') || changed.has('productType')) && draft.measurementTemplateId !== null) {
    const template = await tx.measurementTemplate.findUnique({ where: { id: draft.measurementTemplateId }, select: { code: true, status: true, companyId: true, productType: true } })
    const at = 'body/measurementTemplateId'
    if (!template) issues.push({ path: at, ...inWords('No such measurement template.', 'Questo modello di misure non c’è.') })
    else if (changed.has('measurementTemplateId') && template.status !== 'ACTIVE') issues.push({ path: at, ...inWords(`Measurement template ${template.code} is archived.`, `Il modello di misure ${template.code} è archiviato.`) })
    else if (template.productType !== draft.productType) issues.push({ path: at, ...inWords(`Measurement template ${template.code} is for ${template.productType.toLowerCase()}, not ${draft.productType.toLowerCase()}.`, `Il modello di misure ${template.code} è per un altro tipo di capo.`) })
    else if (!fits(template.companyId, owner)) issues.push({ path: at, ...inWords(`Measurement template ${template.code} is not of ${whose}.`, `Il modello di misure ${template.code} è di un’altra società.`) })
  }
  // The PPE defaults a style of the type would take, after inheritance, against W1's rules. owr-s4-29 (F1; the lead's D1 = option 2):
  // asked only when a PPE field, the parent or the kind is set or changed (as every check above): a write of the name or the rough
  // cost alone of a type whose stored pair breaks the rule goes through; a write that touches the pair is still refused (and a
  // style is still checked by its own rules at release).
  if (PPE_INPUTS.some((field) => changed.has(field))) {
    const self: TypeRow = { ...draft }
    issues.push(...inheritedPpeProblems(draft.productType, effectiveType([self, ...parentChain.map(asTypeRow)])).map((issue) => ({ path: `body/${issue.path}`, ...saidOf(issue) })))
  }
  return issues
}

// ---- writes ------------------------------------------------------------------------------------------------------------------

/** POST /product/types */
export async function createType(caller: CommandCaller, body: CreateTypeBody, idempotencyKey?: string): Promise<TypeView> {
  const context = contextOf(caller)
  const companyId = body.companyId ?? null
  assertMayWrite(context, PRODUCT_SETTINGS_MANAGE, companyId)
  const { result } = await command(caller, { name: 'product.types.create', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    if (companyId !== null && !(await tx.company.findUnique({ where: { id: companyId }, select: { id: true } }))) throw invalid([{ path: 'body/companyId', ...inWords('No such company.', 'Questa società non c’è.') }])
    const id = newId()
    const draft: TypeDraft = {
      id,
      companyId,
      code: body.code,
      name: body.name,
      productType: body.productType,
      parentId: body.parentId ?? null,
      requiredAttributes: body.requiredAttributes ?? [],
      defaultSizeScaleId: body.defaultSizeScaleId ?? null,
      labelTemplateId: body.labelTemplateId ?? null,
      measurementTemplateId: body.measurementTemplateId ?? null,
      defaultPpeCategory: body.defaultPpeCategory ?? null,
      defaultPpeStandard: body.defaultPpeStandard ?? null,
      defaultPpeClass: body.defaultPpeClass ?? null,
      routeTemplateId: body.routeTemplateId ?? null,
    }
    const problems = await draftProblems(tx, draft, new Set(Object.keys(draft)))
    if (problems.length > 0) throw invalid(problems)
    const createdById = tools.context.audience === 'office' ? tools.context.actorId : null
    await tx.productTypeProfile.create({
      data: { ...draft, requiredAttributes: [...draft.requiredAttributes], nameI18n: body.nameI18n ?? undefined, createdAt: now, updatedAt: now, createdById, updatedById: updatedByOf(tools) /* B-W2b-283 */ },
      select: { id: true },
    })
    tools.audit({ action: 'product.types.create', recordType: 'ProductTypeProfile', recordId: id, companyId, after: { ...draft, nameI18n: body.nameI18n ?? null } })
    tools.emit({ type: 'product_type.changed', subject: id, companyId, payload: { productTypeId: id, code: draft.code, change: 'CREATED' } })
    return typeViewOf(tx, (await tx.productTypeProfile.findUniqueOrThrow({ where: { id }, select: TYPE_SELECT })))
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError(`The product type code ${body.code} is taken.`, `Il codice ${body.code} è già di un altro tipo di prodotto.`)
    throw error
  })
  return result
}

const FIELDS = [
  'code',
  'name',
  'nameI18n',
  'productType',
  'parentId',
  'requiredAttributes',
  'defaultSizeScaleId',
  'labelTemplateId',
  'measurementTemplateId',
  'defaultPpeCategory',
  'defaultPpeStandard',
  'defaultPpeClass',
  'routeTemplateId',
  // owr-s4-5 step 2.
  'roughStandardCost',
] as const

const same = (left: unknown, right: unknown): boolean => JSON.stringify(left ?? null) === JSON.stringify(right ?? null)

/**
 * The kind itself gets another name: "it does not protect" was said about T-shirts, and now they are called protectors. The answers that leaned on the
 * old name are open again, each in its own history (../styles/protection), also of what is archived: it may come back. With pieces out there the
 * running work goes on as it began.
 */
async function openAgain(tools: CommandTools, typeId: string, from: string, to: string): Promise<void> {
  const { tx, now } = tools
  const said = await tx.style.findMany({ where: { productTypeProfileId: typeId, protectionSaid: true, ppeCategory: 'NOT_PPE' }, select: { id: true, code: true, companyId: true, name: true, nameI18n: true, description: true, productType: true, ppeCategory: true, protectionSaid: true }, orderBy: { id: 'asc' } })
  const open = said.filter((style) => asksAgain(style, style, from, to))
  const out = await madeOrSold(tx, open.map((style) => style.id))
  const write = async (styles: typeof open, columns: { readonly ppeCategory?: 'CATEGORY_II' }) => {
    if (styles.length === 0) return
    await tx.style.updateMany({ where: { id: { in: styles.map((style) => style.id) } }, data: { protectionSaid: false, ...columns, version: { increment: 1 }, updatedAt: now } })
    for (const style of styles) {
      tools.audit({ recordType: 'Style', recordId: style.id, companyId: style.companyId, before: { protectionSaid: true, ppeCategory: style.ppeCategory }, after: { protectionSaid: false, ppeCategory: columns.ppeCategory ?? style.ppeCategory } })
      tools.emit({ type: 'style.updated', subject: style.id, companyId: style.companyId, payload: { styleId: style.id, code: style.code, fields: ['ppeCategory', 'protectionSaid'] } })
    }
  }
  await write(open.filter((style) => !out.has(style.id)), { ppeCategory: 'CATEGORY_II' })
  await write(open.filter((style) => out.has(style.id)), {})
}

/** PATCH /product/types/:typeId */
export async function updateType(caller: CommandCaller, typeId: string, body: UpdateTypeBody, idempotencyKey?: string): Promise<TypeView> {
  const context = contextOf(caller)
  const seen = await readType(caller, typeId)
  assertMayWrite(context, PRODUCT_SETTINGS_MANAGE, seen.companyId)
  // owr-s4-5 step 2: the rough standard is a costing setting: the right that writes those too (the grain filter asked the cost grain).
  if (body.roughStandardCost !== undefined) assertMayWrite(context, COSTING_RATES_MANAGE, seen.companyId)
  // The same values again change nothing (like W1's PATCH with no change): no command, no version bump.
  if (FIELDS.every((field) => body[field] === undefined || same(body[field], seen[field]))) return getType(caller, typeId)
  const { result } = await command(
    caller,
    { name: 'product.types.update', idempotencyKey, input: { typeId, ...body }, record: { type: 'ProductTypeProfile', id: typeId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const row = await tx.productTypeProfile.findUniqueOrThrow({ where: { id: typeId }, select: TYPE_SELECT })
      if (row.status === 'ARCHIVED') throw new InvalidStateError(`Product type ${row.code} is archived: restore it before changing it.`, `Il tipo di prodotto ${row.code} è archiviato: prima ripristinalo, poi cambialo.`)
      const changed = FIELDS.filter((field) => body[field] !== undefined && !same(body[field], row[field]))
      if (changed.length === 0) {
        tools.audit({ action: 'product.types.update', recordType: 'ProductTypeProfile', recordId: typeId, companyId: row.companyId, before: {}, after: {} })
        return typeViewOf(tx, row)
      }
      const next = Object.fromEntries(FIELDS.map((field) => [field, changed.includes(field) ? (body[field] ?? null) : row[field]])) as unknown as Omit<TypeDraft, 'id' | 'companyId'> & { nameI18n: unknown }
      if (changed.includes('productType')) {
        const styles = await tx.style.count({ where: { productTypeProfileId: typeId } })
        const children = await tx.productTypeProfile.count({ where: { parentId: typeId } })
        if (styles > 0 || children > 0) {
          throw new ConflictError(`Product type ${row.code} has ${styles} style(s) and ${children} child type(s) of ${row.productType.toLowerCase()}: its kind of garment stays (another kind is a new type).`, `Il tipo di prodotto ${row.code} ha già ${styles} modelli e ${children} tipi sotto di lui: il suo tipo di capo resta (per un altro fai un tipo nuovo).`)
        }
      }
      const problems = await draftProblems(tx, { ...next, id: typeId, companyId: row.companyId, requiredAttributes: next.requiredAttributes ?? [] }, new Set(changed))
      if (problems.length > 0) throw invalid(problems)
      const data = Object.fromEntries(changed.map((field) => [field, field === 'nameI18n' ? (next.nameI18n ?? undefined) : next[field as keyof typeof next]]))
      if (changed.includes('nameI18n') && next.nameI18n === null) await tx.$executeRaw`UPDATE "ProductTypeProfile" SET "nameI18n" = NULL WHERE "id" = ${typeId}::uuid`
      await tx.productTypeProfile.update({ where: { id: typeId }, data: { ...(data as Prisma.ProductTypeProfileUncheckedUpdateInput), updatedById: updatedByOf(tools) /* B-W2b-283 */ }, select: { id: true } })
      if (changed.includes('name')) await openAgain(tools, typeId, row.name, next.name as string)
      tools.audit({
        action: 'product.types.update',
        recordType: 'ProductTypeProfile',
        recordId: typeId,
        companyId: row.companyId,
        // owr-s4-5 step 2: the rough standard marked with the cost grain (a reader without it sees the change, not the figure).
        before: Object.fromEntries(changed.map((field) => [field, field === 'roughStandardCost' ? markMoney('cost', row[field] ?? null) : (row[field] ?? null)])),
        after: Object.fromEntries(changed.map((field) => [field, field === 'roughStandardCost' ? markMoney('cost', next[field as keyof typeof next] ?? null) : (next[field as keyof typeof next] ?? null)])),
      })
      tools.emit({ type: 'product_type.changed', subject: typeId, companyId: row.companyId, payload: { productTypeId: typeId, code: (next.code as string) ?? row.code, change: 'UPDATED' } })
      return typeViewOf(tx, await tx.productTypeProfile.findUniqueOrThrow({ where: { id: typeId }, select: TYPE_SELECT }))
    },
  ).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('The product type code is taken.', 'Questo codice è già di un altro tipo di prodotto.')
    throw error
  })
  return result
}

/** POST /product/types/:typeId/archive | restore: out of new use (its styles and children keep it), and back. */
export async function moveType(caller: CommandCaller, typeId: string, direction: 'archive' | 'restore', body: TypeStatusBody, idempotencyKey?: string): Promise<TypeView> {
  const context = contextOf(caller)
  const seen = await readType(caller, typeId)
  assertMayWrite(context, PRODUCT_SETTINGS_MANAGE, seen.companyId)
  const to = direction === 'archive' ? 'ARCHIVED' : 'ACTIVE'
  const { result } = await command(
    caller,
    { name: `product.types.${direction}`, idempotencyKey, input: { typeId, ...body }, record: { type: 'ProductTypeProfile', id: typeId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const row = await tx.productTypeProfile.findUniqueOrThrow({ where: { id: typeId }, select: TYPE_SELECT })
      if (row.status === to) throw new InvalidStateError(`Product type ${row.code} is already ${to.toLowerCase()}.`, `Il tipo di prodotto ${row.code} è già ${to === 'ARCHIVED' ? 'archiviato' : 'attivo'}.`)
      if (to === 'ACTIVE' && row.parentId !== null) {
        const parent = await tx.productTypeProfile.findUnique({ where: { id: row.parentId }, select: { code: true, status: true } })
        if (parent?.status === 'ARCHIVED') throw new InvalidStateError(`Its parent type ${parent.code} is archived: restore it first.`, `Il tipo sopra di lui, ${parent.code}, è archiviato: prima ripristina quello.`)
      }
      await tx.productTypeProfile.update({ where: { id: typeId }, data: { status: to, updatedById: updatedByOf(tools) /* B-W2b-283 */ }, select: { id: true } })
      tools.audit({ action: `product.types.${direction}`, recordType: 'ProductTypeProfile', recordId: typeId, companyId: row.companyId, before: { status: row.status }, after: { status: to }, ...(body.reason ? { reason: body.reason } : {}) })
      tools.emit({ type: 'product_type.changed', subject: typeId, companyId: row.companyId, payload: { productTypeId: typeId, code: row.code, change: direction === 'archive' ? 'ARCHIVED' : 'RESTORED' } })
      return typeViewOf(tx, await tx.productTypeProfile.findUniqueOrThrow({ where: { id: typeId }, select: TYPE_SELECT }))
    },
  )
  return result
}

/** The way a product of this type goes while nobody wrote its route, with the minutes of its ready route; null: the factory's normal route. */
export async function usualWay(db: Reader, typeId: string): Promise<{ readonly departmentId: string; readonly minutes: string | null }[] | null> {
  const row = await db.productTypeProfile.findUnique({ where: { id: typeId }, select: TYPE_SELECT })
  const route = row ? routeInUse(await chainOf(db, row)) : null
  if (!route) return null
  return (await db.routeTemplateStep.findMany({ where: { templateId: route.id }, select: { departmentId: true, minutes: true }, orderBy: { seq: 'asc' } })).map((step) => ({ departmentId: step.departmentId, minutes: step.minutes?.toString() ?? null }))
}

// ---- a style's type --------------------------------------------------------------------------------------------------------

/**
 * The defaults a NEW style of the type takes (W1's create, styles/styles.ts), or the refusal in words (400, `body/<field>`):
 * the type exists for the caller, is active, of the style's kind of garment and of the style's company or tenant-wide (a
 * tenant-wide style takes a tenant-wide type). The same checks as the database's Style_w2b4_depth.
 */
export async function typeDefaultsForNewStyle(db: Reader, typeId: string, style: { readonly productType: ProductType; readonly companyId: string | null }): Promise<StyleDefaults> {
  const at = 'body/productTypeProfileId'
  const row = await db.productTypeProfile.findUnique({ where: { id: typeId }, select: TYPE_SELECT })
  const problem = typeForStyleProblem(row, style)
  if (problem) throw invalid([{ path: at, message: problem }])
  return styleDefaultsOf(effectiveType((await chainOf(db, row!)).map(asTypeRow)))
}

function typeForStyleProblem(row: Row | null, style: { readonly productType: ProductType; readonly companyId: string | null }): string | null {
  if (!row) return said('No such product type.', 'Questo tipo di prodotto non c’è.')
  if (row.status === 'ARCHIVED') return said(`Product type ${row.code} is archived.`, `Il tipo di prodotto ${row.code} è archiviato.`)
  if (row.productType !== style.productType) return said(`Product type ${row.code} is a type of ${row.productType.toLowerCase()}, not ${style.productType.toLowerCase()}.`, `Il tipo di prodotto ${row.code} è per un altro tipo di capo.`)
  if (!fits(row.companyId, style.companyId)) return said(`Product type ${row.code} belongs to another company than the style's.`, `Il tipo di prodotto ${row.code} è di un’altra società rispetto al modello.`)
  return null
}

const STYLE_VALUES = Object.fromEntries(REQUIRABLE_ATTRIBUTES.map((field) => [field, true])) as { [Field in (typeof REQUIRABLE_ATTRIBUTES)[number]]: true }

async function styleTypeViewOf(db: Reader, styleId: string): Promise<StyleTypeView> {
  const style = await db.style.findUniqueOrThrow({
    where: { id: styleId },
    select: { id: true, code: true, version: true, productTypeProfileId: true, sizeScaleId: true, ppeCategory: true, mtmAllowed: true, ...STYLE_VALUES },
  })
  if (style.productTypeProfileId === null) return { style: { id: style.id, code: style.code, version: style.version }, type: null, missing: [], differs: [] }
  const row = await db.productTypeProfile.findUniqueOrThrow({ where: { id: style.productTypeProfileId }, select: TYPE_SELECT })
  const type = await typeViewOf(db, row)
  const values = { ...style, netMassKg: style.netMassKg === null ? null : style.netMassKg.toString() }
  const defaults = styleDefaultsOf(effectiveType((await chainOf(db, row)).map(asTypeRow)))
  // A measurement template is a default only for a style that may be made to measure (W1's rule, `fillFromType`).
  const pairs: [string, string | null, string | null][] = [
    ['sizeScaleId', style.sizeScaleId, defaults.sizeScaleId],
    ...(style.mtmAllowed ? [['measurementTemplateId', style.measurementTemplateId, defaults.measurementTemplateId] as [string, string | null, string | null]] : []),
    ['ppeCategory', style.ppeCategory, defaults.ppeCategory],
    ['ppeStandard', style.ppeStandard, defaults.ppeStandard],
    ['ppeClass', style.ppeClass, defaults.ppeClass],
  ]
  return {
    style: { id: style.id, code: style.code, version: style.version },
    type,
    missing: missingAttributes(values, type.effective.requiredAttributes),
    differs: pairs.filter(([, mine, given]) => given !== null && mine !== given).map(([field, mine, given]) => ({ field, style: mine, type: given })),
  }
}

/** GET /product/styles/:styleId/type */
export async function readStyleType(caller: CommandCaller, styleId: string): Promise<StyleTypeView> {
  await readStyle(caller, styleId)
  return caller.withClient((client) => styleTypeViewOf(client, styleId))
}

/** PUT /product/styles/:styleId/type: the style's type (null: none). Its edit rule applies (a change of its spec). */
export async function setStyleType(caller: CommandCaller, styleId: string, body: SetStyleTypeBody, idempotencyKey?: string): Promise<StyleTypeView> {
  const context = contextOf(caller)
  const seen = await readStyle(caller, styleId)
  assertMayWrite(context, PRODUCT_STYLES_MANAGE, seen.companyId)
  const { result } = await command(
    caller,
    { name: 'product.styles.setType', idempotencyKey, input: { styleId, ...body }, record: { type: 'Style', id: styleId, expectedVersion: body.version } },
    async (tools) => {
      const { tx } = tools
      const style = await tx.style.findUniqueOrThrow({ where: { id: styleId }, select: { code: true, name: true, nameI18n: true, description: true, status: true, companyId: true, productType: true, productTypeProfileId: true, ppeCategory: true, protectionSaid: true } })
      if (style.status === 'ARCHIVED') throw new InvalidStateError('This style is archived: reactivate it before changing it.', 'Questo modello è archiviato: prima riattivalo, poi cambialo.')
      let opened: { ppeCategory?: 'CATEGORY_II'; protectionSaid?: false } = {}
      if (style.productTypeProfileId !== body.typeId) {
        await requireEditRule(tx, styleId, 'SPEC')
        const type = body.typeId === null ? null : await tx.productTypeProfile.findUnique({ where: { id: body.typeId }, select: TYPE_SELECT })
        if (body.typeId !== null) {
          const problem = typeForStyleProblem(type, style)
          if (problem) throw invalid([{ path: 'body/typeId', message: problem }])
        }
        // "It does not protect" was said about a T-shirt, and now it is one of the boots: the question is open again (../styles/protection). With
        // pieces out there the running work goes on as it began.
        if (asksAgain(style, style, await typeNameOf(tx, styleId), type?.name ?? null)) opened = { protectionSaid: false, ...((await madeOrSold(tx, [styleId])).has(styleId) ? {} : { ppeCategory: 'CATEGORY_II' as const }) }
        await tx.style.update({ where: { id: styleId }, data: { productTypeProfileId: body.typeId, ...opened }, select: { id: true } })
        tools.emit({ type: 'style.updated', subject: styleId, companyId: style.companyId, payload: { styleId, code: style.code, fields: ['productTypeProfileId', ...Object.keys(opened)] } })
      }
      tools.audit({ action: 'product.styles.setType', recordType: 'Style', recordId: styleId, companyId: style.companyId, before: { productTypeProfileId: style.productTypeProfileId, ...(opened.protectionSaid === false ? { protectionSaid: true, ppeCategory: style.ppeCategory } : {}) }, after: { productTypeProfileId: body.typeId, ...opened } })
      return styleTypeViewOf(tx, styleId)
    },
  )
  return result
}
