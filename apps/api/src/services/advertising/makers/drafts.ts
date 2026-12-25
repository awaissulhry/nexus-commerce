/**
 * The drafts of the makers of campaigns ("Go on where you stopped"): a form that is not finished, of the person who writes
 * it, in this business. They are that person's own rows in the table of saved views (surface `ads-maker-draft`), as the
 * quick picks of the bar "Where" are. Nothing here is sent to a shop: a draft becomes campaigns only by the start of its
 * maker, which reads the form again and checks it as if it had never been a draft.
 */
import { z } from 'zod'
import { ADS_MAKERS, isAdsMaker, type AdsMakerDraft } from '@nexus/shared/ads-makers'
import prisma from '../../../db.js'
import { SavedViewError } from '../../saved-views/persistence.service.js'

const SURFACE = 'ads-maker-draft'
/** More than anybody goes on with; the oldest makes room, so a new form is never refused. */
const MOST = 40
/** A form with 1,000 keywords is about 100 KB. */
const MOST_CHARS = 600_000

export const DRAFT_BODY = z.object({
  /** The draft it goes on with. Absent: a new one. */
  id: z.string().max(60).optional(),
  maker: z.enum(ADS_MAKERS),
  title: z.string().trim().max(200),
  market: z.string().trim().max(12).nullable().default(null),
  step: z.string().trim().max(120).default(''),
  body: z.record(z.string(), z.unknown()),
})
export type DraftBody = z.infer<typeof DRAFT_BODY>

interface Kept { v: 1; maker: string; title: string; market: string | null; step: string; body?: unknown }
const SELECT = { id: true, filters: true, updatedAt: true } as const
const draftOf = (row: { id: string; filters: unknown; updatedAt: Date }, whole: boolean): AdsMakerDraft[] => {
  const k = row.filters as Partial<Kept> | null
  if (!k || !isAdsMaker(k.maker)) return []
  const start = (k.body as { made?: { startId?: unknown } | null } | undefined)?.made?.startId
  return [{ id: row.id, maker: k.maker, title: k.title ?? '', market: k.market ?? null, step: k.step ?? '', savedAt: row.updatedAt.toISOString(), ...(typeof start === 'string' ? { startId: start } : {}), ...(whole ? { body: k.body ?? {} } : {}) }]
}

export async function listDrafts(userId: string): Promise<AdsMakerDraft[]> {
  const rows = await prisma.savedView.findMany({ where: { userId, surface: SURFACE }, orderBy: { updatedAt: 'desc' }, take: MOST, select: SELECT })
  return rows.flatMap((r) => draftOf(r, false))
}

export async function oneDraft(userId: string, id: string): Promise<AdsMakerDraft> {
  const row = await prisma.savedView.findFirst({ where: { id, userId, surface: SURFACE }, select: SELECT })
  const draft = row && draftOf(row, true)[0]
  if (!draft) throw new SavedViewError('This draft is not there any more.', 404)
  return draft
}

export async function keepDraft(userId: string, d: DraftBody): Promise<AdsMakerDraft> {
  const filters = { v: 1, maker: d.maker, title: d.title, market: d.market ?? null, step: d.step ?? '', body: d.body } satisfies Kept
  if (JSON.stringify(filters).length > MOST_CHARS) throw new SavedViewError('This form is too long to keep as a draft. Your page still has it.', 413)
  if (d.id) {
    // Its own row only: a draft that was deleted in another tab comes back as a new one, never as somebody else's.
    const own = await prisma.savedView.findFirst({ where: { id: d.id, userId, surface: SURFACE }, select: { id: true } })
    if (own) {
      const row = await prisma.savedView.update({ where: { id: own.id }, data: { filters: filters as object }, select: SELECT })
      return draftOf(row, false)[0]!
    }
  }
  const before = await prisma.savedView.findMany({ where: { userId, surface: SURFACE }, orderBy: { updatedAt: 'desc' }, skip: MOST - 1, select: { id: true } })
  if (before.length) await prisma.savedView.deleteMany({ where: { id: { in: before.map((b) => b.id) }, userId, surface: SURFACE } })
  // The name of a saved view is unique for a person, a draft's title is not: the row is named after the moment it began.
  const row = await prisma.savedView.create({ data: { userId, surface: SURFACE, name: `${d.maker} ${crypto.randomUUID()}`, filters: filters as object }, select: SELECT })
  return draftOf(row, false)[0]!
}

/** Gone already is as good as taken away: a start clears its draft, and a second tab may have done it. */
export async function forgetDraft(userId: string, id: string): Promise<void> {
  await prisma.savedView.deleteMany({ where: { id, userId, surface: SURFACE } })
}
