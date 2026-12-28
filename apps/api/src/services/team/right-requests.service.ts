/**
 * "Ask for this right": a person stands before a page their role does not open, presses one button, and the owners of the business
 * get a message with one Yes.
 *
 *   lookAtRight   what the closed page says: the role, whom to ask, asked already or not.
 *   askForRight   tells the owners of this business (bell and mail): they alone may give a right in it. Asked twice in a week is
 *                 asked once, and one person asks at most 5 times a day.
 *   readRequest   the owner's page: who, which page, and exactly what the Yes opens.
 *   answerRequest the owner's Yes or No. Only an owner may, as every change of the team (workspace.service.ts).
 *
 * WHAT A YES GIVES: the page, and the right to READ what stands on it — never to change anything, never money. It lands in a role
 * of this one person ("Extra rights: …"), beside the role they have, so nobody else's rights move and an owner takes it back in
 * Settings › Team. A right not on the list below cannot be asked for here.
 */
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { PAGES as P, FEATURES as F } from '@nexus/shared/permissions'
import { WorkspaceError } from '../../lib/workspace-context.js'
import { sendEmail } from '../email/transport.js'
import type { createWorkspaceService } from '../workspace.service.js'
import { EXTRA_ROLE, roleNamesOf } from './role-summary.js'

/** What can be asked for: the right a page asks (web: lib/auth/nav-permissions.ts) → what its Yes gives. */
export const ASKABLE: Record<string, readonly string[]> = {
  [P.dashboard]: [P.dashboard], [P.products]: [P.products, F.productsView], [P.listings]: [P.listings, F.listingsView], [P.orders]: [P.orders, F.ordersView], [P.messages]: [P.messages, F.messagesView],
  [P.fulfillment]: [P.fulfillment, F.inventoryView, F.returnsView, F.poView, F.suppliersView, F.replenishmentView], [P.pricing]: [P.pricing, F.pricingView], [P.insights]: [P.insights, F.insightsView, F.analyticsView],
  [P.analytics]: [P.analytics, F.analyticsView], [P.marketing]: [P.marketing, F.marketingView], [P.advertising]: [P.advertising, F.adsView], [P.reviews]: [P.reviews, F.reviewsView], [P.customers]: [P.customers, F.customersView],
  [P.bulkOperations]: [P.bulkOperations, F.productsView], [P.syncLogs]: [P.syncLogs], [P.performance]: [P.performance], [P.settings]: [P.settings, F.settingsView],
}

const isAskable = (right: unknown): right is string => typeof right === 'string' && Object.prototype.hasOwnProperty.call(ASKABLE, right)

/** An open question. It is open until an owner says yes or no: to have read it in the bell is no answer (25 December 2026). */
const ASKED = 'right.asked'
/** The same question after the answer: the kind of the notice changes, so that two owners can answer it only once. */
const DONE = 'right.asked.done'
const ANSWERED = 'right.answered'
const DAY = 86_400_000
const WEEK = 7 * DAY
/** Questions one person may send in one day: an owner's bell is not a place to knock all day. */
export const ASK_PER_DAY = 5

type Service = ReturnType<typeof createWorkspaceService>
interface Meta { membershipId: string; right: string; page: string | null }
const metaOf = (value: unknown): Meta | null => {
  const m = value as Partial<Meta> | null
  return m && typeof m.membershipId === 'string' && isAskable(m.right) ? { membershipId: m.membershipId, right: m.right, page: typeof m.page === 'string' ? m.page : null } : null
}
/** The page the person stood before: an address inside Nexus, never one that leads out. */
const pageOf = (value: unknown): string | null => (typeof value === 'string' && /^\/(?![/\\])[\w\-./[\]]{0,200}$/.test(value) ? value : null)
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const web = () => (process.env.NEXUS_WEB_URL ?? 'https://nexus-commerce-web.up.railway.app').replace(/\/$/, '')

