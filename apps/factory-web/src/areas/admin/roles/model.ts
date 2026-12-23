import type { DepthNoticeModel } from './save-role/view/RoleEditor'
import type { PermissionCatalogue, Role, User } from '../shared/api'
import { matches, type Loaded, type ScopeOption } from '../shared/model'
import type { RoleTwoFactorModel } from '../security/view/RoleTwoFactor'
import type { StepUpModel } from '../shared/model'
import type { NewRoleModel } from './new-role/view/NewRoleDialog'
import type { ArchiveDialogModel } from './save-role/view/ArchiveDialog'
import type { RoleEditorModel } from './save-role/view/RoleEditor'

/**
 * SCR-012 Roles & permissions (design 02 admin.roles; PLT-029, PLT-030, PLT-034): the ready-made roles (kept equal to
 * their templates) and the tenant's custom copies, each said in plain words first — what it does, what money it sees —
 * then as a ticked list of actions. A role record: Permissions, Scope rules, Users, with its thread docked beside them (B-TH-269).
 * B-W2b-413: New role (a copy of a ready-made role, new-role/) and Change role (a custom role's ticks, reviewed then saved, save-role/).
 */

// ---- B-TH-269 (threads plan TH-6; 08-tabs O-ADM-ROLE; the rule of picture 38): tabs 4 → 3. Activity goes (R-ACT: its tools are in
// the docked thread's "⋯"; its history in the thread's View › Changes).
export const ROLE_TABS = ['permissions', 'rules', 'users'] as const
export type RoleTab = (typeof ROLE_TABS)[number]
/** Every old `?tab=` keeps working (R-8): Activity → Permissions with the thread opened (RecordFrame reads the address). */
export const ROLE_MERGED_TABS: Readonly<Record<string, RoleTab>> = Object.freeze({ activity: 'permissions' })
export const roleTabOf = (value: string | null | undefined): RoleTab => {
  const asked = value ?? ''
  if ((ROLE_TABS as readonly string[]).includes(asked)) return asked as RoleTab
  return Object.hasOwn(ROLE_MERGED_TABS, asked) ? ROLE_MERGED_TABS[asked]! : 'permissions'
}
/**
 * B-TH-005 (on the API: THREAD_GATES Role → roles.view) and W03: a role's thread holds notes about who holds it — read only with
 * threads.read AND roles.view (the API refuses it otherwise; the page mounts no thread then). Notes only: no outside party.
 */
export const ROLE_THREAD_RIGHTS = ['threads.read', 'roles.view'] as const
export const roleThreadMounted = (held: ReadonlySet<string>): boolean => ROLE_THREAD_RIGHTS.every((right) => held.has(right))
// ---- end B-TH-269

export interface RolesViewModel {
  prefix: string
  roles: Loaded<Role>
  catalogue: PermissionCatalogue | null
  asOf: string | null
  query: string
  audience: 'all' | 'office' | 'floor'
  /** Pages of 50 rows shown ("Show 50 more" adds one). */
  pages: number
  /** Rows ticked at first (design fixtures); the view keeps the ticks. Compare reads them. */
  selected?: readonly string[]
  /** The compare dialog is open at first, with these roles (design fixtures). */
  compare?: readonly string[] | null
  /** B-W2b-413: New role (new-role/): the band's button (held without roles.manage), its dialog and its fresh code. */
  newRole?: { canCreate: boolean; dialog: NewRoleModel | null; stepUp?: StepUpModel }
}

/** Compare puts two or three roles side by side: the ticked rows are the pick, held with its reason otherwise. */
export const COMPARE_MAX = 3
export function compareHeld(count: number): string | null {
  return count < 2 ? 'roles.bulk.held.compareOne' : count > COMPARE_MAX ? 'roles.bulk.held.compareMany' : null
}

