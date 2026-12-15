/**
 * FB-21 — the display name of who did something on an FBA send. The FBA rows keep an actor as text: a user id
 * (`confirmedBy`) or the e-mail of the session (`packedBy`, `uploadedBy`, `decidedBy`), or a system word ('auto',
 * 'fba-labels'). One read per answer. Only a display name is ever returned: no name (or one that is itself an e-mail), an
 * unknown actor or a system word has no entry, and the caller answers null — never an e-mail or a login.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'

export async function personNames(db: Prisma.TransactionClient | typeof prisma, actors: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(actors.filter((a): a is string => typeof a === 'string' && a.trim() !== ''))]
  const out = new Map<string, string>()
  if (!wanted.length) return out
  const users = await db.userProfile.findMany({ where: { OR: [{ id: { in: wanted } }, { email: { in: wanted } }] }, select: { id: true, email: true, displayName: true } })
  for (const user of users) {
    const name = user.displayName?.trim()
    if (!name || name.includes('@')) continue
    out.set(user.id, name)
    if (user.email) out.set(user.email, name)
  }
  return out
}
