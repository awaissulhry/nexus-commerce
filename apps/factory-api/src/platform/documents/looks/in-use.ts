import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { AttachedLook, LooksByPaper } from '@nexus/factory-domain/documents/look/attached'
import { wordsOfDesign } from '@nexus/factory-domain/documents/look/accounts'
import { paperDesign, type PaperDesign } from '@nexus/factory-domain/documents/look/design'
import { lookFor, type LookVersion } from '@nexus/factory-domain/documents/look/in-use'
import { PAPERS } from '@nexus/factory-domain/documents/look/papers'
import type { CompanyLegal } from '@nexus/factory-domain/documents/model'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { logoBytes, logoIn, usablePicture } from '../../branding/logo'

/**
 * The looks a company's papers print with (factory-db DocumentLook; factory-domain documents/look/in-use.ts lookFor), read with
 * its legal data (../documents.ts companyLegalOf), and what a look needs beside its design: the company's colour, its logo for
 * dark grounds, the bytes of its own pictures. Read only by an office or a system caller (the table has no floor or partner
 * grant): any other prints the paper without a look, as it does without a template (platform/templates/active.ts).
 */

export type Reader = FactoryClient | CommandTx

export const LOOK_VERSION = { id: true, companyId: true, scope: true, partyId: true, revision: true, papers: true, usedAt: true, stoppedAt: true } as const satisfies Prisma.DocumentLookSelect
export type VersionRow = Prisma.DocumentLookGetPayload<{ select: typeof LOOK_VERSION }>

export const lookVersionOf = (row: VersionRow): LookVersion => ({ id: row.id, scope: row.scope, partyId: row.partyId, revision: row.revision, papers: row.papers, usedAt: row.usedAt ? toUtcIso(row.usedAt) : null, stoppedAt: row.stoppedAt ? toUtcIso(row.stoppedAt) : null })

/**
 * Which look a paper takes: the one its customer gets (null party: a paper for nobody named), now or `at` the moment it was issued
 * (a paper printed later looks as it did then), or one named (the look an invoice was issued with; null: none).
 */
export type Dress = { readonly partyId: string | null; readonly at?: Date } | { readonly lookId: string | null; readonly asIssued?: AsIssued }

/** What a paper made later takes from the day it was issued, not from today (modules/invoicing/paper-kept.ts). */
export interface AsIssued {
  readonly company: (today: CompanyLegal) => CompanyLegal
  /** Its colour and its logo files of that day; null: not kept, today's. */
  readonly branding: PaperBranding | null
}
export interface PaperBranding {
  readonly colour: string | null
  readonly logoFileId: string | null
  readonly logoDarkFileId: string | null
}

/** What the company's branding gives a paper now. */
export async function paperBrandingOf(client: Pick<Reader, 'companyBranding'>, companyId: string): Promise<PaperBranding> {
  const branding = await client.companyBranding.findUnique({ where: { id: companyId }, select: { companyId: true, accentColour: true, logoFileId: true, logoDarkFileId: true } })
  const own = branding && branding.companyId === companyId ? branding : null
  return { colour: own?.accentColour ?? null, logoFileId: own?.logoFileId ?? null, logoDarkFileId: own?.logoDarkFileId ?? null }
}

/** The looks in use of a company, now or at a moment, that may dress this customer's papers, the newest first. */
export async function usedLooks(db: Pick<Reader, 'documentLook'>, companyId: string, partyId: string | null, at?: Date): Promise<LookVersion[]> {
  const rows = await db.documentLook.findMany({
    where: {
      companyId,
      usedAt: at ? { lte: at } : { not: null },
      AND: [
        { OR: [{ stoppedAt: null }, ...(at ? [{ stoppedAt: { gt: at } }] : [])] },
        { OR: [{ scope: 'EVERYBODY' }, ...(partyId ? [{ scope: 'CUSTOMER' as const, partyId }] : [])] },
      ],
    },
    select: LOOK_VERSION,
    orderBy: [{ usedAt: 'desc' }, { revision: 'desc' }],
  })
  // Stopped after that moment: it was in use then.
  return rows.map((row) => lookVersionOf({ ...row, stoppedAt: null }))
}

/** A stored design with its shape checked; null for one no reader knows (never written by the API): the paper prints without it. */
export function designOf(value: Prisma.JsonValue): PaperDesign | null {
  const read = paperDesign.safeParse(value)
  return read.success ? read.data : null
}

/** A picture of the company's own files, for the painter: its bytes when the PDF is painted. */
const pictureReader = (caller: CommandCaller, companyId: string) => async (fileId: string): Promise<Uint8Array | null> => {
  const file = await caller.withClient((client) => usablePicture(client, companyId, fileId))
  return file ? ((await logoBytes(caller, file))?.bytes ?? null) : null
}

/** What every look of a company takes from its branding, today's or the one kept: its colour and its logo for dark grounds. */
export async function lookSurroundings(client: Pick<FactoryClient, 'companyBranding' | 'storedFile'>, caller: CommandCaller, companyId: string, kept: PaperBranding | null = null): Promise<Pick<AttachedLook, 'colour' | 'logoDark' | 'pictures'>> {
  const branding = kept ?? (await paperBrandingOf(client, companyId))
  return { colour: branding.colour, logoDark: await logoIn(client, caller, companyId, branding.logoDarkFileId), pictures: pictureReader(caller, companyId) }
}

/** The look of each paper of a company for this dress. */
export async function looksIn(client: Pick<FactoryClient, 'documentLook' | 'companyBranding' | 'storedFile'>, caller: CommandCaller, companyId: string, dress: Dress): Promise<LooksByPaper> {
  const audience = caller.factoryContext?.audience
  if (audience !== 'office' && audience !== 'system') return {}
  const chosen = new Map<string, string>()
  if ('lookId' in dress) {
    if (dress.lookId === null) return {}
    for (const paper of PAPERS) chosen.set(paper, dress.lookId)
  } else {
    const looks = await usedLooks(client, companyId, dress.partyId, dress.at)
    for (const paper of PAPERS) {
      const look = lookFor(looks, paper, dress.partyId)
      if (look) chosen.set(paper, look.id)
    }
  }
  if (chosen.size === 0) return {}
  const rows = await client.documentLook.findMany({ where: { companyId, id: { in: [...new Set(chosen.values())] } }, select: { id: true, revision: true, design: true } })
  const around = await lookSurroundings(client, caller, companyId, 'lookId' in dress ? (dress.asIssued?.branding ?? null) : null)
  const byId = new Map<string, AttachedLook>()
  for (const row of rows) {
    const design = designOf(row.design)
    if (design) byId.set(row.id, { id: row.id, revision: row.revision, design, ...around })
  }
  return Object.fromEntries(PAPERS.flatMap((paper) => (byId.has(chosen.get(paper) ?? '') ? [[paper, byId.get(chosen.get(paper)!)!]] : [])))
}

/** The words of the looks in use for a customer: an account they name was told to every Owner when they came into use, so a paper may name it too. */
export async function wordsOfLooksInUse(db: Pick<FactoryClient | CommandTx, 'documentLook'>, companyId: string, partyId: string): Promise<string[]> {
  const looks = await db.documentLook.findMany({ where: { companyId, scope: { not: 'PAPER' }, usedAt: { not: null }, stoppedAt: null, OR: [{ partyId: null }, { partyId }] }, select: { design: true } })
  return looks.flatMap((look) => {
    const design = designOf(look.design)
    return design ? wordsOfDesign(design) : []
  })
}
