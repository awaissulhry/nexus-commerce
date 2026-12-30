import type { Prisma } from '@nexus/factory-db'
import { said, saidAlways, inWords, ConflictError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { cleanMarkRow, defaultScopeProblems, fieldsOfRows, MARK_LOGO_WORDS, markLogoUsable, markRowsOf, markTemplateProblems, packagingTypeProblems, rowsOfFields, type MarkTemplateRow, type PackagingKind, type PackagingTypeValues, type PalletKind, type ShippingMarkField } from '@nexus/factory-domain/shipping/packaging/rules'
import { SHIPPING_PACKAGING_MANAGE } from '@nexus/factory-domain/shipping/packaging/permissions'
import { SHIPPING_SETTINGS_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { optionalStyleWall, styleBrandWhere } from '../../product/styles/store'
import { assertMay, officeContextOf } from '../access'
import { movedLabelsDue, sameKept } from '../mark-values/store'
import { companyTypedSizes } from '../cartons/typed-sizes'

/**
 * Packaging and carton marks (B-W2b-384; LOG-008, LOG-013; design warehouse.shipping "Packaging"): a company's packaging
 * types, its default packaging per style or size run, and its carton shipping-mark templates (per customer, and the
 * company's default). Office only: read with shipping.settings.view (B-W2b-GF6: the right Carriers & shipping opens with,
 * as the test mode since B-W2b-F49; was shipping.view, which the administrator who keeps that page does not hold), kept with
 * shipping.packaging.manage (over the company; a customer's template: the company and that customer). The cost per unit is money.cost (the grain wall drops it for a reader
 * without the grain and refuses it from a writer without it). Nothing is deleted: a type, a default or a template is
 * switched off (the database keeps one live default per company, kind and scope, and one live template per company and
 * customer). The floor reads the types through the packing bench (modules/shipping/cartons), never their cost.
 */

const TYPE_SELECT = {
  id: true,
  companyId: true,
  kind: true,
  name: true,
  innerLengthCm: true,
  innerWidthCm: true,
  innerHeightCm: true,
  tareKg: true,
  maxWeightKg: true,
  palletKind: true,
  costPerUnit: true,
  costCurrency: true,
  active: true,
  version: true,
  updatedAt: true,
} as const satisfies Prisma.PackagingTypeSelect
type TypeRow = Prisma.PackagingTypeGetPayload<{ select: typeof TYPE_SELECT }>

const DEFAULT_SELECT = {
  id: true,
  companyId: true,
  kind: true,
  packagingTypeId: true,
  styleId: true,
  sizeScaleId: true,
  fromSize: true,
  toSize: true,
  garmentsPerCarton: true, // owb-pd-f5
  active: true,
  version: true,
  updatedAt: true,
  packagingType: { select: { name: true } },
  style: { select: { code: true, name: true } },
  sizeScale: { select: { code: true, name: true } },
} as const satisfies Prisma.PackagingDefaultSelect
type DefaultRow = Prisma.PackagingDefaultGetPayload<{ select: typeof DEFAULT_SELECT }>

const LOGO_NAME = { select: { id: true, originalName: true } } as const
const TEMPLATE_SELECT = { id: true, companyId: true, partyId: true, fields: true, rows: true, logo: LOGO_NAME, secondLogo: LOGO_NAME, showCode: true, language: true, active: true, version: true, updatedAt: true, party: { select: { code: true, legalName: true } } } as const satisfies Prisma.ShippingMarkTemplateSelect
type TemplateRow = Prisma.ShippingMarkTemplateGetPayload<{ select: typeof TEMPLATE_SELECT }>

const decimal = (value: Prisma.Decimal | null, places: number): string | null => (value === null ? null : value.toFixed(places))

const typeValues = (row: TypeRow): PackagingTypeValues => ({
  name: row.name,
  innerLengthCm: decimal(row.innerLengthCm, 2),
  innerWidthCm: decimal(row.innerWidthCm, 2),
  innerHeightCm: decimal(row.innerHeightCm, 2),
  tareKg: decimal(row.tareKg, 4),
  maxWeightKg: decimal(row.maxWeightKg, 4),
  palletKind: row.palletKind,
  costPerUnit: decimal(row.costPerUnit, 6),
  costCurrency: row.costCurrency,
})

const typeView = (row: TypeRow) => {
  const { costPerUnit, costCurrency, ...values } = typeValues(row)
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind,
    ...values,
    cost: asMoney('cost', costPerUnit !== null && costCurrency !== null ? { perUnit: costPerUnit, currency: costCurrency } : null),
    active: row.active,
    version: row.version,
    updatedAt: toUtcIso(row.updatedAt),
  }
}

const defaultView = (row: DefaultRow) => ({
  id: row.id,
  companyId: row.companyId,
  kind: row.kind,
  packagingTypeId: row.packagingTypeId,
  packagingTypeName: row.packagingType.name,
  styleId: row.styleId,
  style: row.style,
  sizeScaleId: row.sizeScaleId,
  sizeScale: row.sizeScale,
  fromSize: row.fromSize,
  toSize: row.toSize,
  garmentsPerCarton: row.garmentsPerCarton, // owb-pd-f5
  active: row.active,
  version: row.version,
  updatedAt: toUtcIso(row.updatedAt),
})

/** owb-pd-f5: only a carton default says how many garments it holds (the live cost's carton share). */
const CARTON_ONLY = saidAlways('Only a carton default says how many garments one carton holds.', 'Solo per una scatola si dice quanti capi contiene.')

const templateView = (row: TemplateRow) => ({
  id: row.id,
  companyId: row.companyId,
  partyId: row.partyId,
  party: row.party,
  fields: row.fields,
  rows: markRowsOf(row),
  logos: [row.logo, row.secondLogo].flatMap((logo) => (logo ? [{ fileId: logo.id, name: logo.originalName }] : [])),
  showCode: row.showCode,
  language: row.language,
  active: row.active,
  version: row.version,
  updatedAt: toUtcIso(row.updatedAt),
})

const invalid = (problems: Issue[], what: string): never => {
  throw new ValidationError(problems.length === 1 ? problems[0]!.message : `The ${what} is not valid.`, problems, problems.length === 1 ? undefined : 'I dati dell’imballo non sono validi.')
}

/** The live-one keys (one live default per company, kind and scope; one live template per company and customer) and the type's name. */
const isUniqueViolation = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'P2002' || (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } } } | null)?.meta?.driverAdapterError?.cause?.originalCode === '23505'

