import { moneyReachesFurther, reachesOf, type RoleInTime } from '@nexus/factory-domain/auth/roles/money-reach'
import type { Grain } from '@nexus/factory-domain/auth/grains/grains'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { Assignment, Role, User, Worker, WorkerLanguage } from '../../shared/api'
import { reachOf, type BulkReach } from '../../shared/reach'
import type { Loaded, Notice, ScopeChoice, ScopeOption, StepUpModel } from '../../shared/model'
import type { RevealModel } from '../../shared/view/OneTimeReveal'
import { endOfDay, startOfDay } from '../partners/model'

/**
 * SCR-011 a person's record (design 02 admin.users "Record: User"; PLT-019, PLT-032, PLT-070): an office person —
 * Profile, Roles & scope (role × where × when; what they can do in plain words with their money sight) — and
 * a floor worker — Profile, Badge & PIN (badges, the PIN's state and reset, floor roles), each with its thread docked CLOSED beside
 * the tabs (B-TH-269, R-10). B-W2b-180 adds the partner organisation, B-W2b-413 Sessions & sign-ins (where they are signed in now).
 * Pure: the last-administrator rule, the give-role summary, the worker's form.
 */

// B-W2b-180: 'partner' = Partner organisation (a person of a partner organisation: areas/admin/users/partners/organisation).
// B-W2b-413: 'sessions' = Sessions & sign-ins (users.sessions.manage: record/sessions).
// ---- B-TH-269 (threads plan TH-6; 08-tabs O-ADM-USER, O-ADM-WRK; the rule of picture 38): user 5 → 4, worker 3 → 2. Activity goes
// (R-ACT: its tools are in the docked thread's "⋯"; its history in the thread's View › Changes).
export const USER_TABS = ['profile', 'roles', 'partner', 'sessions'] as const
export type UserTab = (typeof USER_TABS)[number]
export const WORKER_TABS = ['profile', 'badge'] as const
export type WorkerTab = (typeof WORKER_TABS)[number]
/** Every old `?tab=` keeps working (R-8): Activity → Profile with the thread shown (RecordFrame reads the address). */
export const USER_MERGED_TABS: Readonly<Record<string, UserTab>> = Object.freeze({ activity: 'profile' })
export const WORKER_MERGED_TABS: Readonly<Record<string, WorkerTab>> = Object.freeze({ activity: 'profile' })
function tabFrom<T extends string>(tabs: readonly T[], merged: Readonly<Record<string, T>>, value: string | null | undefined): T {
  const asked = value ?? ''
  if ((tabs as readonly string[]).includes(asked)) return asked as T
  return Object.hasOwn(merged, asked) ? merged[asked]! : tabs[0]!
}
export const userTabOf = (value: string | null | undefined): UserTab => tabFrom(USER_TABS, USER_MERGED_TABS, value)
export const workerTabOf = (value: string | null | undefined): WorkerTab => tabFrom(WORKER_TABS, WORKER_MERGED_TABS, value)

/**
 * R-10 and B-TH-005 (on the API: THREAD_GATES User → users.view, Worker → workers.view; GDPR art. 4 inside the office): notes about a
 * PERSON are read only by whoever may view that person's record, beside threads.read — the page mounts no thread otherwise (a role
 * that reads threads, the sales office or the warehouse, never sees what HR or the administrator wrote). The thread docks CLOSED:
 * the band's Thread button or ⌘J shows it. Notes only (W03: no outside party on an admin thread).
 */
export const PERSON_THREAD_GATE = Object.freeze({ User: 'users.view', Worker: 'workers.view' } as const)
export const personThreadMounted = (type: keyof typeof PERSON_THREAD_GATE, held: ReadonlySet<string>): boolean => held.has('threads.read') && held.has(PERSON_THREAD_GATE[type])
// ---- end B-TH-269

export type UserDialog = 'give-role' | 'end-roles' | 'suspend' | 'reactivate' | 'deactivate' | 'password' | 'sign-in-link'

export interface UserAbilities {
  suspend: boolean
  reactivate: boolean
  deactivate: boolean
  resetPassword: boolean
  /** roles.assign: give and end roles. */
  assign: boolean
}

