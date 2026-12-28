/**
 * Settings › Team and access — one view for both ways Nexus can run: with several businesses (people belong to a business, only its owner
 * changes the team) and without (one team, `users.manage` changes it). The rules are the server's (`workspace.service.ts`,
 * `lib/auth/team-guardrails.ts`); the page says them before the press. Pure.
 */
import { permissionCatalog } from '@nexus/shared/permissions'
import { channelDisplayName } from '@/design-system/lib'
import { canManageTeam, OWNER_ONLY_TEAM_NOTE } from './workspaceTeamModel'

export interface Role { id: string; key: string; name: string; description: string; permissions: string[]; system: boolean; owner: boolean; version?: number; /** People who have it. */ people: number }
export interface Person { id: string; name: string; email: string; on: boolean; roles: Array<Pick<Role, 'id' | 'key' | 'name'>>; version?: number; twoStep: boolean | null; lastSeen: string | null }
export interface Invitation { id: string; email: string; roles: string[]; endsAt: string }
export interface Team { people: Person[]; roles: Role[]; invitations: Invitation[]; /** Why this person may only look; null: they may change it. */ held: string | null }

export interface BusinessRoster { members: Array<{ id: string; status: string; version: number; user: { displayName: string; email: string }; roles: Array<{ role: { id: string; key: string; name: string } }> }>; roles: Array<{ id: string; key: string; name: string; description: string | null; permissions: string[]; isSystem: boolean; version: number }>; invitations: Array<{ id: string; email: string; roleIds: string[]; expiresAt: string }>; canManage?: boolean }
export function teamOfBusiness(r: BusinessRoster): Team {
  const nameOf = new Map(r.roles.map((one) => [one.id, one.name]))
  const people = r.members.map((m) => ({ id: m.id, name: m.user.displayName || m.user.email, email: m.user.email, on: m.status === 'active', roles: m.roles.map(({ role }) => role), version: m.version, twoStep: null, lastSeen: null }))
  return {
    people, held: canManageTeam(r) ? null : OWNER_ONLY_TEAM_NOTE,
    roles: r.roles.map((one) => ({ id: one.id, key: one.key, name: one.name, description: one.description ?? '', permissions: one.permissions, system: one.isSystem, owner: one.key === 'OWNER', version: one.version, people: people.filter((p) => p.on && p.roles.some((role) => role.id === one.id)).length })),
    invitations: r.invitations.map((one) => ({ id: one.id, email: one.email, roles: one.roleIds.map((id) => nameOf.get(id) ?? 'a role that is gone'), endsAt: one.expiresAt })),
  }
}
export interface OneTeam {
  users: Array<{ id: string; email: string; displayName: string; status: string; lastLoginAt: string | null; mfaEnabled: boolean; roles: Array<{ key: string; name: string }> }>
  roles: Array<{ id: string; key: string; name: string; description: string; permissions: string[]; isSystem: boolean; isOwner: boolean; memberCount: number }>
  invitations: Array<{ id: string; email: string; expiresAt: string; acceptedAt: string | null; revokedAt: string | null; role: { key: string; name: string } }>
}
export function teamOfOne(r: OneTeam, now: Date): Team {
  const idOf = new Map(r.roles.map((one) => [one.key, one.id]))
  return {
    held: null,
    people: r.users.map((u) => ({ id: u.id, name: u.displayName || u.email, email: u.email, on: u.status === 'active', roles: u.roles.map((one) => ({ ...one, id: idOf.get(one.key) ?? one.key })), twoStep: u.mfaEnabled, lastSeen: u.lastLoginAt })),
    roles: r.roles.map((one) => ({ id: one.id, key: one.key, name: one.name, description: one.description, permissions: one.permissions, system: one.isSystem, owner: one.isOwner, people: one.memberCount })),
    invitations: r.invitations.filter((one) => !one.acceptedAt && !one.revokedAt && new Date(one.expiresAt) > now).map((one) => ({ id: one.id, email: one.email, roles: [one.role.name], endsAt: one.expiresAt })),
  }
}

const isOwner = (p: Person) => p.roles.some((one) => one.key === 'OWNER')
/** The only owner who can still sign in. Without one nobody could change the team any more; the server refuses it. */
export const isLastOwner = (team: Team, p: Person): boolean => p.on && isOwner(p) && team.people.filter((one) => one.on && isOwner(one)).length === 1
export const LAST_OWNER = 'They are the only owner. Make somebody else an owner first.'
/** Why the new access cannot be saved; null: it can. */
export function accessHeld(team: Team, p: Person, next: { on: boolean; roleIds: readonly string[] }): string | null {
  if (team.held) return team.held
  if (next.on && !next.roleIds.length) return 'Choose one role or more.'
  const stays = next.on && team.roles.some((one) => one.owner && next.roleIds.includes(one.id))
  return isLastOwner(team, p) && !stays ? LAST_OWNER : null
}
export const inviteHeld = (email: string, roleIds: readonly string[]): string | null => (!/^\S+@\S+\.\S+$/.test(email.trim()) ? 'Type the e-mail address first.' : roleIds.length ? null : 'Choose one role or more.')