async function unique<T>(work: () => Promise<T>, message: string): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError(message)
    throw error
  }
}

/** The company of a write: one the caller keeps packaging for. */
export function assertCompany(caller: CommandCaller, companyId: string, partyId?: string | null): void {
  const context = officeContextOf(caller)
  assertMay(context, SHIPPING_SETTINGS_VIEW, SHIPPING_PACKAGING_MANAGE, { companyId, ...(partyId ? { partyId } : {}) }, 'Company')
}

// ---- packaging types ----------------------------------------------------------------------------------------------

export async function listTypes(caller: CommandCaller, query: { companyId?: string | undefined; kind?: PackagingKind | undefined; active?: boolean | undefined }) {
  const context = officeContextOf(caller)
  const where: Prisma.PackagingTypeWhereInput = {
    AND: [
      scopeWhere(actorOf(context), SHIPPING_SETTINGS_VIEW, { company: 'companyId' }) as Prisma.PackagingTypeWhereInput,
      query.companyId ? { companyId: query.companyId } : {},
      query.kind ? { kind: query.kind } : {},
      query.active === undefined ? {} : { active: query.active },
    ],
  }
  const rows = await caller.withClient((client) => client.packagingType.findMany({ where, select: TYPE_SELECT, orderBy: [{ companyId: 'asc' }, { kind: 'asc' }, { name: 'asc' }], take: 500 }))
  return { types: rows.map(typeView) }
}

/** Sizes typed at the packing table for boxes of no type (a new company has none yet): offered as a new type. No shipment, no customer in it. */
export async function listTypedSizes(caller: CommandCaller, companyId: string) {
  const context = officeContextOf(caller)
  if (!can(actorOf(context), SHIPPING_SETTINGS_VIEW, { companyId })) throw new NotFoundError('Company not found.')
  const sizes = await caller.withClient((client) => companyTypedSizes(client, companyId, serverClock.now()))
  return { sizes: sizes.map(({ lastAt, ...size }) => ({ ...size, lastAt: toUtcIso(lastAt) })) }
}