export interface UserRecordModel {
  prefix: string
  tab: UserTab
  user: User | null
  problem?: string | null
  /** The signed-in person (nobody changes their own roles or status). */
  me: string
  assignments: Loaded<Assignment>
  roles: readonly Role[] | null
  companies: readonly ScopeOption[]
  can: UserAbilities
  /** This person is the tenant's last administrator (an active person who gives roles over every company). */
  lastAdmin: boolean
  /** gh-b-1: this person holds the Owner role and the viewer does not: their access changes only by an Owner. */
  ownerOnly?: boolean
  /** The blocked addresses on Connections, for who may open them; null: not this person's. */
  blockedHref?: string | null
  /** gh-b-3 (B20): the viewer holds the Owner role (a role that sees prices is given only by an Owner). */
  giverIsOwner?: boolean
  dialog?: UserDialog | null
  /** Role assignments ticked at first (design fixtures); the view keeps the ticks. "End N" reads them. */
  selected?: readonly string[]
  busy?: boolean
  dialogProblem?: string | null
  notice?: Notice | null
  stepUp?: StepUpModel
  /** B-TH-269: who reads (the docked thread's width is remembered per person and record type); design cases: none. */
  personId?: string | null
  /**
   * owr-b-95 (the Owner's 12-05 A): the one-time sign-in link the API answered because no mail can go — shown in the
   * open "New sign-in link" window only, forgotten when it closes.
   */
  /** The link by hand, or the code beside a mailed one (a person who waits for a new phone). */
  signInLink?: { readonly link?: string; readonly code?: string; readonly expiresAt: string } | null
}

/** The active people who give roles over every company (the tenant must keep one: users/status.ts, roles). */
export function administrators(users: readonly User[], roles: readonly Role[]): string[] {
  const assigning = new Set(roles.filter((role) => role.permissions.includes('roles.assign')).map((role) => role.id))
  return users.filter((user) => user.status === 'ACTIVE' && user.roles.some((held) => held.allCompanies && assigning.has(held.roleId))).map((user) => user.id)
}

export const isLastAdmin = (userId: string, users: readonly User[], roles: readonly Role[]) => {
  const admins = administrators(users, roles)
  return admins.length === 1 && admins[0] === userId
}

/** gh-b-1: the person holds the system Owner role (only an Owner changes an Owner's access: the API's OWNER_ONLY). */
export const holdsOwner = (userId: string, users: readonly User[], roles: readonly Role[]) => {
  const owner = new Set(roles.filter((role) => role.system && role.key === 'owner').map((role) => role.id))
  return (users.find((user) => user.id === userId)?.roles ?? []).some((held) => owner.has(held.roleId))
}

/** gh-b-1: the viewer may not change this person's access: the person holds the Owner role and the viewer does not. */
export const ownerOnlyFor = (userId: string, me: string, users: readonly User[] | null, roles: readonly Role[] | null) =>
  !!users && !!roles && userId !== me && holdsOwner(userId, users, roles) && !holdsOwner(me, users, roles)

/** What a person may do with this record now, each with its reason when not (held, never hidden). */
export function lifecycleHeld(model: Pick<UserRecordModel, 'user' | 'me' | 'lastAdmin' | 'can' | 'ownerOnly'>): Record<'suspend' | 'reactivate' | 'deactivate' | 'password' | 'signInLink' | 'assign', string | null> {
  const self = model.user?.id === model.me
  const status = model.user?.status
  // gh-b-1: an Owner's access changes only by an Owner (held with why, as the API refuses it).
  const owner = model.ownerOnly ? 'user.held.ownerOnly' : null
  return {
    suspend: !model.can.suspend ? 'right.users_suspend' : self ? 'user.held.self' : owner ?? (status !== 'ACTIVE' ? 'user.held.notActive' : model.lastAdmin ? 'user.held.lastAdmin' : null),
    reactivate: !model.can.reactivate ? 'right.users_reactivate' : owner ?? (status !== 'SUSPENDED' ? 'user.held.notSuspended' : null),
    deactivate: !model.can.deactivate ? 'right.users_deactivate' : self ? 'user.held.self' : owner ?? (status === 'DEACTIVATED' ? 'user.held.deactivated' : model.lastAdmin ? 'user.held.lastAdmin' : null),
    // gh-b-3 (B19): never one's own account (the API refuses it; Change password in Me is for that).
    password: !model.can.resetPassword ? 'right.users_resetPassword' : self ? 'user.held.self' : owner ?? (status !== 'ACTIVE' ? 'user.held.notActive' : null),
    // owr-b-95: the same right as Force a new password; never one's own account (Change password is for that).
    // gh-b-3 (B5): an invited person has no account to sign in to yet: they are invited again (Users › Invite people).
    signInLink: !model.can.resetPassword ? 'right.users_resetPassword' : self ? 'user.held.self' : owner ?? (status === 'INVITED' ? 'user.held.notJoined' : status !== 'ACTIVE' ? 'user.held.notActive' : null),
    assign: !model.can.assign ? 'right.roles_assign' : self ? 'user.held.selfRoles' : status === 'DEACTIVATED' ? 'user.held.deactivated' : null,
  }
}