const sameList = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join()
/** Why a role cannot be saved; null: it can. A role that nobody changed is not sent again: it counts for all who have it. */
export function roleHeld(role: Role | null, form: { name: string; description: string; permissions: readonly string[] }): string | null {
  if (form.name.trim().length < 2) return 'Give it a name first.'
  if (!form.permissions.length) return 'Tick one right or more.'
  return role && form.name.trim() === role.name.trim() && form.description.trim() === (role.description ?? '').trim() && sameList(form.permissions, role.permissions) ? 'Nothing is changed yet.' : null
}
/** What this person changed in a role: only that goes to the server. `seen` = the rights the window showed: when others stand now, the server refuses. */
export function roleChanges(role: Role, form: { name: string; description: string; permissions: readonly string[] }): { name?: string; description?: string; permissions?: string[]; seen?: string[] } {
  return {
    ...(form.name.trim() !== role.name.trim() ? { name: form.name.trim() } : {}), ...(form.description.trim() !== (role.description ?? '').trim() ? { description: form.description.trim() } : {}),
    ...(sameList(form.permissions, role.permissions) ? {} : { permissions: [...form.permissions], seen: role.permissions }),
  }
}
export const rightsWords = (role: Role): string => (role.owner ? 'Every right' : `${role.permissions.length} ${role.permissions.length === 1 ? 'right' : 'rights'}`)
export const roleDeleteHeld = (role: Role): string | null => (role.people ? `${role.people} ${role.people === 1 ? 'person has' : 'people have'} it. Give them another role first.` : null)
const AREA: Record<string, string> = { segments: 'buyer groups', customers: 'buyers', inventory: 'stock', po: 'purchase orders', fnsku: 'FNSKU labels', fulfillment: 'sending', pim: 'catalog set-up', ai: 'AI', aplus: 'A+ content', apikeys: 'API keys', users: 'people', assets: 'photos and files' }
/** "Routing manage" → "Manage routing"; in a group of many things each right says what it is about: "Suppliers: manage", not "Manage" three times. */
export function rightWords(label: string, area: string): string {
  const parts = /^(.+) (manage|view|edit|export|approve)$/i.exec(label), about = (word: string) => AREA[word.toLowerCase()] ?? word.toLowerCase()
  const words = parts ? `${parts[2]} ${about(parts[1])}` : label, first = area ? `${about(area)}: ${words.toLowerCase()}` : words
  return first.charAt(0).toUpperCase() + first.slice(1)
}
const ROLE: Record<string, string> = {
  OWNER: 'Everything. Only an owner can make another owner.', ADMIN: 'All settings. Sees the team, but invites nobody and changes no role.', FINANCE: 'Pages, numbers and reports about money. The daily work only to look at.',
  FULFILLMENT: 'Sees and sends orders, and works with stock. No prices or money that a parcel does not need.', OPS_MANAGER: 'Orders, stock, products, listings and marketing. No money but what ads cost, no settings, no team.', VIEWER: 'Looks at the daily work. No money, no changes.',
}
/** A built-in role in simple words; a role of your own says what you wrote. */
export const roleWords = (role: Role): string => (role.system || role.owner ? ROLE[role.key] : undefined) ?? role.description ?? ''
/** The rights in groups, as the server checks them; the search looks at the words. */
export function rightGroups(search: string): Array<{ id: string; label: string; what: string; items: Array<{ key: string; label: string }> }> {
  const q = search.trim().toLowerCase()
  return permissionCatalog().map((g) => {
    const area = (key: string) => key.split('.')[0], mixed = new Set(g.items.map((one) => area(one.key))).size > 1
    const items = g.items.map((one) => ({ key: one.key, label: rightWords(one.label, mixed ? area(one.key) : '') }))
    return { id: `${g.layer}:${g.label}`, label: g.label, what: g.layer === 'page' ? 'which pages open' : g.layer === 'field' ? 'which numbers show' : '', items: items.filter((one) => `${g.label} ${one.label} ${one.key}`.toLowerCase().includes(q)) }
  }).filter((g) => g.items.length)
}
export interface Shop { id: string; label: string; channel: string }
/** "Rivano Moto · eBay": one business often has the same name on every channel. */
export const shopWords = (shop: Shop): string => { const on = channelDisplayName(shop.channel); return shop.label.toLowerCase().includes(on.toLowerCase()) ? shop.label : `${shop.label} · ${on}` }
export interface ShopAccess { membershipId: string; restricted: boolean; connectionIds: string[] }
export const shopsWords = (p: Person, access: ShopAccess | undefined, shops: readonly Shop[] | null): string => (isOwner(p) || !access?.restricted ? 'All shops' : !access.connectionIds.length ? 'No shop' : `${access.connectionIds.length}${shops ? ` of ${shops.length}` : ''} ${access.connectionIds.length === 1 && !shops ? 'shop' : 'shops'}`)
/** The shops in the window of a person: what stands on the server, until somebody presses (`asked`). */
export function reachOf(access: ShopAccess | undefined, asked: { some: boolean; reach: readonly string[] } | null): { some: boolean; reach: readonly string[]; changed: boolean } {
  const has = { some: access?.restricted ?? false, reach: access?.connectionIds ?? [] }, now = asked ?? has
  return { ...now, changed: now.some !== has.some || (now.some && !sameList(now.reach, has.reach)) }
}
export { isOwner }