export interface TypeInput {
  readonly version?: number | undefined
  readonly name?: string | undefined
  readonly innerLengthCm?: string | null | undefined
  readonly innerWidthCm?: string | null | undefined
  readonly innerHeightCm?: string | null | undefined
  readonly tareKg?: string | null | undefined
  readonly maxWeightKg?: string | null | undefined
  readonly palletKind?: PalletKind | null | undefined
  readonly cost?: { readonly perUnit: string; readonly currency: string } | null | undefined
  readonly active?: boolean | undefined
}

/** The values after the input over what is there (a field left out stays, null clears it). */
function merged(before: PackagingTypeValues, body: TypeInput): PackagingTypeValues {
  const pick = <K extends keyof PackagingTypeValues>(key: K, value: PackagingTypeValues[K] | undefined): PackagingTypeValues[K] => (value === undefined ? before[key] : value)
  return {
    name: body.name === undefined ? before.name : body.name.trim(),
    innerLengthCm: pick('innerLengthCm', body.innerLengthCm),
    innerWidthCm: pick('innerWidthCm', body.innerWidthCm),
    innerHeightCm: pick('innerHeightCm', body.innerHeightCm),
    tareKg: pick('tareKg', body.tareKg),
    maxWeightKg: pick('maxWeightKg', body.maxWeightKg),
    palletKind: pick('palletKind', body.palletKind),
    costPerUnit: body.cost === undefined ? before.costPerUnit : (body.cost?.perUnit ?? null),
    costCurrency: body.cost === undefined ? before.costCurrency : (body.cost?.currency ?? null),
  }
}

const EMPTY: PackagingTypeValues = { name: '', innerLengthCm: null, innerWidthCm: null, innerHeightCm: null, tareKg: null, maxWeightKg: null, palletKind: null, costPerUnit: null, costCurrency: null }

const typeData = (values: PackagingTypeValues) => ({ ...values })

/** shipping.packaging.manage: a new packaging type of the company. */
export async function createType(caller: CommandCaller, body: TypeInput & { companyId: string; kind: PackagingKind; name: string }, idempotencyKey?: string) {
  assertCompany(caller, body.companyId)
  const values = merged(EMPTY, body)
  const problems = packagingTypeProblems(body.kind, values)
  if (problems.length > 0) invalid(problems, 'packaging type')
  const id = newId()
  const { result } = await unique(
    () =>
      command(caller, { name: 'shipping.createPackagingType', idempotencyKey, input: body }, async (tools) => {
        const company = await tools.tx.company.findUnique({ where: { id: body.companyId }, select: { id: true } })
        if (!company) throw new NotFoundError('Company not found.')
        const row = await tools.tx.packagingType.create({ data: { id, companyId: body.companyId, kind: body.kind, ...typeData(values), active: body.active ?? true, createdById: officeContextOf(caller).actorId }, select: TYPE_SELECT })
        tools.audit({ action: 'shipping.createPackagingType', recordType: 'PackagingType', recordId: id, companyId: body.companyId, after: { kind: body.kind, ...values, active: row.active } })
        return { type: typeView(row) }
      }),
    said(`The company has a packaging type named "${values.name}" already.`, `La società ha già un tipo di imballo che si chiama «${values.name}».`),
  )
  return result
}

