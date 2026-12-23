import { createHash } from 'node:crypto'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor, command, type CommandCaller } from '../../../../core/command'
import type { Browser, Harness } from '../../../auth/sessions/testing/harness'
import { inTenant, partnerWorld, signIn, type PartnerWorld, type Person } from '../../../search/partner/testing/world'
import { ensureThread, writeMessage, type MessageInput } from '../../threads'

/**
 * owr-s1-3: the world of the chat's PG tests (search, mentions, voice, profiles, "For the floor", the walls) — the partner world
 * (every seed in one namespace, real portal sign-ins by e-mail code, the partner role's row-level security) plus:
 *
 *   customer B   P3 (SEED-C2, a customer) with a portal buyer of its own, so every brand-wall line has someone to drive it
 *   office       callers with made-up grants: the owner (every chat right), sales (threads.groups.manageOwn; limited to P3 when
 *                `salesB`), a Factory designer with orders.view.own (on one order only), and an office person with no order right
 *
 * Office reads and writes are called as the services' callers (`callerFor`: the office scope, real row-level security of the runtime
 * login); portal ones through the real routes of a signed-in browser. Every name is made up; every address is example.com.
 */

export interface S3World extends PartnerWorld {
  readonly p3: string
  readonly p3Buyer: Person
  /** P1's portal Designer (customer-designer + can comment): no price grain — a priced file is locked for it. */
  readonly p1Designer: Person
  readonly office: { readonly owner: string; readonly sales: string; readonly salesB: string; readonly designer: string; readonly nobody: string }
}

/** The office rights the chat's office people hold (each test's grants pick from them). */
export const OFFICE_READ: Permission[] = ['home.view', 'threads.read', 'threads.post', 'files.read', 'files.upload', 'parties.view'] as Permission[]
export const ORDERS: Permission[] = ['orders.view', 'orders.manage', 'sales.inquiries.view'] as Permission[]
export const OWNER: Permission[] = [...OFFICE_READ, ...ORDERS, 'files.manage', 'workorders.view', 'money.price', 'threads.groups.manage', 'threads.groups.manageOwn', 'threads.erased.read', 'sales.measurements.view'] as Permission[]
export const SALES: Permission[] = [...OFFICE_READ, ...ORDERS, 'files.manage', 'threads.groups.manageOwn'] as Permission[]
export const DESIGNER: Permission[] = [...OFFICE_READ, 'orders.view.own'] as Permission[]

export const everywhere = (permissions: readonly Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
export const onlyParty = (permissions: readonly Permission[], partyId: string): Grant => ({ permissions, companies: 'all', sites: 'all', parties: [partyId] })

/** An office caller of the world (its grants as given). */
export function officeAs(h: Harness, world: Pick<S3World, 'tenantId'>, actorId: string, ...grants: Grant[]): CommandCaller {
  return callerFor(h.database, { audience: 'office', tenantId: world.tenantId, actorId, grants, requestId: newId() })
}

type Json = Record<string, any>
export const adminOf = (h: Harness) => async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]

/** Rows written with the database's rules off (replica): what the reads read. */
export async function planted(h: Harness, rows: readonly { readonly sql: string; readonly values: unknown[] }[]): Promise<void> {
  await h.db.admin.query('BEGIN')
  try {
    await h.db.admin.query("SET LOCAL session_replication_role = 'replica'")
    for (const row of rows) await h.db.admin.query(row.sql, row.values)
    await h.db.admin.query('COMMIT')
  } catch (error) {
    await h.db.admin.query('ROLLBACK')
    throw error
  }
}