/** Which ticked role assignments "End N" reaches: the live ones; held while the person may not end roles here. */
export function endReach(selected: readonly Assignment[], model: Pick<UserRecordModel, 'user' | 'me' | 'lastAdmin' | 'can' | 'ownerOnly'>): BulkReach<Assignment> {
  // gh-b-1: the Owner role of an Owner ends only by an Owner.
  return reachOf(selected, (assignment) => assignment.live && !(model.ownerOnly && assignment.roleKey === 'owner'), { held: lifecycleHeld(model).assign, none: 'user.bulk.held.end' })
}

export interface GiveRoleDraft {
  roleId: string
  scope: ScopeChoice
  validFrom: string
  validTo: string
}

/** Field → message key (empty: ready). Dates are optional; the end after the start. */
export function giveRoleProblems(draft: GiveRoleDraft): Record<string, string> {
  const out: Record<string, string> = {}
  if (!draft.roleId) out.roleId = 'form.required'
  if (!draft.scope.allCompanies && draft.scope.companyIds.length === 0) out.scope = 'users.invite.scopeNeeded'
  if (draft.validFrom && draft.validTo && draft.validTo <= draft.validFrom) out.validTo = 'user.give.endAfterStart'
  return out
}

/** Does the new role give more than the person holds now (the API then asks for a fresh code)? */
export function raises(roleId: string, held: readonly Assignment[], roles: readonly Role[]): boolean {
  const role = roles.find((item) => item.id === roleId)
  if (!role) return true
  const live = held.filter((assignment) => assignment.live).map((assignment) => roles.find((item) => item.id === assignment.roleId))
  const permissions = new Set(live.flatMap((item) => item?.permissions ?? []))
  const grains = new Set(live.flatMap((item) => item?.grains ?? []))
  return role.permissions.some((permission) => !permissions.has(permission)) || role.grains.some((grain) => !grains.has(grain))
}

/** Two roles that together show money further than it was given (factory-domain auth/roles/money-reach; the server refuses it the same way). */
export interface MoneyFurther {
  readonly grains: readonly Grain[]
  /** Shows money of some companies, sites or customers only. */
  readonly limited: Pick<Role, 'key' | 'name'>
  readonly wider: Pick<Role, 'key' | 'name'>
}