/** shipping.packaging.manage: changes a type (its kind and company never change), or switches it off or on. */
export async function changeType(caller: CommandCaller, typeId: string, body: TypeInput, idempotencyKey?: string) {
  const before = isUuid(typeId) ? await caller.withClient((client) => client.packagingType.findUnique({ where: { id: typeId }, select: TYPE_SELECT })) : null
  if (!before) throw new NotFoundError('Packaging type not found.')
  assertCompany(caller, before.companyId)
  const values = merged(typeValues(before), body)
  const problems = packagingTypeProblems(before.kind, values)
  if (problems.length > 0) invalid(problems, 'packaging type')
  const { result } = await unique(
    () =>
      command(caller, { name: 'shipping.changePackagingType', idempotencyKey, input: { typeId, ...body }, record: { type: 'PackagingType', id: before.id, expectedVersion: body.version } }, async (tools) => {
        const row = await tools.tx.packagingType.update({ where: { id: before.id }, data: { ...typeData(values), ...(body.active === undefined ? {} : { active: body.active }) }, select: TYPE_SELECT })
        tools.audit({ action: 'shipping.changePackagingType', recordType: 'PackagingType', recordId: before.id, companyId: before.companyId, before: { ...typeValues(before), active: before.active }, after: { ...values, active: row.active } })
        return { type: typeView(row) }
      }),
    said(`The company has a packaging type named "${values.name}" already.`, `La società ha già un tipo di imballo che si chiama «${values.name}».`),
  )
  return result
}

// ---- defaults per style or size run --------------------------------------------------------------------------------

export async function listDefaults(caller: CommandCaller, query: { companyId?: string | undefined; styleId?: string | undefined; active?: boolean | undefined }) {
  const context = officeContextOf(caller)
  const where: Prisma.PackagingDefaultWhereInput = {
    AND: [
      scopeWhere(actorOf(context), SHIPPING_SETTINGS_VIEW, { company: 'companyId' }) as Prisma.PackagingDefaultWhereInput,
      query.companyId ? { companyId: query.companyId } : {},
      query.styleId ? { styleId: query.styleId } : {},
      query.active === undefined ? {} : { active: query.active },
      // op-fx10 (the brand wall): a default of a customer's private-label style is that customer's (the production unit: all).
      optionalStyleWall(actorOf(context), SHIPPING_SETTINGS_VIEW) as Prisma.PackagingDefaultWhereInput,
    ],
  }
  const rows = await caller.withClient((client) => client.packagingDefault.findMany({ where, select: DEFAULT_SELECT, orderBy: [{ companyId: 'asc' }, { kind: 'asc' }, { id: 'asc' }], take: 500 }))
  return { defaults: rows.map(defaultView) }
}

/** The type a default names: of its company, in use (its kind is the default's). */
async function liveTypeOf(tx: CommandTx, companyId: string, typeId: string): Promise<{ id: string; kind: PackagingKind }> {
  const type = isUuid(typeId) ? await tx.packagingType.findUnique({ where: { id: typeId }, select: { id: true, companyId: true, kind: true, active: true } }) : null
  if (!type || type.companyId !== companyId) throw new ValidationError('Not a packaging type of this company.', [{ path: 'body/packagingTypeId', ...inWords('Choose a packaging type of the company.', 'Scegli un tipo di imballo della società.') }], 'Non è un tipo di imballo di questa società.')
  if (!type.active) throw new ValidationError('That packaging type is switched off.', [{ path: 'body/packagingTypeId', ...inWords('Choose a packaging type in use.', 'Scegli un tipo di imballo in uso.') }], 'Questo tipo di imballo è spento.')
  return type
}

/**
 * The scope's records: a style of the company (or tenant-wide) not archived, its own scale; the sizes of the scale. op-fx10: a
 * style the person does not reach (another customer's private label) is refused as an unknown one.
 */