/** The partner world, customer B's portal buyer and the office people (see the file's head). */
export async function s3World(h: Harness, namespace: string): Promise<S3World> {
  const base = await partnerWorld(h, namespace)
  const p3 = (await adminOf(h)<{ id: string }>(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND code = 'SEED-C2'`, [base.tenantId]))[0]!.id
  const p3Buyer: Person = { id: newId(), email: `buyer.b.${namespace}@example.com`, name: 'Bea Buyer' }
  const p1Designer: Person = { id: newId(), email: `designer.a.${namespace}@example.com`, name: 'Dina Designer' }
  const office = { owner: newId(), sales: newId(), salesB: newId(), designer: newId(), nobody: newId() }
  const now = h.clock.now()
  await inTenant(h, base, async (client) => {
    await client.user.create({ data: { id: p3Buyer.id, email: p3Buyer.email, displayName: p3Buyer.name, status: 'ACTIVE', audience: 'PARTNER', partyId: p3, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    const roles = new Map((await client.role.findMany({ where: { audience: 'PARTNER' }, select: { id: true, key: true } })).map((role) => [role.key, role.id]))
    for (const key of ['customer-buyer', 'partner-comment']) {
      await client.roleAssignment.create({ data: { id: newId(), userId: p3Buyer.id, roleId: roles.get(key)!, allCompanies: true, partyIds: [p3], validFrom: new Date(now.getTime() - 60_000) }, select: { id: true } })
    }
    // owr-s1-22: the partner world's P1 buyer holds 'customer-buyer' + 'partner-comment' only; a REAL buyer gets every capability by
    // default (partner-templates.ts MAIN_ROLES.CUSTOMER.buyer byDefault: ALL), so here it also gets "Can upload" (portal.upload) —
    // without it every portal file and voice case was refused NO_UPLOAD. voice.pg keeps the refusal proven (the right ended → 403).
    await client.roleAssignment.create({ data: { id: newId(), userId: base.people.buyer.id, roleId: roles.get('partner-upload')!, allCompanies: true, partyIds: [base.p1], validFrom: new Date(now.getTime() - 60_000) }, select: { id: true } })
    await client.user.create({ data: { id: p1Designer.id, email: p1Designer.email, displayName: p1Designer.name, status: 'ACTIVE', audience: 'PARTNER', partyId: base.p1, partnerKind: 'CUSTOMER', locale: 'en' }, select: { id: true } })
    for (const key of ['customer-designer', 'partner-comment']) {
      await client.roleAssignment.create({ data: { id: newId(), userId: p1Designer.id, roleId: roles.get(key)!, allCompanies: true, partyIds: [base.p1], validFrom: new Date(now.getTime() - 60_000) }, select: { id: true } })
    }
    const names: Record<keyof typeof office, string> = { owner: 'Olga Owner', sales: 'Sara Sales', salesB: 'Bruno Sales', designer: 'Dario Designer', nobody: 'Nina Nobody' }
    for (const [key, id] of Object.entries(office) as [keyof typeof office, string][]) {
      // owr-s1-22: an own prefix — the partner world runs every seed file, and seed/auth.ts already makes `owner.<namespace>@example.com`
      // (User_tenantId_email_key): with the bare key the world never set up and every case of its files was SKIPPED.
      await client.user.create({ data: { id, email: `s3.${key.toLowerCase()}.${namespace}@example.com`, displayName: names[key], status: 'ACTIVE', audience: 'OFFICE', locale: 'en', /* here for a year: messages of before today can be new to them */ createdAt: new Date(Date.now() - 365 * 86_400_000) }, select: { id: true } })
    }
    // Their roles as the database holds them (the bell and the mention checks read the live roles: personReads): the owner, sales,
    // sales limited to customer B, the Factory designer; Nina Nobody holds none.
    const officeRoles = new Map((await client.role.findMany({ where: { audience: 'OFFICE', key: { in: ['owner', 'sales', 'designer'] } }, select: { id: true, key: true } })).map((role) => [role.key, role.id]))
    for (const [userId, key, partyIds] of [
      [office.owner, 'owner', []],
      [office.sales, 'sales', []],
      [office.salesB, 'sales', [p3]],
      [office.designer, 'designer', []],
    ] as const) {
      await client.roleAssignment.create({ data: { id: newId(), userId, roleId: officeRoles.get(key)!, allCompanies: true, partyIds: [...partyIds], validFrom: new Date(now.getTime() - 60_000) }, select: { id: true } })
    }
  })
  await adminOf(h)(
    `INSERT INTO "PortalSettings" (id, "tenantId", "partyId", "portalOn", "createdAt", "updatedAt") VALUES ($1, $2, $1, true, now(), now())
     ON CONFLICT (id) DO UPDATE SET "portalOn" = true`,
    [p3, base.tenantId],
  )
  // owr-s1-22: the harness's file store at test rates, as modules/production/testing/urgency-world.ts does. The seeded R2 account
  // keeps the production burst of 10; voice.pg stores and presigns more than that in its first minute, so its last ALLOWED small
  // preview answered 503 "The file store is not available right now" (every refusal before it never reaches the store).
  await adminOf(h)(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [base.tenantId])
  return { ...base, p3, p3Buyer, p1Designer, office }
}

/** Signs a world's person in on the portal. */
export const portalAs = (h: Harness, world: S3World, who: Person): Promise<Browser> => signIn(h, world, who)

/** A message written as the office or the email step writes it (the threads seam), in the system's own command. */
export async function written(h: Harness, world: S3World, record: { readonly type: string; readonly id: string }, input: Partial<MessageInput> & { readonly bodyText: string; readonly authorId?: string | null }): Promise<{ messageId: string; threadId: string }> {
  const caller = officeAs(h, world, input.authorId ?? world.officeId, everywhere(OWNER))
  const { result } = await command(caller, { name: 's3.test.write', input: { record, body: input.bodyText, at: newId() } }, async (tools) => {
    const { thread } = await ensureThread(tools, record, null)
    const message = await writeMessage(tools, thread, {
      direction: input.direction ?? 'INTERNAL_NOTE',
      channel: input.channel ?? 'APP',
      author: input.author ?? { kind: 'USER', id: input.authorId ?? world.officeId, name: 'Olga Owner' },
      bodyText: input.bodyText,
      ...(input.attachments ? { attachments: input.attachments } : {}),
      ...(input.forFloor ? { forFloor: true } : {}),
      ...(input.amount ? { amount: input.amount } : {}),
      ...(input.at ? { at: input.at } : {}),
    })
    return { messageId: message.id, threadId: thread.id }
  })
  return result
}

/** A portal post written as the portal writes it (INBOUND, PORTAL, PARTY, no author id) — with its audit row naming who posted it. */
export async function postedByPortal(h: Harness, world: S3World, threadId: string, partyId: string, person: Person, bodyText: string, attachments: readonly string[] = []): Promise<string> {
  const id = newId()
  await planted(h, [
    {
      sql: `INSERT INTO "Message" (id, "tenantId", "threadId", "partyId", direction, audience, channel, "authorKind", "authorName", "bodyText", "attachmentFileIds", at, "createdAt")
            VALUES ($1, $2, $3, $4, 'INBOUND', 'PARTNER', 'PORTAL', 'PARTY', $5, $6, $7::uuid[], now(), now())`,
      values: [id, world.tenantId, threadId, partyId, person.name, bodyText, attachments],
    },
    {
      sql: `INSERT INTO "AuditLog" (id, "tenantId", "partyId", audience, "actorId", action, "recordType", "recordId", at, "requestId") VALUES ($1, $2, $3, 'PARTNER', $4, 'portal.postMessage', 'Message', $5, now(), $6)`,
      values: [newId(), world.tenantId, partyId, person.id, id, `s3-${id}`],
    },
  ])
  return id
}

/** An AVAILABLE file of a record (kind, sharing, priced), written straight into the table, with no bytes in the store; a picture gets a small preview's key. */
export async function fileOf(
  h: Harness,
  world: S3World,
  record: { readonly type: string; readonly id: string },
  options: { readonly kind?: 'PHOTO' | 'DOCUMENT' | 'ATTACHMENT' | 'AUDIO'; readonly partyId?: string | null; readonly priced?: boolean; readonly name?: string; readonly contentType?: string; readonly companyId?: string | null } = {},
): Promise<string> {
  const id = newId()
  const kind = options.kind ?? 'DOCUMENT'
  const contentType = options.contentType ?? (kind === 'PHOTO' ? 'image/jpeg' : kind === 'AUDIO' ? 'audio/webm' : 'application/pdf')
  const store = (await adminOf(h)<{ id: string }>(`SELECT id FROM "IntegrationAccount" WHERE "tenantId" = $1 AND provider = 'R2' ORDER BY id LIMIT 1`, [world.tenantId]))[0]!.id
  const key = `t/${world.tenantId}/c/${world.companyA}/2026/${newId()}`
  await planted(h, [
    {
      sql: `INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, "originalName", "contentType", "sizeBytes", sha256,
              "storeAccountId", "storageKey", status, visibility, "partyId", "availableAt", priced, "thumbnailKey", "exifStrippedAt", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6::"FileKind", $7, $8, 100, $9, $10, $11, 'AVAILABLE', $12::"FileAudience"[], $13, now(), $14, $15::text, CASE WHEN $15::text IS NULL THEN NULL ELSE now() END, now(), now())`,
      values: [
        id,
        world.tenantId,
        options.companyId === undefined ? world.companyA : options.companyId,
        record.type,
        record.id,
        kind,
        options.name ?? `Made-up ${id.slice(-4)}.${kind === 'PHOTO' ? 'jpg' : kind === 'AUDIO' ? 'webm' : 'pdf'}`,
        contentType,
        createHash('sha256').update(id).digest('hex'),
        store,
        key,
        options.partyId ? ['OFFICE', 'PARTNER'] : ['OFFICE'],
        options.partyId ?? null,
        options.priced === true,
        kind === 'PHOTO' ? `${key}-stripped` : null,
      ],
    },
  ])
  return id
}

/** A chat group of a party with its open members (the API's rows, planted). */
export async function groupOf(h: Harness, world: S3World, partyId: string, name: string, madeBy: string, members: readonly string[]): Promise<string> {
  const id = newId()
  await planted(h, [
    { sql: `INSERT INTO "ChatGroup" (id, "tenantId", "partyId", name, tone, icon, "createdById", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 'blue', 'users', $5, now(), now())`, values: [id, world.tenantId, partyId, name, madeBy] },
    ...[madeBy, ...members].filter((user, index, all) => all.indexOf(user) === index).map((userId) => ({
      sql: `INSERT INTO "ChatGroupMember" (id, "tenantId", "groupId", "partyId", "userId", "addedById", "addedAt") VALUES ($1, $2, $3, $4, $5, $6, now())`,
      values: [newId(), world.tenantId, id, partyId, userId, madeBy],
    })),
  ])
  return id
}

/** "Delete for everyone" (MessageErasure) and "Delete for me" (MessageHide) marks, planted. */
export async function erased(h: Harness, world: S3World, threadId: string, messageId: string, partyId: string | null, byId: string): Promise<void> {
  await planted(h, [{ sql: `INSERT INTO "MessageErasure" (id, "tenantId", "threadId", "messageId", "partyId", "byId", at) VALUES ($1, $2, $3, $4, $5, $6, now())`, values: [newId(), world.tenantId, threadId, messageId, partyId, byId] }])
}
export async function hiddenFor(h: Harness, world: S3World, threadId: string, messageId: string, userId: string, partyId: string | null): Promise<void> {
  await planted(h, [{ sql: `INSERT INTO "MessageHide" (id, "tenantId", "threadId", "messageId", "userId", "partyId", at) VALUES ($1, $2, $3, $4, $5, $6, now())`, values: [newId(), world.tenantId, threadId, messageId, userId, partyId] }])
}

/** A RecordFollower (an office person on an order), an OrderPortalPerson, and the owner's pool row of a customer — planted. */
export async function onOrder(h: Harness, world: S3World, recordType: 'SalesOrder' | 'PortalOrderRequest', recordId: string, userId: string): Promise<void> {
  await planted(h, [{ sql: `INSERT INTO "RecordFollower" (id, "tenantId", "recordType", "recordId", "userId", reason) VALUES ($1, $2, $3, $4, $5, 'ADDED')`, values: [newId(), world.tenantId, recordType, recordId, userId] }])
}
export async function portalOnOrder(h: Harness, world: S3World, recordType: 'SalesOrder' | 'PortalOrderRequest', recordId: string, partyId: string, userId: string): Promise<void> {
  await planted(h, [{ sql: `INSERT INTO "OrderPortalPerson" (id, "tenantId", "recordType", "recordId", "partyId", "userId", "addedById", "addedAt") VALUES ($1, $2, $3, $4, $5, $6, $6, now())`, values: [newId(), world.tenantId, recordType, recordId, partyId, userId] }])
}
export async function pooled(h: Harness, world: S3World, partyId: string, userId: string): Promise<void> {
  await planted(h, [{ sql: `INSERT INTO "PartyOfficePerson" (id, "tenantId", "companyId", "partyId", "userId", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, now(), now())`, values: [newId(), world.tenantId, world.companyA, partyId, userId] }])
}

/** The id of a record of the world by its number. */
export async function idOf(h: Harness, world: S3World, table: string, number: string): Promise<string> {
  return (await adminOf(h)<{ id: string }>(`SELECT id FROM "${table}" WHERE "tenantId" = $1 AND number = $2`, [world.tenantId, number]))[0]!.id
}

/** Every key of an answer, at any depth (the money and length walls: no `amount`, no `durationSeconds`). */
export function keysOf(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysOf(item, out)
  else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) {
    out.add(key)
    keysOf(inner, out)
  }
  return out
}