const DRAFT = 'draft'
/** With this role given too (`draft`), or as they stand; null: money stays where it was given. */
export function moneyFurther(assignments: readonly Assignment[], roles: readonly Role[], companies: readonly ScopeOption[], now: Date, draft: GiveRoleDraft | null = null): MoneyFurther | null {
  const roleOf = new Map(roles.map((role) => [role.id, role]))
  const inTime = (id: string, roleId: string, scope: { allCompanies: boolean; companyIds: readonly string[]; siteIds: readonly string[]; partyIds?: readonly string[] }, from: Date, to: Date | null): RoleInTime[] => {
    const role = roleOf.get(roleId)
    if (!role) return []
    return [{ id, role: { permissions: role.permissions as Permission[], grains: role.grains as Grain[], requireMfa: role.requireMfa }, scope: { allCompanies: scope.allCompanies, companyIds: scope.allCompanies ? [] : scope.companyIds, siteIds: scope.siteIds, partyIds: scope.partyIds ?? [] }, validFrom: from, validTo: to }]
  }
  const held = assignments.filter((one) => one.endedAt === null).flatMap((one) => inTime(one.id, one.roleId, one, new Date(one.validFrom), one.validTo ? new Date(one.validTo) : null))
  const [from, to] = [draft ? dayStart(draft.validFrom) : undefined, draft ? dayEnd(draft.validTo) : undefined]
  if (draft) held.push(...inTime(DRAFT, draft.roleId, draft.scope, from ? new Date(from) : now, to ? new Date(to) : null))
  const reaches = moneyReachesFurther(held, new Map(companies.flatMap((company) => company.sites.map((site) => [site.id, company.id] as const))), now)
  const mine = draft ? reachesOf(reaches, new Set([DRAFT])) : reaches
  const first = mine[0]
  if (!first) return null
  const showing = first.limited.find((id) => id === DRAFT) ?? first.limited[0]!
  const named = (id: string) => roleOf.get(id === DRAFT ? draft!.roleId : assignments.find((one) => one.id === id)!.roleId)!
  return { grains: mine.filter((reach) => reach.wider === first.wider && reach.limited.includes(showing)).map((reach) => reach.grain), limited: named(showing), wider: named(first.wider) }
}

/** A date input's value (YYYY-MM-DD) as the start or end instant of that day (UTC). */
// gh-b-14 (glitch hunt B32): Give role's From / Until are days in the zone, as the invite's "until" (partners/model.ts) — before, UTC
// days: "until 31 Dec" ended at 00:59 Rome on 1 Jan (and a summer start at 02:00).
export const dayStart = (date: string) => (date ? startOfDay(date) : undefined)
export const dayEnd = (date: string) => (date ? endOfDay(date) : undefined)

// ---- a floor worker ----

export type WorkerDialog = 'badge' | 'lost' | 'pin' | 'roles' | 'deactivate' | 'reactivate' | 'apart'

export interface WorkerAbilities {
  /** workers.manage: name, language, employee number, deactivate. */
  manage: boolean
  /** workers.credentials (step-up): badge and PIN. */
  credentials: boolean
  /** workers.roles (step-up): floor roles. */
  roles: boolean
}

export interface WorkerProfileDraft {
  displayName: string
  locale: string
  employeeCode: string
}

export interface WorkerRecordModel {
  prefix: string
  tab: WorkerTab
  worker: Worker | null
  problem?: string | null
  siteName: string | null
  /** The floor roles (audience floor); null while read. */
  floorRoles: readonly Role[] | null
  me: string
  /** This worker is the reader, an Owner who is alone in a company that switched it on: they manage their own badge, PIN and roles. */
  alone?: boolean
  can: WorkerAbilities
  dialog?: WorkerDialog | null
  busy?: boolean
  dialogProblem?: string | null
  notice?: Notice | null
  /** What became of the language just saved, and the window of the letter to the workers it waits for (null: another person writes it). */
  language?: { readonly saved: WorkerLanguage; readonly letterHref: string | null } | null
  /** A secret shown once (a badge code, a PIN). */
  reveal?: RevealModel | null
  stepUp?: StepUpModel
  draft?: WorkerProfileDraft | null
  /** B-TH-269: who reads (the docked thread's width is remembered per person and record type); design cases: none. */
  personId?: string | null
}

export const workerDraft = (worker: Worker): WorkerProfileDraft => ({ displayName: worker.displayName, locale: worker.locale, employeeCode: worker.employeeCode ?? '' })

export function workerProfileProblems(draft: WorkerProfileDraft): Record<string, string> {
  const out: Record<string, string> = {}
  if (draft.displayName.trim() === '') out.displayName = 'form.required'
  if (draft.employeeCode.trim().length > 32) out.employeeCode = 'form.tooLong'
  return out
}

/** This worker is the person who looks. */
export const isMe = (worker: Worker | null, me: string) => !!worker?.userId && worker.userId === me
/** Nobody manages the badge, PIN or roles of the worker linked to themselves (the API refuses it too), but an Owner who is alone (`alone`). */
export const ownWorker = (worker: Worker | null, me: string, alone = false) => isMe(worker, me) && !alone