export function roleRows(roles: readonly Role[], query: string, audience: RolesViewModel['audience']): Role[] {
  const order = (role: Role) => (role.audience === 'office' ? 0 : 1) * 10 + (role.system ? 0 : 1)
  return roles
    .filter((role) => audience === 'all' || role.audience === audience)
    .filter((role) => matches(query, role.name, role.key, role.description))
    .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))
}

/** What a custom copy lacks that its ready-made template gained; or a ready-made role a sync will update. */
export function templateGap(role: Role): { kind: 'adds'; count: number } | { kind: 'outdated' } | null {
  if (role.outdated) return { kind: 'outdated' }
  const count = role.templateAdds.permissionsAdded.length + role.templateAdds.grainsAdded.length
  return count > 0 ? { kind: 'adds', count } : null
}

export interface RoleRecordModel {
  prefix: string
  tab: RoleTab
  role: Role | null
  problem?: string | null
  catalogue: PermissionCatalogue | null
  /** People who hold the role now (from the users list), with where. */
  holders: Loaded<User>
  companies: readonly ScopeOption[]
  /** B-TH-269: who reads (the docked thread's width is remembered per person and record type); design cases: none. */
  personId?: string | null
  /** B-W2a-36: Scope rules › Two-factor (the switch, with who it affects); absent: the W0 read-only words. */
  twoFactor?: RoleTwoFactorModel
  /** B-W2b-413 (save-role/): a custom role's editable permissions; absent: read-only. */
  editor?: RoleEditorModel | null
  /** Why a custom role cannot be changed here (a message key of `admin-security-depth`), shown above the matrix. */
  editHeld?: string | null
  /** Archive / Restore of a custom role: held with why, and the archive dialog. */
  archive?: { held: string | null; dialog: ArchiveDialogModel | null } | null
  notice?: DepthNoticeModel | null
  freshCode?: StepUpModel
}

/** The rules every role keeps whatever it holds (A1 §2.3, §3.11; PLT-033, PLT-035): message keys, read-only. */
// B-TH-232 (threads plan decision 17, WALL-G11): + customerLimit — what a role given for some customers only limits, said plainly.
export const ALWAYS_RULES = ['released', 'floorNoCost', 'partnerPrice', 'ownRequest', 'ownRoles', 'lastAdmin', 'stepUp', 'customerLimit'] as const

/** The permissions the role holds, by area, as the catalogue orders them (the "plain" card's lines). */
export function heldAreas(role: Role, catalogue: PermissionCatalogue | null): Array<{ area: string; count: number; total: number }> {
  if (!catalogue) return []
  const held = new Set(role.permissions)
  const areas: Array<{ area: string; count: number; total: number }> = []
  for (const permission of catalogue.permissions) {
    if (permission.area === 'floor' && role.audience === 'office') continue
    let row = areas.find((item) => item.area === permission.area)
    if (!row) areas.push((row = { area: permission.area, count: 0, total: 0 }))
    row.total += 1
    if (held.has(permission.name)) row.count += 1
  }
  return areas.filter((row) => row.count > 0)
}

/** One holder of a role: the person, and where and until when their assignment gives it. */
export interface Holder {
  /** The assignment's id (a person may hold a role twice, in two places). */
  id: string
  user: User
  // B-TH-232: + partyIds — the customers the assignment is limited to (none: every customer).
  scope: { allCompanies: boolean; companyIds: string[]; siteIds: string[]; partyIds: string[] }
  validTo: string | null
}

/** The users who hold the role (a live assignment), with the assignment's scope. */
export function holdersOf(role: Role, users: readonly User[]): Holder[] {
  return users.flatMap((user) =>
    user.roles
      .filter((held) => held.roleId === role.id)
      .map((held) => ({ id: held.assignmentId, user, scope: { allCompanies: held.allCompanies, companyIds: held.companyIds, siteIds: held.siteIds, partyIds: held.partyIds /* B-TH-232 */ }, validTo: held.validTo })),
  )
}