/** Every function runs inside the business (routes/workspaces.routes.ts opens it from the person's own membership). */
export function createRightRequests(db: PrismaClient, service: Service) {
  const owners = (workspaceId: string) => db.workspaceMembership.findMany({
    where: { workspaceId, status: 'active', user: { status: 'active' }, roles: { some: { role: { key: 'OWNER' } } } }, orderBy: { createdAt: 'asc' }, take: 10, select: { userId: true, user: { select: { displayName: true, email: true } } },
  })
  const keyOf = (membershipId: string, right: string) => `${membershipId}:${right}`
  const open = (membershipId: string, right: string) => db.notification.findFirst({ where: { type: ASKED, entityId: keyOf(membershipId, right), createdAt: { gt: new Date(Date.now() - WEEK) } }, select: { id: true } })

  async function lookAtRight(userId: string, workspaceId: string, right: unknown) {
    const access = await service.membership(userId, workspaceId)
    const asks = isAskable(right)
    const [who, asked] = await Promise.all([owners(workspaceId), asks ? open(access.id, right) : null])
    return {
      business: access.workspace.name, roleNames: roleNamesOf(access.roles), permissions: access.isOwner ? ['*'] : [...access.permissions], askable: asks,
      has: access.isOwner || (typeof right === 'string' && access.permissions.has(right)), who: who.map((owner) => owner.user.displayName), asked: !!asked,
    }
  }

  async function askForRight(userId: string, workspaceId: string, raw: unknown) {
    const input = (raw ?? {}) as { right?: unknown; page?: unknown }
    const access = await service.membership(userId, workspaceId)
    const right = isAskable(input.right) ? input.right : null
    if (!right) throw new WorkspaceError('right_not_askable', 'Talk to an owner of the business about this page.', 400)
    if (access.isOwner || access.permissions.has(right)) return { state: 'HAS' as const, who: [] }
    const to = await owners(workspaceId)
    const who = to.map((owner) => owner.user.displayName)
    if (await open(access.id, right)) return { state: 'ASKED' as const, who }
    const today = to.length ? await db.notification.count({ where: { type: { in: [ASKED, DONE] }, userId: to[0].userId, entityId: { startsWith: `${access.id}:` }, createdAt: { gt: new Date(Date.now() - DAY) } } }) : 0
    if (today >= ASK_PER_DAY) throw new WorkspaceError('asked_enough', 'You asked 5 times today. Ask again tomorrow, or talk to an owner.', 429)
    const me = await db.userProfile.findUniqueOrThrow({ where: { id: userId }, select: { displayName: true, email: true } })
    const page = pageOf(input.page)
    const rows = to.map((owner) => { const id = randomUUID(); return { id, userId: owner.userId, email: owner.user.email, href: `/profiles/ask/${workspaceId}/${id}` } })
    await db.notification.createMany({ data: rows.map((row) => ({ id: row.id, userId: row.userId, type: ASKED, severity: 'info', title: `${me.displayName} asks for a right`, body: `To open ${page ?? 'a page'} in ${access.workspace.name}. One press says yes.`, entityType: 'RightRequest', entityId: keyOf(access.id, right), meta: { membershipId: access.id, right, page }, href: row.href })) })
    await Promise.all(rows.map((row) => mail(row.email, `${me.displayName} asks for a right in ${access.workspace.name}`, `${me.displayName} (${me.email}) wants to open a page their role does not open.`, 'Look and say yes or no', `${web()}${row.href}`)))
    return { state: 'ASKED' as const, who }
  }

  async function find(userId: string, workspaceId: string, id: string) {
    const access = await service.membership(userId, workspaceId)
    if (!access.isOwner) throw new WorkspaceError('workspace_owner_required', 'Only an owner of this business can answer this.')
    const note = await db.notification.findFirst({ where: { id, userId, type: { in: [ASKED, DONE] } }, select: { id: true, type: true, meta: true, createdAt: true } })
    const meta = metaOf(note?.meta)
    if (!note || !meta) throw new WorkspaceError('request_gone', 'This question is not there any more.', 404)
    const person = await db.workspaceMembership.findFirst({ where: { id: meta.membershipId, workspaceId, status: 'active', user: { status: 'active' } }, select: { id: true, userId: true, user: { select: { displayName: true, email: true } }, roles: { select: { role: { select: { id: true, key: true, name: true, permissions: true } } } } } })
    const held = new Set(person?.roles.flatMap(({ role }) => role.permissions) ?? [])
    const gives = ASKABLE[meta.right]
    return { business: access.workspace.name, note, meta, person, gives, has: gives.every((right) => held.has(right)) }
  }

  async function readRequest(userId: string, workspaceId: string, id: string) {
    const { business, note, meta, person, gives, has } = await find(userId, workspaceId, id)
    return {
      business, right: meta.right, page: meta.page, gives, askedAt: note.createdAt, person: person ? { name: person.user.displayName, email: person.user.email, roleNames: roleNamesOf(person.roles) } : null,
      state: !person ? 'GONE' as const : has ? 'GIVEN' as const : note.type === DONE ? 'ANSWERED' as const : 'OPEN' as const,
    }
  }

  async function answerRequest(userId: string, workspaceId: string, id: string, yes: unknown) {
    if (typeof yes !== 'boolean') throw new WorkspaceError('invalid_answer', 'Say yes or no.', 400)
    const { business, meta, person, gives, has } = await find(userId, workspaceId, id)
    if (!person) throw new WorkspaceError('member_gone', 'This person is not in the team any more.', 409)
    if (yes && !has) {
      await db.$transaction(async (tx) => {
        // The same lock and the same second look as every change of the team.
        await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${workspaceId} FOR UPDATE`
        const actor = await tx.workspaceMembership.findFirst({ where: { workspaceId, userId, status: 'active', user: { status: 'active' }, workspace: { status: 'active' }, roles: { some: { role: { key: 'OWNER' } } } } })
        if (!actor) throw new WorkspaceError('workspace_owner_required', 'Owner access has changed. Refresh this profile.')
        const key = `${EXTRA_ROLE}${person.id}`
        const extra = await tx.role.findFirst({ where: { workspaceId, key }, select: { id: true, permissions: true } })
        const permissions = [...new Set([...(extra?.permissions ?? []), ...gives])]
        const role = extra ? await tx.role.update({ where: { id: extra.id }, data: { permissions, version: { increment: 1 } }, select: { id: true } })
          : await tx.role.create({ data: { workspaceId, key, name: `Extra rights: ${person.user.displayName}`.slice(0, 80), description: 'Rights this person asked for, one by one. Take the tick away to end them.', permissions }, select: { id: true } })
        await tx.workspaceMemberRole.upsert({ where: { membershipId_roleId: { membershipId: person.id, roleId: role.id } }, create: { membershipId: person.id, roleId: role.id }, update: {} })
        await tx.workspaceMembership.update({ where: { id: person.id }, data: { version: { increment: 1 } } })
        await tx.workspaceAudit.create({ data: { workspaceId, actorUserId: userId, action: 'right.given', targetId: person.id, metadata: { right: meta.right, permissions: [...gives] } } })
      })
    }
    // Answered for every owner. The first answer tells the person; a second press tells nothing again.
    const { count } = await db.notification.updateMany({ where: { type: ASKED, entityId: keyOf(person.id, meta.right) }, data: { type: DONE, readAt: new Date() } })
    if (count > 0) {
      const title = yes ? 'You can open the page now' : 'Not this time'
      const body = yes ? `An owner of ${business} said yes.` : `An owner of ${business} said no to the page you asked for.`
      const href = yes && meta.page ? meta.page : null
      await db.notification.create({ data: { userId: person.userId, type: ANSWERED, severity: yes ? 'success' : 'info', title, body, entityType: 'RightRequest', entityId: keyOf(person.id, meta.right), href } })
      await mail(person.user.email, `${title}: ${business}`, body, yes ? 'Open the page' : 'Open Nexus', `${web()}/w/${workspaceId}${href ?? ''}`)
    }
    return { ok: true, given: yes || has }
  }

  /** The question stands in the bell; a mail that does not leave changes nothing about it. */
  async function mail(to: string, subject: string, words: string, button: string, link: string): Promise<void> {
    await sendEmail({
      to, subject: subject.replace(/\s+/g, ' ').slice(0, 200), tag: 'right-request', text: `${words}\n\n${button}: ${link}`,
      html: `<div style="font-family:sans-serif;overflow-wrap:anywhere;max-width:480px;margin:0 auto;padding:24px"><p>${escape(words)}</p><p><a href="${escape(link)}" style="background:#134da3;color:#fff;text-decoration:none;padding:12px 18px;border-radius:7px;display:inline-block;font-weight:600">${escape(button)}</a></p></div>`,
    }).catch(() => undefined)
  }

  return { lookAtRight, askForRight, readRequest, answerRequest }
}
