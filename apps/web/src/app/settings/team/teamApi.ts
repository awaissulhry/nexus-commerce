/** Settings › Team and access — the reads and presses, for both ways Nexus can run. Each press answers null, or why it did not work. */
import { browserWorkspaceId, WORKSPACES_ENABLED } from '@/lib/workspaces/paths'
import { get, seg, send } from '../../channels/_lib/api'
import { roleChanges, teamOfBusiness, teamOfOne, type BusinessRoster, type OneTeam, type Person, type Role, type Shop, type ShopAccess, type Team } from './teamModel'

export const BUSINESSES = WORKSPACES_ENABLED
const base = () => `/workspaces/${seg(browserWorkspaceId() ?? '')}`
type Said = Promise<string | null>

export async function readTeam(): Promise<{ team: Team; error: null } | { team: null; error: string }> {
  if (BUSINESSES) { const a = await get<BusinessRoster>(`${base()}/members`); return a.error === null ? { team: teamOfBusiness(a.data), error: null } : { team: null, error: a.error } }
  const [users, roles, invitations] = await Promise.all([get<Pick<OneTeam, 'users'>>('/team/users'), get<Pick<OneTeam, 'roles'>>('/team/roles'), get<Pick<OneTeam, 'invitations'>>('/auth/invitations')])
  if (users.error !== null || roles.error !== null || invitations.error !== null) return { team: null, error: users.error ?? roles.error ?? invitations.error ?? '' }
  return { team: teamOfOne({ ...users.data, ...roles.data, ...invitations.data }, new Date()), error: null }
}
/** The shops of the business and who reaches which; null when this person may not see it. */
export async function readShops(): Promise<{ shops: Shop[]; access: ShopAccess[] } | null> {
  if (!BUSINESSES) return null
  const [shops, access] = await Promise.all([get<{ accounts: Shop[] }>('/accounts'), get<{ members: ShopAccess[] }>(`${base()}/account-access`)])
  return shops.data && access.data ? { shops: shops.data.accounts ?? [], access: access.data.members ?? [] } : null
}

/** The link stands only in the answer to the press, for the person who invites; Nexus keeps no copy that could be shown again. */
export async function invite(email: string, roles: readonly Role[]): Promise<{ link: string | null; /** What to do with the link. */ words: string; error: string | null }> {
  if (BUSINESSES) { const a = await send<{ token?: string }>('POST', `${base()}/invitations`, { email, roleIds: roles.map((one) => one.id) }); return { error: a.error, link: a.data?.token ? `${window.location.origin}/accept-workspace-invite#token=${encodeURIComponent(a.data.token)}` : null, words: 'Send this link to them yourself. It works once, for 7 days, and only for this address.' } }
  const a = await send<{ link?: string; emailSent?: boolean }>('POST', '/auth/invitations', { email, roleKey: roles[0].key })
  return { error: a.error, link: a.data?.link ?? null, words: `${a.data?.emailSent ? 'A mail with this link went to them. ' : 'No mail was sent: send this link to them yourself. '}It works once, for 3 days.` }
}
export const takeBack = async (id: string): Said => (await send('POST', BUSINESSES ? `${base()}/invitations/${seg(id)}/revoke` : `/auth/invitations/${seg(id)}/revoke`, {})).error

/** The roles and whether they may come in. With businesses it is one step; without, one step for each role that changed. */
export async function saveAccess(p: Person, next: { on: boolean; roles: readonly Role[] }): Said {
  if (BUSINESSES) return (await send('PATCH', `${base()}/members/${seg(p.id)}`, { roleIds: next.roles.map((one) => one.id), status: next.on ? 'active' : 'revoked', version: p.version })).error
  const path = `/team/users/${seg(p.id)}`, has = new Set(p.roles.map((one) => one.key)), wants = new Set(next.roles.map((one) => one.key))
  // First what is added, so that nobody stands without a role in between.
  for (const key of wants) if (!has.has(key)) { const { error } = await send('POST', `${path}/roles`, { roleKey: key }); if (error) return error }
  for (const key of has) if (!wants.has(key)) { const { error } = await send('DELETE', `${path}/roles/${seg(key)}`); if (error) return error }
  return next.on === p.on ? null : (await send('POST', `${path}/${next.on ? 'reactivate' : 'deactivate'}`, {})).error
}
/** `seen`: the shops as the window showed them. Something else stands now: nothing is saved, and `old` says that the window must read again. */
export async function saveShops(p: Person, restricted: boolean, ids: readonly string[], seen: ShopAccess | undefined): Promise<{ words: string; old: boolean } | null> {
  const a = await send('PUT', `${base()}/members/${seg(p.id)}/account-access`, { restricted, connectionIds: restricted ? ids : [], ...(seen ? { seen: { restricted: seen.restricted, connectionIds: seen.connectionIds } } : {}) })
  return a.error === null ? null : { words: a.error, old: a.status === 409 }
}
export const signOutEverywhere = async (p: Person): Said => (await send('POST', `/team/users/${seg(p.id)}/force-signout`, {})).error
export const resetTwoStep = async (p: Person): Said => (await send('POST', `/team/users/${seg(p.id)}/reset-mfa`, {})).error

/** `old`: somebody changed the role since the window was opened. Nothing is saved, what they did stays, and the window must read again. */
export async function saveRole(role: Role | null, body: { name: string; description: string; permissions: string[] }): Promise<{ words: string; old: boolean } | null> {
  const root = BUSINESSES ? `${base()}/roles` : '/team/roles'
  const a = await (role ? send('PATCH', `${root}/${seg(role.id)}`, BUSINESSES ? { ...body, version: role.version } : roleChanges(role, body)) : send('POST', root, body))
  return a.error === null ? null : { words: a.error, old: role !== null && a.status === 409 }
}
/** With businesses the server knows no "delete a role" yet. */
export const deleteRole = async (role: Role): Said => (await send('DELETE', `/team/roles/${seg(role.id)}`)).error
