import type { Prisma } from '@nexus/factory-db'
import { LABELS_VIEW } from '@nexus/factory-domain/compliance/labels/permissions'
import { activationProblems } from '@nexus/factory-domain/compliance/labels/render'
import { DEFAULT_LAYOUT, defaultLabelCode, type CompositionPart } from '@nexus/factory-domain/compliance/labels/rules'
import { computeComposition } from '@nexus/factory-domain/compliance/textile-rules/composition'
import { ConflictError, DomainError, InvalidStateError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { bumpRevision, lockStyleRow } from '../../product/bom/store'
import { readMaker } from '../../product/compliance/read'
import { revisionLines } from '../textile-rules/facts'
import { assertMayManage, factsOf, labelCommand, labelStyleOf, markingProblems, officeOf, readVisibleStyle, STYLE_SELECT, TEMPLATE_SELECT, type StyleRow, type TemplateRow } from './store'

/**
 * POST /compliance/labels/standard — "Make the standard label": the garment label of ONE product in one press, for the moment a work order
 * meets a product without one (Print and start the work; Quality check). Made from the product's own facts, so nobody types what the
 * factory knows: the maker (its brand's registered office, else the company), the fibres of each part from the revision's materials, the
 * phrase for parts of animal origin where the garment has both fabric and leather; the size, the class, the standard and the batch or
 * serial number come from the garment at each print. In Italian and English, 50 × 80 mm, the standard layout; ACTIVE at once, and named by
 * the product's draft revisions that name none (a released revision is frozen: labels/own-label serves it). A product that has a label
 * keeps it (its draft revisions get it; a revision that was released without one after the label was made asks for the label's next revision,
 * with the same content). What a label may not go without (the maker's address, a standard, a class) refuses with every problem and its path.
 */

export interface StandardLabel {
  readonly label: { readonly id: string; readonly code: string; readonly revision: number }
  /** Made by this press; false: the product had one already. */
  readonly made: boolean
}

const SIZE = { widthMm: '50.00', heightMm: '80.00' } as const
const LANGUAGES = ['it', 'en'] as const

/** The fibres of each part that can be told from the materials, and whether the garment has parts of animal origin beside fabric. */
async function compositionOfStyle(tx: CommandTx, styleId: string): Promise<{ readonly composition: CompositionPart[]; readonly animalOriginPhrase: boolean }> {
  const revisions = await tx.styleRevision.findMany({ where: { styleId }, select: { id: true, status: true }, orderBy: { revision: 'desc' } })
  const revision = revisions.find((row) => row.status === 'DRAFT') ?? revisions.find((row) => row.status === 'RELEASED') ?? null
  if (!revision) return { composition: [], animalOriginPhrase: false }
  const { colourways } = await revisionLines(tx, { styleId, revisionId: revision.id, size: null })
  const computed = computeComposition(colourways[0]?.lines ?? [])
  const composition = computed.parts.flatMap((part) => (part.fibres && part.fibres.length > 0 ? [{ part: part.part, fibres: part.fibres.map(({ fibre, percent }) => ({ fibre, percent })) }] : []))
  return { composition, animalOriginPhrase: composition.length > 0 && computed.animalParts.length > 0 }
}

/** The label's content from the product's own facts. A product of the whole factory names no company: the maker is the one the work is for. */
async function standardContent(tx: CommandTx, style: StyleRow, companyId: string | null) {
  const maker = await readMaker(tx, { brandPartyId: style.brandPartyId, companyId: style.companyId ?? companyId }, null)
  return {
    name: `${style.name} garment label`.slice(0, 120),
    languages: [...LANGUAGES],
    makerPartyId: maker?.makerPartyId ?? null,
    makerName: maker?.makerName ?? '',
    makerAddress: maker?.makerAddress ?? '',
    ...(await compositionOfStyle(tx, style.id)),
    care: [],
    layout: DEFAULT_LAYOUT as unknown as Prisma.InputJsonValue,
    ...SIZE,
  }
}

/** The content of a label the product has, for its next revision: as somebody typed it. */
const contentOf = (row: TemplateRow) => ({
  name: row.name,
  languages: [...row.languages],
  makerPartyId: row.makerPartyId,
  makerName: row.makerName,
  makerAddress: row.makerAddress,
  importerName: row.importerName,
  importerAddress: row.importerAddress,
  composition: row.composition as Prisma.InputJsonValue,
  animalOriginPhrase: row.animalOriginPhrase,
  care: row.care as Prisma.InputJsonValue,
  layout: row.layout as Prisma.InputJsonValue,
  widthMm: row.widthMm,
  heightMm: row.heightMm,
  kind: row.kind,
  gpsrContact: row.gpsrContact,
  qrTarget: row.qrTarget,
  originClaimKey: row.originClaimKey,
})

export async function makeStandardLabel(caller: CommandCaller, input: { readonly styleId: string; readonly companyId?: string | undefined }, idempotencyKey?: string): Promise<StandardLabel> {
  const context = officeOf(caller)
  const style = await caller.withClient((client) => readVisibleStyle(client, context, input.styleId))
  assertMayManage(context, style.companyId)
  if (input.companyId !== undefined && !can(actorOf(context), LABELS_VIEW, { companyId: input.companyId })) throw new ValidationError('The label is not valid.', [{ path: 'body/companyId', message: 'Not a company of the tenant.' }])

  const { result } = await labelCommand(caller, { name: 'compliance.labels.standard', idempotencyKey, input }, async ({ tx, audit, emit, now }): Promise<StandardLabel> => {
    const locked = await lockStyleRow(tx, style.id)
    if (locked.status === 'ARCHIVED') throw new InvalidStateError(`Style ${locked.code} is archived: reactivate it first.`)
    const fresh = await tx.style.findUniqueOrThrow({ where: { id: style.id }, select: STYLE_SELECT })
    const released = await tx.styleRevision.findFirst({ where: { styleId: style.id, status: 'RELEASED', labelTemplateId: null, releasedAt: { not: null } }, orderBy: { revision: 'desc' }, select: { releasedAt: true } })
    const own = await tx.labelTemplate.findFirst({ where: { styleId: style.id, status: 'ACTIVE', kind: 'PPE_GARMENT' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: TEMPLATE_SELECT })
    let label: { readonly id: string; readonly code: string; readonly revision: number } | null = own && (!released || own.createdAt > released.releasedAt!) ? own : null
    const made = label === null
    if (!label) {
      const code = own?.code ?? defaultLabelCode(fresh.code)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.label-code', ${context.tenantId}::uuid, ${code}::text), 0))`
      const taken = await tx.labelTemplate.findMany({ where: { code }, select: { revision: true, status: true, styleId: true }, orderBy: { revision: 'desc' } })
      if (taken.some((row) => row.styleId !== style.id)) throw new ConflictError(`Label ${code} exists already for another product: make this product's label in Compliance › Labels & marking.`)
      const draft = taken.find((row) => row.status === 'DRAFT')
      if (draft) throw new ConflictError(`Label ${code} revision ${draft.revision} is started already: finish it in Compliance › Labels & marking.`)
      const row = await tx.labelTemplate.create({
        data: {
          id: newId(),
          code,
          revision: (taken[0]?.revision ?? 0) + 1,
          companyId: fresh.companyId,
          styleId: fresh.id,
          status: 'DRAFT',
          ...(own ? contentOf(own) : await standardContent(tx, fresh, input.companyId ?? null)),
          createdAt: now,
          updatedAt: now,
          createdById: context.actorId,
        },
        select: TEMPLATE_SELECT,
      })
      const problems = activationProblems(factsOf(row), labelStyleOf(fresh), businessDate(now))
      if (problems.length > 0) throw new DomainError('invalid_state', `The standard label of ${fresh.code} cannot be made yet: ${problems.length} problem(s) to fix first.`, problems)
      const active = await tx.labelTemplate.update({ where: { id: row.id }, data: { status: 'ACTIVE', version: { increment: 1 }, updatedAt: now }, select: { id: true, code: true, revision: true, status: true } })
      audit({ recordType: 'LabelTemplate', recordId: row.id, companyId: fresh.companyId, after: { code, revision: row.revision, styleId: fresh.id, status: active.status, languages: row.languages, makerPartyId: row.makerPartyId, makerName: row.makerName, makerAddress: row.makerAddress, composition: row.composition, animalOriginPhrase: row.animalOriginPhrase } })
      emit({ type: 'compliance.label_template_saved', subject: row.id, companyId: fresh.companyId, payload: { templateId: row.id, code, revision: row.revision, styleId: fresh.id, change: own ? 'NEW_REVISION' : 'CREATED', problems: 0 } })
      emit({ type: 'compliance.label_template_activated', subject: row.id, companyId: fresh.companyId, payload: { templateId: row.id, code, revision: row.revision, styleId: fresh.id } })
      label = active
    }

    // The draft revisions that name none get it, as "Set the label" does; it then freezes with the revision's release.
    const template = await tx.labelTemplate.findUniqueOrThrow({ where: { id: label.id }, select: TEMPLATE_SELECT })
    const bare = markingProblems(template, fresh).length > 0 ? [] : await tx.styleRevision.findMany({ where: { styleId: style.id, status: 'DRAFT', labelTemplateId: null }, select: { id: true, revision: true, version: true }, orderBy: { revision: 'asc' } })
    for (const revision of bare) {
      await bumpRevision(tx, revision.id, revision.version, now)
      await tx.styleRevision.update({ where: { id: revision.id }, data: { labelTemplateId: label.id }, select: { id: true } })
      audit({ action: 'compliance.labels.assign', recordType: 'StyleRevision', recordId: revision.id, companyId: fresh.companyId, before: { labelTemplateId: null }, after: { labelTemplateId: label.id } })
      emit({ type: 'compliance.label_assigned', subject: revision.id, companyId: fresh.companyId, payload: { styleId: style.id, styleRevisionId: revision.id, revision: revision.revision, labelTemplateId: label.id, previousLabelTemplateId: null } })
    }
    if (!made && bare.length === 0) audit({ recordType: 'LabelTemplate', recordId: label.id, companyId: fresh.companyId, after: { kept: true } })
    return { label: { id: label.id, code: label.code, revision: label.revision }, made }
  })
  return result
}
