/**
 * IB-6 — names for the people inbound rows store by id (receipts `receivedBy`, attachments `uploadedBy`, problems
 * `reportedBy`). One read per answer. A value that is not a known user id (an old label, "system", a deleted user) has
 * no entry: the caller sends null, never an invented name. The name is the display name, else the e-mail (as History
 * and Quality check › Decided show people).
 */
import prisma from '../../db.js'

export async function userNames(ids: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = Array.from(new Set(ids.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)))
  if (!wanted.length) return new Map()
  const users = await prisma.userProfile.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true, email: true } })
  const out = new Map<string, string>()
  for (const u of users) {
    const name = u.displayName?.trim() || u.email?.trim()
    if (name) out.set(u.id, name)
  }
  return out
}
