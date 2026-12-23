import { DOCUMENT_KINDS, documentLanguages, documentStatus, type DocumentKind } from '@nexus/factory-domain/product/compliance/rules'
import { ownLabelOf } from '../../compliance/labels/own-label'
import { chosenRevision, documentFactsOf, DOCUMENT_SELECT, readDocumentFiles, REVISION_SELECT, type Reader } from './read'

/**
 * For many products at once: which signed papers (declaration, leaflet) their goods still wait for, by the very rules the compliance step
 * and the final check use for one product (documentLanguages, documentStatus over the same revision, the same label and the same files). A
 * list that says "nothing missing" asks here, so it never says so of a product the final check stops.
 *
 * `none`: no signed paper of this kind stands for the revision, in no language. `languages`: those it is still open in; a product whose
 * label names no language and that has no paper yet names none, and `none` says it all.
 */
export interface OpenPaper {
  readonly none: boolean
  readonly languages: readonly string[]
}
export const openPaperKey = (styleId: string, kind: DocumentKind): string => `${styleId}|${kind}`

export async function openPapersOf(client: Reader, styleIds: readonly string[]): Promise<ReadonlyMap<string, OpenPaper>> {
  const out = new Map<string, OpenPaper>()
  if (styleIds.length === 0) return out
  const ids = [...styleIds]
  const revisions = await client.styleRevision.findMany({ where: { styleId: { in: ids } }, select: { ...REVISION_SELECT, styleId: true }, orderBy: { revision: 'asc' } })
  const chosen = new Map(ids.map((styleId) => [styleId, chosenRevision(revisions.filter((row) => row.styleId === styleId), undefined)]))
  const labelOf = new Map<string, string>()
  for (const [styleId, row] of chosen) {
    const id = row?.labelTemplateId ?? (row ? (await ownLabelOf(client, styleId, row.id))?.id : null)
    if (id) labelOf.set(styleId, id)
  }
  const labelIds = [...new Set(labelOf.values())]
  const labels = new Map((await client.labelTemplate.findMany({ where: { id: { in: labelIds } }, select: { id: true, languages: true } })).map((row) => [row.id, row.languages]))
  const documents = await client.complianceDocument.findMany({ where: { styleId: { in: ids }, origin: 'SIGNED' }, select: DOCUMENT_SELECT, orderBy: [{ kind: 'asc' }, { language: 'asc' }, { revision: 'desc' }] })
  const files = await readDocumentFiles(client, documents.map((row) => row.id))
  for (const styleId of ids) {
    const revision = chosen.get(styleId) ?? null
    const facts = documents.filter((row) => row.styleId === styleId).map((row) => documentFactsOf(row, files))
    const expected = labels.get(labelOf.get(styleId) ?? '') ?? []
    for (const kind of DOCUMENT_KINDS) {
      const statuses = documentLanguages(kind, facts, expected).map((language) => documentStatus(kind, language, revision?.revision ?? null, facts))
      out.set(openPaperKey(styleId, kind), { none: !statuses.some((status) => status.state === 'CURRENT'), languages: statuses.filter((status) => status.state !== 'CURRENT').map((status) => status.language) })
    }
  }
  return out
}
