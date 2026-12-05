import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OWNER_TEMPLATE } from '@nexus/factory-domain/auth/roles/custom'
import { COMMAND_SETTINGS } from '../../../core/command'
import { INVITATION_TTL_MS } from '../../auth/invitations/invitations'
import { addRole, addTenant, addUser, Browser, startHarness, WEB_ORIGIN, type Harness } from '../../auth/sessions/testing/harness'
import { FirstCompanyError, makeFirstCompany, newOwnerLink, type FirstCompany, type FirstCompanyInput } from './first-company'

/**
 * owr-b-93 (no-stops S11): the first Owner's link lapsed unused → `first-company --new-owner-link` makes a new one. Only
 * while the business's one person is its first Owner and never signed in. Made-up names and example.com only.
 * Run with `node scripts/factory/run-pg-tests.mjs platform/admin/first-company`.
 */

type Row = Record<string, any>
const PASSWORD = 'amber-meadow-compass-38'
const INPUT: FirstCompanyInput = {
  slug: 'bright-stitch',
  name: 'Bright Stitch',
  companyCode: 'bright',
  legalName: 'Bright Stitch S.r.l.',
  ownerEmail: 'owner@example.com',
  ownerName: 'Bea Owner',
  webOrigin: WEB_ORIGIN,
}

let h: Harness
let made: FirstCompany
const admin = async (text: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(text, values)).rows as Row[]
const settings = () => ({ ...COMMAND_SETTINGS, clock: h.clock })
const tokenOf = (link: string) => decodeURIComponent(link.split('#token=')[1]!)
async function accept(link: string, password = PASSWORD) {
  const guest = new Browser(h.app)
  await guest.get('/auth/csrf')
  return guest.post('/auth/invitations/accept', { token: tokenOf(link), password })
}

beforeAll(async () => {
  h = await startHarness('owner_link')
  made = await makeFirstCompany(h.database, INPUT, settings())
}, 120_000)

afterAll(async () => {
  await h?.close()
})

describe('a new link for an Owner whose first link lapsed', () => {
  it('the first link no longer works after 72 hours', async () => {
    h.clock.advance(INVITATION_TTL_MS + 60_000)
    expect((await accept(made.link)).status).toBe(404)
  })

  it('makes a new 72-hour link, revokes the old one, as one audited command of the Owner', async () => {
    const before = h.clock.now().getTime()
    const fresh = await newOwnerLink(h.database, { slug: ` ${INPUT.slug} `, webOrigin: WEB_ORIGIN }, settings())
    expect(fresh).toMatchObject({ tenantId: made.tenantId, ownerId: made.ownerId, invitationsRevoked: 1 })
    expect(Date.parse(fresh.invitationExpiresAt)).toBe(before + INVITATION_TTL_MS)
    expect(fresh.link).toMatch(new RegExp(`^${WEB_ORIGIN}/accept-invitation#token=${made.tenantId}\\.${made.ownerId}\\.[A-Za-z0-9_-]+$`))
    expect(fresh.link).not.toBe(made.link)

    const invitations = await admin(`SELECT "userId", "invitedById", "acceptedAt", "revokedAt" IS NOT NULL AS revoked FROM "Invitation" ORDER BY "createdAt"`)
    expect(invitations).toEqual([
      { userId: made.ownerId, invitedById: null, acceptedAt: null, revoked: true },
      { userId: made.ownerId, invitedById: null, acceptedAt: null, revoked: false },
    ])
    const audit = await admin(`SELECT "recordType", "actorId", after FROM "AuditLog" WHERE action = 'org.firstCompany.ownerLink'`)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ recordType: 'Invitation', actorId: made.ownerId, after: { userId: made.ownerId, email: 'owner@example.com', invitationsRevoked: 1 } })
    // The link is a secret: never in the audit row.
    expect(JSON.stringify(audit[0])).not.toContain(tokenOf(fresh.link))

    expect((await accept(made.link)).status).toBe(404)
    const accepted = await accept(fresh.link)
    expect(accepted.status).toBe(200)
    expect(accepted.body).toMatchObject({ status: 'signed_in', mfa: { required: true, satisfied: false } })
    expect(await admin(`SELECT status::text FROM "User" WHERE id = $1`, [made.ownerId])).toEqual([{ status: 'ACTIVE' }])
  })

  it('refuses once the Owner has signed in: Forgot password and Admin › Users are the doors then', async () => {
    await expect(newOwnerLink(h.database, { slug: INPUT.slug, webOrigin: WEB_ORIGIN }, settings())).rejects.toThrow(
      new FirstCompanyError('The Owner of bright-stitch has signed in already (active): this command makes a link only for an Owner who never signed in. Nothing was changed.'),
    )
    expect(await admin(`SELECT count(*)::int AS n FROM "Invitation"`)).toEqual([{ n: 2 }])
  })
})

describe('refusals', () => {
  it('names a bad slug or origin before it reads the database, and an unknown business', async () => {
    await expect(newOwnerLink(h.database, { slug: 'Not A Slug', webOrigin: 'https://factory.example.com/path' })).rejects.toThrow(/^No new Owner link: slug: .*; web origin: /)
    await expect(newOwnerLink(h.database, { slug: 'no-such-business', webOrigin: WEB_ORIGIN })).rejects.toThrow(/No business no-such-business on this database/)
  })

  it('never for a business with more than one person, nor for one person who is not its first Owner', async () => {
    const two = await addTenant(h, 'two-people')
    await addUser(h, two, { email: 'first@example.com', status: 'INVITED', role: OWNER_TEMPLATE })
    await addUser(h, two, { email: 'second@example.com', status: 'INVITED' })
    await expect(newOwnerLink(h.database, { slug: 'two-people', webOrigin: WEB_ORIGIN }, settings())).rejects.toThrow(/has more than one person: an Admin invites again/)

    const notOwner = await addTenant(h, 'not-owner')
    const person = await addUser(h, notOwner, { email: 'clerk@example.com', status: 'INVITED' })
    await addRole(h, notOwner, person.id, 'sales')
    await expect(newOwnerLink(h.database, { slug: 'not-owner', webOrigin: WEB_ORIGIN }, settings())).rejects.toThrow(/is not its first Owner: nothing was changed/)
    expect(await admin(`SELECT count(*)::int AS n FROM "Invitation" WHERE "userId" = $1`, [person.id])).toEqual([{ n: 0 }])
  })
})
