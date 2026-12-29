import { saidAlways } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import type { TechPackSection } from '@nexus/factory-domain/product/techpack/rules'
import { audienceOfLayout } from '@nexus/factory-domain/product/techpack/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { readsLibrary } from '../materials/pick'
import { contextOf } from '../materials/store'
import type { Reader } from './facts'

/**
 * A stored tech pack is a paper: it keeps saying what its maker could read. The factory's own copy (INTERNAL) names the supplier of a material and the
 * workshop of an outside step, with every part its maker ticked. So who does not read the library of materials (the factory designer) opens one only
 * when its making says that it names neither, and that each of its parts is one this reader may read; one of before that was written down stays shut.
 * ONE answer for every door: its own (./documents.ts) and the files' (platform/files: by id, its download, its preview, a product's list of files).
 */
export const TECH_PACK_RECORD = 'StyleRevision'
export const TECH_PACK_KIND = 'TECH_PACK' as const
export const TECH_PACK_MAKE = 'product.techpack.make'
export const NOT_IN_YOUR_ACCESS = saidAlways('Not in your access.', 'Il tuo accesso non arriva qui.')

/** The parts of a tech pack this person may not read, each with why. */
export function notAllowedFor(actor: Actor, companyId: string | null): Partial<Record<TechPackSection, string>> {
  const scope = companyId === null ? {} : { companyId }
  const out: Partial<Record<TechPackSection, string>> = {}
  if (!can(actor, 'product.routing.view', scope)) out.CONSTRUCTION = NOT_IN_YOUR_ACCESS
  if (!can(actor, 'compliance.certificates.view', scope)) {
    out.PROTECTION = NOT_IN_YOUR_ACCESS
    out.COMPLIANCE = NOT_IN_YOUR_ACCESS
  }
  return out
}

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
export interface MadeFacts {
  readonly sections: readonly string[] | null
  readonly pages: number | null
  /** It names a supplier of a material, or a workshop; null: made before that was written down. */
  readonly suppliers: boolean | null
  readonly workshops: boolean | null
}
/** What the making of each PDF of these revisions wrote in the history, by document. */
export async function makeFacts(db: Reader, revisionIds: readonly string[]): Promise<Map<string, MadeFacts>> {
  if (revisionIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { action: TECH_PACK_MAKE, recordType: TECH_PACK_RECORD, recordId: { in: [...revisionIds] } }, select: { after: true } })
  const yes = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null)
  return new Map(
    rows.flatMap((row) => {
      const after = record(row.after)
      const id = typeof after?.['generatedDocumentId'] === 'string' ? after['generatedDocumentId'] : null
      if (!id) return []
      const sections = Array.isArray(after?.['sections']) ? after['sections'].filter((section): section is string => typeof section === 'string') : null
      return [[id, { sections, pages: typeof after?.['pages'] === 'number' ? after['pages'] : null, suppliers: yes(after?.['suppliers']), workshops: yes(after?.['workshops']) }] as const]
    }),
  )
}

/** Of these files of a revision, the ones that are shut for this reader of the office (above); also a file somebody made of a shut one. */
export async function shutTechPackCopies(caller: CommandCaller, revisionId: string, fileIds: readonly string[]): Promise<ReadonlySet<string>> {
  const context = contextOf(caller)
  if (fileIds.length === 0 || !isUuid(revisionId) || context.audience !== 'office') return new Set()
  return caller.withClient(async (db) => {
    const revision = await db.styleRevision.findUnique({ where: { id: revisionId }, select: { style: { select: { companyId: true } } } })
    const companyId = revision?.style.companyId ?? null
    if (!revision || readsLibrary(context, companyId)) return new Set<string>()
    const kept = notAllowedFor(actorOf(context), companyId)
    const made = await makeFacts(db, [revisionId])
    const copies = await db.generatedDocument.findMany({ where: { recordType: TECH_PACK_RECORD, recordId: revisionId, kind: TECH_PACK_KIND }, select: { id: true, fileId: true, layout: true } })
    const open = (id: string): boolean => {
      const facts = made.get(id)
      return facts !== undefined && facts.suppliers === false && facts.workshops === false && facts.sections !== null && facts.sections.every((section) => !(section in kept))
    }
    const shut = new Set(copies.filter((copy) => audienceOfLayout(copy.layout) === 'INTERNAL' && !open(copy.id)).map((copy) => copy.fileId))
    if (shut.size === 0) return shut
    // A new version of it, or a mark-up of it, shows what it shows.
    const files = await db.storedFile.findMany({ where: { recordType: TECH_PACK_RECORD, recordId: revisionId }, select: { id: true, seriesId: true, sourceFileId: true } })
    for (let grown = true; grown; ) {
      const more = files.filter((file) => !shut.has(file.id) && [file.seriesId, file.sourceFileId].some((from) => from !== null && shut.has(from)))
      for (const file of more) shut.add(file.id)
      grown = more.length > 0
    }
    return new Set(fileIds.filter((id) => shut.has(id)))
  })
}