async function scopeProblems(tx: CommandTx, companyId: string, scope: { styleId: string | null; sizeScaleId: string | null; fromSize: string | null; toSize: string | null }, actor: Actor): Promise<Issue[]> {
  const problems: Issue[] = []
  const scaleId = scope.sizeScaleId
  if (scope.styleId !== null) {
    const style = isUuid(scope.styleId) ? await tx.style.findFirst({ where: { AND: [{ id: scope.styleId }, styleBrandWhere(actor, SHIPPING_PACKAGING_MANAGE)] }, select: { companyId: true, status: true, sizeScaleId: true } }) : null
    if (!style || (style.companyId !== null && style.companyId !== companyId) || style.status === 'ARCHIVED') problems.push({ path: 'body/styleId', ...inWords('Choose a style of the company that is not archived.', 'Scegli un modello della società che non sia archiviato.') })
    else if (scaleId !== null && scaleId !== style.sizeScaleId) problems.push({ path: 'body/sizeScaleId', ...inWords("A style's size run runs over the style's own size scale.", 'Le taglie di un modello seguono la sua scala taglie.') })
  }
  if (scaleId !== null) {
    const scale = isUuid(scaleId) ? await tx.sizeScale.findUnique({ where: { id: scaleId }, select: { companyId: true } }) : null
    if (!scale || (scale.companyId !== null && scale.companyId !== companyId)) problems.push({ path: 'body/sizeScaleId', ...inWords('Choose a size scale of the company.', 'Scegli una scala taglie della società.') })
    else if (scope.fromSize !== null && scope.toSize !== null) {
      const sizes = await tx.size.findMany({ where: { scaleId, code: { in: [scope.fromSize, scope.toSize] } }, select: { code: true, seq: true } })
      const from = sizes.find((size) => size.code === scope.fromSize)
      const to = sizes.find((size) => size.code === scope.toSize)
      if (!from || !to) problems.push({ path: 'body/fromSize', ...inWords('Choose sizes of the size scale.', 'Scegli taglie di questa scala.') })
      else if (from.seq > to.seq) problems.push({ path: 'body/toSize', ...inWords('The run goes from a size to one not before it.', 'Si va da una taglia a una che non viene prima.') })
    }
  }
  return problems
}

export interface DefaultInput {
  readonly companyId: string
  readonly packagingTypeId: string
  readonly styleId?: string | null | undefined
  readonly sizeScaleId?: string | null | undefined
  readonly fromSize?: string | null | undefined
  readonly toSize?: string | null | undefined
  /** owb-pd-f5: a CARTON default's garments per carton. */
  readonly garmentsPerCarton?: number | null | undefined
}

/** shipping.packaging.manage: a new default (its kind is its type's); one live per company, kind and scope. */
export async function createDefault(caller: CommandCaller, body: DefaultInput, idempotencyKey?: string) {
  assertCompany(caller, body.companyId)
  const scope = { styleId: body.styleId ?? null, sizeScaleId: body.sizeScaleId ?? null, fromSize: body.fromSize?.trim() || null, toSize: body.toSize?.trim() || null }
  const shape = defaultScopeProblems(scope)
  if (shape.length > 0) invalid(shape, 'default')
  const id = newId()
  const { result } = await unique(
    () =>
      command(caller, { name: 'shipping.createPackagingDefault', idempotencyKey, input: body }, async (tools) => {
        const type = await liveTypeOf(tools.tx, body.companyId, body.packagingTypeId)
        const problems = await scopeProblems(tools.tx, body.companyId, scope, actorOf(officeContextOf(caller)))
        // owb-pd-f5: garments per carton only on a carton default.
        if (body.garmentsPerCarton != null && type.kind !== 'CARTON') problems.push({ path: 'body/garmentsPerCarton', message: CARTON_ONLY })
        if (problems.length > 0) invalid(problems, 'default')
        const garmentsPerCarton = body.garmentsPerCarton ?? null
        const row = await tools.tx.packagingDefault.create({ data: { id, companyId: body.companyId, packagingTypeId: type.id, kind: type.kind, ...scope, ...(garmentsPerCarton === null ? {} : { garmentsPerCarton }), createdById: officeContextOf(caller).actorId }, select: DEFAULT_SELECT })
        tools.audit({ action: 'shipping.createPackagingDefault', recordType: 'PackagingDefault', recordId: id, companyId: body.companyId, after: { packagingTypeId: type.id, kind: type.kind, ...scope, garmentsPerCarton } })
        return { default: defaultView(row) }
      }),
    said('A default of this kind is live for this style or size run already: switch it off first, or change its packaging.', 'Per questo modello o gruppo di taglie c’è già un valore usuale di questo genere: prima spegnilo, oppure cambia il suo imballo.'),
  )
  return result
}

