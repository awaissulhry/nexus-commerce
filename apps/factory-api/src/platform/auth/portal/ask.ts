import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PRE_SESSION_ACTOR_ID } from '../sessions/office-auth'
import { assertCsrf } from '../sessions/cookies'
import { tokenHash } from '../sessions/secrets'
import { portalOf } from './service'
import { emailOf, subjectOf, type StartBody } from './sign-in'
import { partnerByEmail, partyOf, partyOfCompany, portalCompany } from './store'

/**
 * "Ask for a new link" (POST /portal/signin/ask {tenant, company?, email}): a person who lost their password while no mail can go, or
 * whose link is old. ALWAYS the same answer, at once; the work runs after it, so neither its words nor its time tell whether the
 * address has a login. A person who was invited or signs in here is marked as asking (an open REQUESTED PasswordReset row, 7 days, whose
 * token is nobody's: it opens nothing) and whoever looks after them hears it by the bell (partners/notices.ts); once an hour at most. For a
 * paused or taken-away login nothing happens: the office closed it on purpose.
 */

export const ASK_ANSWER = { status: 'asked' as const }
const ASK_TTL_MS = 7 * 24 * 60 * 60_000
const ASK_GAP_MS = 60 * 60_000

class AskedAlready extends Error {}

export async function askForLink(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, body: StartBody): Promise<typeof ASK_ANSWER> {
  const p = portalOf(app)
  assertCsrf(request)
  const email = emailOf(body.email)
  await p.guard.check(request, reply, 'portal.signin.ask', { subject: subjectOf(body.tenant, email), proof: body.proof })
  p.auth.afterAnswer(async () => {
    const tenant = await p.auth.inPlatform((client) => client.tenant.findUnique({ where: { slug: body.tenant.toLowerCase() }, select: { id: true, status: true } }))
    if (tenant?.status !== 'ACTIVE') return
    const found = await p.auth.inTenant(tenant.id, PRE_SESSION_ACTOR_ID, async (client) => {
      const company = await portalCompany(client, body.company)
      const person = company ? await partnerByEmail(client, tenant.id, email) : null
      const party = person ? await partyOf(client, person.partyId) : null
      if (!company || !person || !party || !partyOfCompany(party, company.id)) return null
      if ((person.status !== 'ACTIVE' && person.status !== 'INVITED') || party.status === 'BLOCKED' || party.status === 'ARCHIVED') return null
      return { company, person }
    })
    if (!found) return
    const { company, person } = found
    try {
      await p.auth.command(p.auth.contextFor(request, tenant.id, person.id), { name: 'portal.linkAsked', input: { companyId: company.id } }, async ({ tx, now, audit, emit }) => {
        await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${person.id}::uuid FOR UPDATE`
        const asks = { userId: person.id, kind: 'REQUESTED' as const, usedAt: null }
        if ((await tx.passwordReset.count({ where: { ...asks, createdAt: { gt: new Date(now.getTime() - ASK_GAP_MS) } } })) > 0) throw new AskedAlready()
        await tx.passwordReset.updateMany({ where: asks, data: { usedAt: now } })
        const id = newId()
        const expiresAt = new Date(now.getTime() + ASK_TTL_MS)
        await tx.passwordReset.create({ data: { id, userId: person.id, tokenHash: tokenHash(randomBytes(32).toString('base64url')), kind: 'REQUESTED', createdAt: now, expiresAt }, select: { id: true } })
        audit({ recordType: 'PasswordReset', recordId: id, companyId: company.id, after: { kind: 'REQUESTED', expiresAt: toUtcIso(expiresAt) } })
        emit({ type: 'partner_user.link_asked', subject: person.id, companyId: company.id, payload: { userId: person.id, partyId: person.partyId } })
        return null
      })
    } catch (error) {
      if (!(error instanceof AskedAlready)) throw error
    }
  }, request.log)
  return ASK_ANSWER
}
