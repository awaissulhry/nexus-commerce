/**
 * A person's own quick picks of the bar "Where" ("Germany", "Amazon Italy and eBay Germany"): their own rows in the table of
 * saved views, surface `ads-where`, in this business only. Reading, keeping and taking away touch no row of anybody else and
 * no other surface: that is why seeing the ads is enough for all three (permissions-manifest.ts), while the platform's own
 * address for saved views asks for the products permissions.
 */
import { z } from 'zod'
import { isAdsMarketCode, parseAdsPlaceId, type AdsPlacePick } from '@nexus/shared/ads-places'
import prisma from '../../../db.js'
import { SavedViewError, writeSavedView } from '../../saved-views/persistence.service.js'

const SURFACE = 'ads-where'
/** More than anybody can use in one bar. */
const MOST = 100

const list = (ok: (x: string) => boolean, what: string) => z.array(z.string().max(40).refine(ok, `not ${what}`)).min(1).max(200).nullable()
export const PICK_BODY = z.object({
  name: z.string().trim().min(1, 'a pick needs a name').max(80),
  choice: z.object({
    channels: list((x) => /^[a-z][a-z0-9]*$/i.test(x), 'a channel'),
    markets: list((x) => isAdsMarketCode(x.toUpperCase()), 'a market of two letters'),
    places: list((x) => parseAdsPlaceId(x) != null, 'a place like amazon-IT').default(null),
  }),
})

// (The compiler of this app is not strict, so it reads every key of a parsed object as one that may be missing.)
type Choice = AdsPlacePick['choice']
const pickOf = (row: { id: string; name: string; filters: unknown }): AdsPlacePick[] => {
  const f = PICK_BODY.shape.choice.safeParse(row.filters)
  return f.success ? [{ id: row.id, name: row.name, choice: f.data as Choice }] : []
}

export async function listPicks(userId: string): Promise<AdsPlacePick[]> {
  const rows = await prisma.savedView.findMany({ where: { userId, surface: SURFACE }, orderBy: { name: 'asc' }, select: { id: true, name: true, filters: true } })
  return rows.flatMap(pickOf)
}

export async function keepPick(userId: string, body: z.infer<typeof PICK_BODY>): Promise<AdsPlacePick> {
  if ((await prisma.savedView.count({ where: { userId, surface: SURFACE } })) >= MOST) throw new SavedViewError(`You have ${MOST} picks. Take one away first.`, 409)
  const saved = await writeSavedView(userId, null, { surface: SURFACE, name: body.name, filters: { v: 1, ...body.choice } })
  return { id: saved.id, name: saved.name, choice: body.choice as Choice }
}

export async function forgetPick(userId: string, id: string): Promise<void> {
  const gone = await prisma.savedView.deleteMany({ where: { id, userId, surface: SURFACE } })
  if (!gone.count) throw new SavedViewError('This pick is not there any more.', 404)
}