/** shipping.packaging.manage: another type of the same kind for a default, or switched off or on. */
export async function changeDefault(caller: CommandCaller, defaultId: string, body: { version?: number | undefined; packagingTypeId?: string | undefined; active?: boolean | undefined; garmentsPerCarton?: number | null | undefined }, idempotencyKey?: string) {
  // op-fx10: a default of a style the person does not reach (another customer's private label) is not found, as an unknown one.
  const wall = optionalStyleWall(actorOf(officeContextOf(caller)), SHIPPING_SETTINGS_VIEW) as Prisma.PackagingDefaultWhereInput
  const before = isUuid(defaultId) ? await caller.withClient((client) => client.packagingDefault.findFirst({ where: { AND: [{ id: defaultId }, wall] }, select: DEFAULT_SELECT })) : null
  if (!before) throw new NotFoundError('Packaging default not found.')
  assertCompany(caller, before.companyId)
  const { result } = await unique(
    () =>
      command(caller, { name: 'shipping.changePackagingDefault', idempotencyKey, input: { defaultId, ...body }, record: { type: 'PackagingDefault', id: before.id, expectedVersion: body.version } }, async (tools) => {
        const typeId = body.packagingTypeId ?? before.packagingTypeId
        const switchingOn = body.active === true && !before.active
        if (body.packagingTypeId !== undefined || switchingOn) {
          const type = await liveTypeOf(tools.tx, before.companyId, typeId)
          if (type.kind !== before.kind) throw new ValidationError('Not a packaging type of this kind.', [{ path: 'body/packagingTypeId', ...inWords(`A ${before.kind.toLowerCase()} default gives a ${before.kind.toLowerCase()}.`, 'Scegli un imballo dello stesso genere.') }], 'Non è un tipo di imballo di questo genere.')
        }
        // owb-pd-f5: garments per carton only on a carton default (null clears it).
        if (body.garmentsPerCarton != null && before.kind !== 'CARTON') throw new ValidationError(CARTON_ONLY, [{ path: 'body/garmentsPerCarton', message: CARTON_ONLY }])
        const row = await tools.tx.packagingDefault.update({
          where: { id: before.id },
          data: { packagingTypeId: typeId, ...(body.active === undefined ? {} : { active: body.active }), ...(body.garmentsPerCarton === undefined ? {} : { garmentsPerCarton: body.garmentsPerCarton }) },
          select: DEFAULT_SELECT,
        })
        tools.audit({ action: 'shipping.changePackagingDefault', recordType: 'PackagingDefault', recordId: before.id, companyId: before.companyId, before: { packagingTypeId: before.packagingTypeId, active: before.active, garmentsPerCarton: before.garmentsPerCarton }, after: { packagingTypeId: row.packagingTypeId, active: row.active, garmentsPerCarton: row.garmentsPerCarton } })
        return { default: defaultView(row) }
      }),
    said('A default of this kind is live for this style or size run already: switch it off first.', 'Per questo modello o gruppo di taglie c’è già un valore usuale di questo genere: prima spegnilo.'),
  )
  return result
}

// ---- carton shipping-mark templates --------------------------------------------------------------------------------

