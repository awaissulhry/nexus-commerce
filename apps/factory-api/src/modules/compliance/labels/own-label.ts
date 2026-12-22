import type { Prisma } from '@nexus/factory-db'
import type { Reader } from './store'

/**
 * The garment label of a product whose revision was released without one. A released revision is frozen, and a work order freezes what its
 * revision names, so neither ever gets the label afterwards; the garments still need one. They use the newest ACTIVE label made for the
 * product AFTER that revision was released ("Make the standard label", or one made by hand): somebody made it knowing that revision. An
 * older label is never taken by itself, as the fibres it names may be another revision's. (A fibre and care label is not a garment label.)
 */
const OWN_LABEL = { id: true, code: true, revision: true, status: true } as const satisfies Prisma.LabelTemplateSelect
export type OwnLabel = Prisma.LabelTemplateGetPayload<{ select: typeof OWN_LABEL }>

export async function ownLabelOf(db: Reader, styleId: string, styleRevisionId: string | null): Promise<OwnLabel | null> {
  const revision = styleRevisionId === null ? null : await db.styleRevision.findUnique({ where: { id: styleRevisionId }, select: { labelTemplateId: true, releasedAt: true } })
  if (!revision?.releasedAt || revision.labelTemplateId !== null) return null
  return db.labelTemplate.findFirst({ where: { styleId, status: 'ACTIVE', kind: 'PPE_GARMENT', createdAt: { gt: revision.releasedAt } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: OWN_LABEL })
}

/** A started work order as its labels read it: its frozen label, else its product's own. */
export async function withOwnLabel<Header extends { readonly styleId: string; readonly styleRevisionId: string | null; readonly labelTemplateId: string | null; readonly releasedAt: Date | null }>(db: Reader, header: Header | null): Promise<Header | null> {
  if (!header || header.labelTemplateId !== null || header.releasedAt === null) return header
  const own = await ownLabelOf(db, header.styleId, header.styleRevisionId)
  return own ? { ...header, labelTemplateId: own.id } : header
}
