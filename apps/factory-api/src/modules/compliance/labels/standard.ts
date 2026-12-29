import type { Prisma } from '@nexus/factory-db'
import { LABELS_VIEW } from '@nexus/factory-domain/compliance/labels/permissions'
import { activationProblems } from '@nexus/factory-domain/compliance/labels/render'
import { defaultLabelCode } from '@nexus/factory-domain/compliance/labels/rules'
import { inWords, ConflictError, DomainError, InvalidStateError, isDomainError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { bumpRevision, lockStyleRow } from '../../product/bom/store'
import { COLOURS_DIFFER, labelInUse, nextVersion, planStandardLabel, standardContent, type LabelQuestion, type StandardLabelSaid } from './plan'
import { assertMayManage, factsOf, labelCommand, labelStyleOf, markingProblems, officeOf, readVisibleStyle, STYLE_SELECT, TEMPLATE_SELECT, type TemplateRow, labelDay } from './store'
import { usualNumberOf } from './usual-number'

/**
 * POST /compliance/labels/standard — "Make the standard label": the garment label of ONE product in one press, for the moment a work order
 * meets a product without one (Print and start the work; Quality check). Made from the product's own facts, so nobody types what the
 * factory knows: the maker (its brand's registered office, else the company), the fibres of each part from the revision's materials, the
 * phrase for parts of animal origin where the garment has both fabric and leather; the size, the class, the standard and the batch or
 * serial number come from the garment at each print. In the languages of ./plan.ts (or the ones the person chose), 50 × 80 mm, the standard
 * layout; ACTIVE at once, and named by the product's draft revisions that name none (a released revision is frozen: labels/own-label serves
 * it). A product that has a label keeps it (its draft revisions get it; a revision that was released without one after the label was made
 * asks for the label's next revision, with the same content). What a label may not go without (the maker's address, a standard, a class) refuses with every problem and its path.
 * Named an order, the same press makes the label of every other product of it that has none; one that cannot be made yet says why and
 * holds up no other. The answer says what the print will still ask (./plan.ts).
 */

export interface StandardLabel {
  readonly label: { readonly id: string; readonly code: string; readonly revision: number }
  /** Made by this press; false: the product had one already. */
  readonly made: boolean
}

export interface StandardLabelAnswer extends StandardLabel, Omit<StandardLabelSaid, 'label' | 'others'> {
  /** The other products of the order: their labels, or the paths of what is missing on each. */
  readonly others: { styleId: string; code: string; name: string; made: boolean; missing: string[] }[]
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

async function makeOne(caller: CommandCaller, input: { readonly styleId: string; readonly companyId?: string | undefined }, languages: { readonly print: readonly string[]; readonly chosen?: readonly string[] | undefined }, idempotencyKey?: string): Promise<StandardLabel> {
  const context = officeOf(caller)
  const style = await caller.withClient((client) => readVisibleStyle(client, context, input.styleId))
  assertMayManage(context, style.companyId)
  if (input.companyId !== undefined && !can(actorOf(context), LABELS_VIEW, { companyId: input.companyId })) throw new ValidationError('The label is not valid.', [{ path: 'body/companyId', ...inWords('Not a company of the tenant.', 'Non è una nostra società.') }], 'L’etichetta non è valida.')

  const { result } = await labelCommand(caller, { name: 'compliance.labels.standard', idempotencyKey, input: { ...input, ...(languages.chosen ? { languages: [...languages.chosen] } : {}) } }, async ({ tx, audit, emit, now }): Promise<StandardLabel> => {
    const locked = await lockStyleRow(tx, style.id)
    if (locked.status === 'ARCHIVED') throw new InvalidStateError(`Style ${locked.code} is archived: reactivate it first.`, `Il modello ${locked.code} è archiviato: prima riattivalo.`)
    const fresh = await tx.style.findUniqueOrThrow({ where: { id: style.id }, select: STYLE_SELECT })
    const { own, inUse } = await labelInUse(tx, style.id)
    let label: { readonly id: string; readonly code: string; readonly revision: number } | null = inUse
    const made = label === null
    if (!label) {
      const code = own?.code ?? defaultLabelCode(fresh.code)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.label-code', ${context.tenantId}::uuid, ${code}::text), 0))`
      const taken = await tx.labelTemplate.findMany({ where: { code }, select: { revision: true, status: true, styleId: true }, orderBy: { revision: 'desc' } })
      if (taken.some((row) => row.styleId !== style.id)) throw new ConflictError(`Label ${code} exists already for another product: make this product's label in Compliance › Labels & marking.`, `L’etichetta ${code} esiste già per un altro prodotto: fai quella di questo prodotto in Conformità › Etichette e marcatura.`)
      const draft = taken.find((row) => row.status === 'DRAFT')
      if (draft) throw new ConflictError(`Label ${code} version ${draft.revision} is started already: finish it in Compliance › Labels & marking.`, `La versione ${draft.revision} dell’etichetta ${code} è già iniziata: finiscila in Conformità › Etichette e marcatura.`)
      const fromFacts = own ? null : await standardContent(tx, fresh, input.companyId ?? null, languages.chosen ?? languages.print)
      if (fromFacts?.coloursDiffer) {
        const message = `The fibres of ${fresh.code} are not the same in every colour, and one label names them for all: make its labels by hand in Compliance › Labels & marking.`
        throw new DomainError('invalid_state', message, [{ path: COLOURS_DIFFER, message }])
      }
      const row = await tx.labelTemplate.create({
        data: {
          id: newId(),
          code,
          revision: (taken[0]?.revision ?? 0) + 1,
          companyId: fresh.companyId,
          styleId: fresh.id,
          status: 'DRAFT',
          ...(fromFacts ? fromFacts.content : { ...contentOf(own!), heightMm: (await nextVersion(tx, fresh, own!, input.companyId ?? null)).heightMm }),
          createdAt: now,
          updatedAt: now,
          createdById: context.actorId,
        },
        select: TEMPLATE_SELECT,
      })
      const problems = activationProblems(factsOf(row), labelStyleOf(fresh, await usualNumberOf(tx, fresh)), await labelDay(tx, row.companyId, now))
      if (problems.length > 0) throw new DomainError('invalid_state', `The standard label of ${fresh.code} cannot be made yet: ${problems.length} problem(s) to fix first.`, problems, { en: `The standard label of ${fresh.code} cannot be made yet: ${problems.length} problem(s) to fix first.`, it: `L’etichetta standard di ${fresh.code} non si può ancora fare: prima correggi ${problems.length} ${problems.length === 1 ? 'problema' : 'problemi'}.` })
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

/** The press: the product's label, then those of the order's other products, then what their print still asks. */
export async function makeStandardLabel(caller: CommandCaller, input: LabelQuestion & { readonly languages?: readonly string[] | undefined }, idempotencyKey?: string): Promise<StandardLabelAnswer> {
  const { styleId, companyId, orderId } = input
  const one = { styleId, ...(companyId ? { companyId } : {}) }
  const plan = await planStandardLabel(caller, input)
  // The languages the person added for the country the goods go to are for all of them.
  const added = (input.languages ?? []).filter((language) => !plan.languages.print.includes(language))
  const { label, made } = await makeOne(caller, one, { print: plan.languages.print, chosen: input.languages }, idempotencyKey)
  const others: { styleId: string; code: string; name: string; made: boolean; missing: string[] }[] = []
  for (const other of plan.others) {
    try {
      const theirs = await planStandardLabel(caller, { ...one, styleId: other.styleId, ...(orderId ? { orderId } : {}) })
      const chosen = added.some((language) => !theirs.languages.print.includes(language)) ? [...new Set([...theirs.languages.print, ...added])] : undefined
      await makeOne(caller, { ...one, styleId: other.styleId }, { print: theirs.languages.print, chosen }, idempotencyKey ? `${idempotencyKey}.${other.styleId}` : undefined)
      others.push({ ...other, made: true, missing: [] })
    } catch (error) {
      if (!isDomainError(error)) throw error
      others.push({ ...other, made: false, missing: (error.issues ?? []).map((issue) => issue.path) })
    }
  }
  const { languages, asks, missing } = await planStandardLabel(caller, input)
  return { label, made, languages, asks, missing, others }
}