export async function listTemplates(caller: CommandCaller, query: { companyId?: string | undefined; partyId?: string | undefined; active?: boolean | undefined }) {
  const context = officeContextOf(caller)
  const where: Prisma.ShippingMarkTemplateWhereInput = {
    AND: [
      scopeWhere(actorOf(context), SHIPPING_SETTINGS_VIEW, { company: 'companyId' }) as Prisma.ShippingMarkTemplateWhereInput,
      query.companyId ? { companyId: query.companyId } : {},
      query.partyId ? { partyId: query.partyId } : {},
      query.active === undefined ? {} : { active: query.active },
    ],
  }
  const rows = await caller.withClient((client) => client.shippingMarkTemplate.findMany({ where, select: TEMPLATE_SELECT, orderBy: [{ companyId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], take: 500 }))
  // A customer's template is shown to who sees that customer (the company's default to every reader of the company).
  const actor = actorOf(context)
  return { templates: rows.filter((row) => row.partyId === null || can(actor, SHIPPING_SETTINGS_VIEW, { companyId: row.companyId, partyId: row.partyId })).map(templateView) }
}

/** A row as a screen sends it: its id may be left to the API. */
type RowInput = MarkTemplateRow extends infer Row ? (Row extends MarkTemplateRow ? Omit<Row, 'id'> & { readonly id?: string | undefined } : never) : never

export interface LabelInput {
  /** As before the rows: the fields, all on; never beside `rows`. */
  readonly fields?: ShippingMarkField[] | undefined
  readonly rows?: readonly RowInput[] | undefined
  readonly logos?: readonly { readonly fileId: string }[] | undefined
  readonly showCode?: boolean | undefined
}

/** What the template prints, as it is kept and audited. */
interface LabelValues {
  readonly rows: MarkTemplateRow[]
  readonly logos: { readonly fileId: string }[]
  readonly showCode: boolean
  readonly language: string
}

const labelOf = (row: TemplateRow): LabelValues => ({ rows: markRowsOf(row), logos: templateView(row).logos.map(({ fileId }) => ({ fileId })), showCode: row.showCode, language: row.language })

/** The label after the input over what is there (a part left out stays), refused in words at its field. */
export function labelAfter(before: LabelValues, body: LabelInput & { readonly language?: string | undefined }): LabelValues {
  if (body.fields && body.rows) invalid([{ path: 'body/fields', ...inWords('Send the rows, or only their fields: not both.', 'Manda le righe, oppure solo i loro campi: non tutti e due.') }], 'mark template')
  const rows = body.rows ? body.rows.map((row) => cleanMarkRow({ ...row, id: row.id ?? (row.kind === 'FIELD' ? row.field : newId()) } as MarkTemplateRow)) : body.fields ? rowsOfFields(body.fields) : before.rows
  const next = { rows, logos: body.logos?.map(({ fileId }) => ({ fileId })) ?? before.logos, showCode: body.showCode ?? before.showCode, language: body.language ?? before.language }
  const problems = markTemplateProblems(next)
  if (problems.length > 0) invalid(problems, 'mark template')
  return next
}

/**
 * The logos newly named are pictures this label may use (markLogoUsable: the company's own, or its own customer's; the brand
 * wall). One it cannot use is refused in the same words whether it is another customer's or no file at all.
 */
async function assertLogos(tx: CommandTx, label: LabelValues, before: readonly { readonly fileId: string }[], companyId: string, partyId: string | null): Promise<void> {
  const problems: Issue[] = []
  for (const [index, { fileId }] of label.logos.entries()) {
    if (before.some((logo) => logo.fileId === fileId)) continue
    const file = await tx.storedFile.findUnique({ where: { id: fileId }, select: { status: true, contentType: true, sizeBytes: true, companyId: true, recordType: true, recordId: true, partyId: true } })
    if (!file || !markLogoUsable(file, companyId, partyId)) problems.push({ path: `body/logos/${index}/fileId`, message: MARK_LOGO_WORDS })
  }
  if (problems.length > 0) invalid(problems, 'mark template')
}

const labelData = (label: LabelValues) => ({
  fields: fieldsOfRows(label.rows),
  rows: label.rows as unknown as Prisma.InputJsonValue,
  logoFileId: label.logos[0]?.fileId ?? null,
  secondLogoFileId: label.logos[1]?.fileId ?? null,
  showCode: label.showCode,
  language: label.language,
})

/** shipping.packaging.manage: a new template for a customer or brand of the company, or the company's default. */
export async function createTemplate(caller: CommandCaller, body: LabelInput & { companyId: string; partyId?: string | null | undefined; language: string }, idempotencyKey?: string) {
  assertCompany(caller, body.companyId, body.partyId ?? null)
  // Nothing is required: a label without rows prints the box's number and its code.
  const label = labelAfter({ rows: [], logos: [], showCode: true, language: body.language }, body)
  const id = newId()
  const { result } = await unique(
    () =>
      command(caller, { name: 'shipping.createMarkTemplate', idempotencyKey, input: body }, async (tools) => {
        if (body.partyId) {
          const party = isUuid(body.partyId) ? await tools.tx.party.findUnique({ where: { id: body.partyId }, select: { companyId: true, roles: true, status: true } }) : null
          if (!party || (party.companyId !== null && party.companyId !== body.companyId) || party.status === 'ARCHIVED' || !party.roles.some((role) => role === 'CUSTOMER' || role === 'BRAND')) {
            throw new ValidationError('Not a customer or brand of this company.', [{ path: 'body/partyId', ...inWords('Choose a customer or brand of the company that is not archived.', 'Scegli un cliente o un marchio della società che non sia archiviato.') }], 'Non è un cliente o un marchio di questa società.')
          }
        }
        await assertLogos(tools.tx, label, [], body.companyId, body.partyId ?? null)
        const row = await tools.tx.shippingMarkTemplate.create({ data: { id, companyId: body.companyId, partyId: body.partyId ?? null, ...labelData(label), createdById: officeContextOf(caller).actorId }, select: TEMPLATE_SELECT })
        await templateLabelsDue(tools.tx, body.companyId, body.partyId ?? null)
        tools.audit({ action: 'shipping.createMarkTemplate', recordType: 'ShippingMarkTemplate', recordId: id, companyId: body.companyId, after: { partyId: body.partyId ?? null, ...label } })
        return { template: templateView(row) }
      }),
    body.partyId ? said('This customer has a live mark template already: change it, or switch it off first.', 'Questo cliente ha già un’etichetta attiva per le scatole: cambiala, oppure prima spegnila.') : said('The company has a live default mark template already: change it, or switch it off first.', 'La società ha già un’etichetta usuale attiva per le scatole: cambiala, oppure prima spegnila.'),
  )
  return result
}

/** Another label for the customer's boxes (the default: of every customer without a label of their own): those printed of boxes that are still here are due again. */
const templateLabelsDue = async (tx: CommandTx, companyId: string, partyId: string | null): Promise<void> => {
  const own = partyId === null ? await tx.shippingMarkTemplate.findMany({ where: { companyId, active: true, partyId: { not: null } }, select: { partyId: true } }) : []
  await movedLabelsDue(tx, { companyId, ...(partyId ? { partyId } : { partyId: { notIn: own.flatMap((template) => template.partyId ?? []) } }) })
}

/** shipping.packaging.manage: a template's rows, logos, QR code and language, or switched off or on (its company and customer never change). */
export async function changeTemplate(caller: CommandCaller, templateId: string, body: LabelInput & { version?: number | undefined; language?: string | undefined; active?: boolean | undefined }, idempotencyKey?: string) {
  const before = isUuid(templateId) ? await caller.withClient((client) => client.shippingMarkTemplate.findUnique({ where: { id: templateId }, select: TEMPLATE_SELECT })) : null
  // fix-pr-8 (the brand wall): another customer's template is not found (in the words of an unknown one, never "Company").
  if (!before || !can(actorOf(officeContextOf(caller)), SHIPPING_SETTINGS_VIEW, { companyId: before.companyId, ...(before.partyId ? { partyId: before.partyId } : {}) })) throw new NotFoundError('Mark template not found.')
  assertCompany(caller, before.companyId, before.partyId)
  const was = labelOf(before)
  const next = labelAfter(was, body)
  const { result } = await unique(
    () =>
      command(caller, { name: 'shipping.changeMarkTemplate', idempotencyKey, input: { templateId, ...body }, record: { type: 'ShippingMarkTemplate', id: before.id, expectedVersion: body.version } }, async (tools) => {
        await assertLogos(tools.tx, next, was.logos, before.companyId, before.partyId)
        const row = await tools.tx.shippingMarkTemplate.update({ where: { id: before.id }, data: { ...labelData(next), ...(body.active === undefined ? {} : { active: body.active }) }, select: TEMPLATE_SELECT })
        // Saved without a change, no label is another one; nobody prints with one that is switched off.
        if ((row.active || before.active) && (!sameKept(was, next) || row.active !== before.active)) await templateLabelsDue(tools.tx, before.companyId, before.partyId)
        tools.audit({ action: 'shipping.changeMarkTemplate', recordType: 'ShippingMarkTemplate', recordId: before.id, companyId: before.companyId, before: { ...was, active: before.active }, after: { ...next, active: row.active } })
        return { template: templateView(row) }
      }),
    said('This customer has another live mark template already: switch it off first.', 'Questo cliente ha già un’altra etichetta attiva per le scatole: prima spegnila.'),
  )
  return result
}
