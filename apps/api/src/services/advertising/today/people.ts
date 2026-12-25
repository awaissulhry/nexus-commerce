/** Names of the persons behind "user:<id>" (or a bare id), read once for a list. Nobody known: null, never a guess. */
import prisma from '../../../db.js'

const idOf = (actor: string | null | undefined): string | null => { const id = actor?.startsWith('user:') ? actor.slice(5) : actor; return id && !/^(operator|system|automation|anonymous|console|cron|request)/.test(id) ? id.split(':')[0]! : null }
export async function peopleOf(actors: Iterable<string | null | undefined>): Promise<(actor: string | null | undefined) => string | null> {
  const ids = [...new Set([...actors].map(idOf).filter((x): x is string => !!x))]
  const rows = ids.length ? await prisma.userProfile.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, email: true } }) : [], names = new Map(rows.map((r) => [r.id, r.displayName?.trim() || r.email || null]))
  return (actor) => names.get(idOf(actor) ?? '') ?? null
}
