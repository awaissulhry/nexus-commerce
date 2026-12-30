import type { RevealModel } from '../shared/view/OneTimeReveal'
import type { Role, SavedWorker, User, UserRole, Worker } from '../shared/api'
import { reachOf, type BulkReach } from '../shared/reach'
import { grainsOf, matches, scopeWords, type Grain, type Loaded, type Notice, type ScopeChoice, type ScopeOption, type StepUpModel } from '../shared/model'
import { seesPrices } from '@nexus/factory-domain/auth/roles/roles'
import { isLastAdmin, ownerOnlyFor } from './record/model'
import { FLOOR_BAR, floorTest, OFFICE_BAR, officeTest, type BarTest } from './bar' // N33
import type { PartnersAudienceModel } from './partners/view/PartnersPeople'

/**
 * SCR-010 Users (design 02 admin.users; PLT-014, PLT-015, PLT-018): everyone who signs in, by kind — office people
 * (invited by e-mail, two-factor, roles with where they apply) and floor workers (no e-mail: a badge and a PIN, floor
 * roles). Pure: the tiles' filters, the rows, what money each person sees, the invite and add-worker checks.
 */

// B-W2b-180: 'partners' = the people of the partner organisations (areas/admin/users/partners).
export type Audience = 'office' | 'floor' | 'partners'
export const OFFICE_TILES = ['invited', 'noTwoFactor', 'suspended', 'deactivated'] as const
export const FLOOR_TILES = ['locked', 'noPin', 'noBadge', 'inactive'] as const
export type OfficeTile = (typeof OFFICE_TILES)[number]
export type FloorTile = (typeof FLOOR_TILES)[number]

export interface UsersAbilities {
  viewUsers: boolean
  /** users.invite (step-up). */
  invite: boolean
  /** roles.assign: an invitation may carry roles. */
  assign: boolean
  viewWorkers: boolean
  /** workers.manage: add a floor worker. */
  manageWorkers: boolean
  /** workers.roles (step-up): give a new worker floor roles. */
  workerRoles: boolean
  /** users.suspend, users.reactivate, users.deactivate (step-up): the office list's bulk actions. */
  suspend: boolean
  reactivate: boolean
  deactivate: boolean
  /** privacy.manage: writes the letter to the workers (a language waits for it). */
  writeLetter?: boolean
  /** workers.credentials (step-up): a new worker's badge, right after they are added. */
  credentials?: boolean
}

export interface SiteOption {
  id: string
  name: string
  companyId: string
}

export type UsersDialog = 'invite' | 'add-worker'

export interface InviteResult {
  email: string
  /**
   * owr-b-94: not_sent = invited, but no mail went (the mailer refused it): the person got no link. owr-b-95: link = no
   * mail can go, the link is here to give by hand; link_given = shown by an earlier press of this window.
   */
  outcome: 'sent' | 'already_sent' | 'not_sent' | 'link' | 'link_given' | 'refused'
  /** owr-b-95: the one-time link to give by hand, while this window is open (never stored). */
  link?: string
  /** The code to tell this person by voice, while this window is open (the server says it once). */
  code?: string
  /** Sent before; its code is kept nowhere: another press makes a new link and code. */
  codeGone?: boolean
  /** Mail works, but none goes to this address: it is blocked. */
  blocked?: boolean
  /** A refusal in words (a message key). */
  problem?: string
}

/** owr-b-94: the link reached the person's way in — by mail, or (owr-b-95) into the administrator's hands. */
export const inviteWent = (result: Pick<InviteResult, 'outcome'>): boolean => result.outcome !== 'not_sent' && result.outcome !== 'refused'

/** owr-b-95: a link to give by hand is on the screen (or was, in this window): the window stays open for it. */
export const inviteByHand = (result: Pick<InviteResult, 'outcome'>): boolean => result.outcome === 'link' || result.outcome === 'link_given'

export interface UsersViewModel {
  prefix: string
  audience: Audience
  users: Loaded<User>
  workers: Loaded<Worker>
  /** The roles (for names, grains and the invite's cards); null while read or not readable. */
  roles: readonly Role[] | null
  companies: readonly ScopeOption[]
  sites: readonly SiteOption[]
  tile: OfficeTile | FloorTile | null
  /** N33: the filter bar's term (`bar.ts`). */
  f?: string
  query: string
  /** Pages of 50 shown ("Show 50 more" adds one). */
  pages: number
  asOf: string | null
  /** The signed-in person (nobody suspends or deactivates themselves). */
  me: string
  /** Their own name: "I work here too". */
  meName?: string
  can: UsersAbilities
  /** Rows ticked at first (design fixtures); the view keeps the ticks. */
  selected?: readonly string[]
  /** A bulk action's confirm open at first (design fixtures). */
  bulk?: UsersBulk | null
  notice?: Notice | null
  dialog?: UsersDialog | null
  busy?: boolean
  dialogProblem?: string | null
  inviteResults?: readonly InviteResult[] | null
  /** What the second person is needed for (`roleInvitedFor`). */
  inviteFor?: string | null
  /** The worker just added (the dialog shows what to do next). */
  workerMade?: SavedWorker | null
  /** Their badge, then the PIN of who signs with it: each shown once. */
  reveal?: RevealModel | null
  stepUp?: StepUpModel
  /** B-W2b-180: the Partners audience (partners.view); null without the right. */
  partners?: PartnersAudienceModel | null
}

export function officeTileMatch(tile: OfficeTile, user: User): boolean {
  if (tile === 'invited') return user.status === 'INVITED'
  if (tile === 'noTwoFactor') return user.status === 'ACTIVE' && !user.mfaEnabled
  if (tile === 'suspended') return user.status === 'SUSPENDED'
  return user.status === 'DEACTIVATED'
}

export function floorTileMatch(tile: FloorTile, worker: Worker): boolean {
  if (tile === 'locked') return worker.locked
  if (tile === 'noPin') return worker.status === 'ACTIVE' && !worker.hasPin
  if (tile === 'noBadge') return worker.status === 'ACTIVE' && !worker.badge
  return worker.status === 'INACTIVE'
}

const EVERY = { passes: () => true, anyStatus: false }

/** The office list: deactivated people only under their tile, or when the bar asks the state (they keep their name on history). */
export function officeRows(users: readonly User[], tile: OfficeTile | null, query: string, bar: BarTest<User> = EVERY): User[] {
  return users
    .filter((user) => (tile ? officeTileMatch(tile, user) : bar.anyStatus || user.status !== 'DEACTIVATED') && bar.passes(user))
    .filter((user) => matches(query, user.displayName, user.email, ...user.roles.map((role) => role.roleName)))
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
}

export function floorRows(workers: readonly Worker[], tile: FloorTile | null, query: string, sites: readonly SiteOption[], bar: BarTest<Worker> = EVERY): Worker[] {
  const siteName = (id: string) => sites.find((site) => site.id === id)?.name ?? ''
  return workers
    .filter((worker) => (tile ? floorTileMatch(tile, worker) : bar.anyStatus || worker.status === 'ACTIVE') && bar.passes(worker))
    .filter((worker) => matches(query, worker.displayName, worker.employeeCode, siteName(worker.siteId), ...worker.roles.map((role) => role.name)))
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
}

/** What money a person sees: the grains of their live roles (unknown while the roles are not read). */
export function userGrains(user: Pick<User, 'roles'>, roles: readonly Role[] | null): Grain[] | null {
  if (!roles) return null
  return grainsOf(user.roles.map((held) => roles.find((role) => role.id === held.roleId) ?? { grains: [] }))
}

/** Where a person's roles apply, in words ("All companies", "Officina Demo S.r.l. › Plant 1"). */
export function whereWords(roles: readonly UserRole[], companies: readonly ScopeOption[], all: string): string | null {
  if (roles.length === 0) return null
  if (roles.some((role) => role.allCompanies)) return all
  const choice: ScopeChoice = { allCompanies: false, companyIds: [...new Set(roles.flatMap((role) => role.companyIds))], siteIds: [...new Set(roles.flatMap((role) => role.siteIds))] }
  return scopeWords(choice, companies, all) || null
}

/** The tiles' counts, under the bar and the search: what each tile shows when it is pressed (a saved filter). */
export function tileCounts(model: Pick<UsersViewModel, 'users' | 'workers'> & Partial<Pick<UsersViewModel, 'f' | 'tile' | 'query' | 'companies' | 'sites'>>): Record<string, number | null> {
  const address = { tile: model.tile ?? 'all', f: model.f ?? '' }
  const companyIds = (model.companies ?? []).map((company) => company.id)
  const office = (tile: OfficeTile, rows: readonly User[]) => officeRows(rows, tile, model.query ?? '', officeTest({ ...address, ...OFFICE_BAR.view(address, tile) }, companyIds))
  const floor = (tile: FloorTile, rows: readonly Worker[]) => floorRows(rows, tile, model.query ?? '', model.sites ?? [], floorTest({ ...address, ...FLOOR_BAR.view(address, tile) }))
  const users = model.users.items
  const workers = model.workers.items
  return {
    ...Object.fromEntries(OFFICE_TILES.map((tile) => [tile, users ? office(tile, users).length : null])),
    ...Object.fromEntries(FLOOR_TILES.map((tile) => [tile, workers ? floor(tile, workers).length : null])),
  }
}

// ---- bulk actions (one call per person: POST /auth/users/:id/<action>, /auth/floor/workers/:id/<action>) ----

export const OFFICE_ACTIONS = ['suspend', 'reactivate', 'deactivate'] as const
export type OfficeAction = (typeof OFFICE_ACTIONS)[number]
export const FLOOR_ACTIONS = ['deactivate', 'reactivate'] as const
export type FloorAction = (typeof FLOOR_ACTIONS)[number]
export type UsersBulk = { audience: 'office'; action: OfficeAction } | { audience: 'floor'; action: FloorAction }

/**
 * Which selected office people an action reaches (the API's status machine: suspend an active person, reactivate a
 * suspended one, deactivate anyone not deactivated yet), never oneself or the tenant's last administrator, and never an
 * Owner by a viewer who is not one (gh-b-1).
 */
export function officeReach(action: OfficeAction, selected: readonly User[], context: { me: string; can: UsersAbilities; users: readonly User[]; roles: readonly Role[] | null }): BulkReach<User> {
  // gh-b-1: never an Owner by a viewer who is not one (only an Owner changes an Owner's access).
  const ownerOnly = (user: User) => ownerOnlyFor(user.id, context.me, context.users, context.roles)
  const keeps = (user: User) => user.id !== context.me && !(context.roles && isLastAdmin(user.id, context.users, context.roles)) && !ownerOnly(user)
  if (action === 'suspend') return reachOf(selected, (user) => user.status === 'ACTIVE' && keeps(user), { held: context.can.suspend ? null : 'right.users_suspend', none: 'users.bulk.held.suspend' })
  if (action === 'reactivate') return reachOf(selected, (user) => user.status === 'SUSPENDED' && !ownerOnly(user), { held: context.can.reactivate ? null : 'right.users_reactivate', none: 'users.bulk.held.reactivate' })
  return reachOf(selected, (user) => user.status !== 'DEACTIVATED' && keeps(user), { held: context.can.deactivate ? null : 'right.users_deactivate', none: 'users.bulk.held.deactivate' })
}

/** Which selected floor workers an action reaches: deactivate the active ones, reactivate the inactive ones. */
export function floorReach(action: FloorAction, selected: readonly Worker[], can: UsersAbilities): BulkReach<Worker> {
  const held = can.manageWorkers ? null : 'right.workers_manage'
  return action === 'deactivate'
    ? reachOf(selected, (worker) => worker.status === 'ACTIVE', { held, none: 'users.bulk.held.workerDeactivate' })
    : reachOf(selected, (worker) => worker.status === 'INACTIVE', { held, none: 'users.bulk.held.workerReactivate' })
}

// ---- invite people ----

export interface InvitePerson {
  name: string
  email: string
}

export interface InviteDraft {
  people: InvitePerson[]
  roleIds: string[]
  scope: ScopeChoice
  locale: string
  /** B-W2b-180 (design pop:invite "until (optional, W2b)"): the last day the invite's roles last ('YYYY-MM-DD'; '' = no end). */
  until?: string
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** A name from an address's local part: "marco.rossi@…" → "Marco Rossi". */
export function nameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? ''
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
}

/** Addresses pasted into one field ("a@example.com, b@example.com; c@example.com") as people rows. */
export function peopleFromPaste(text: string): InvitePerson[] {
  return text
    .split(/[\s,;]+/)
    .map((part) => part.trim().replace(/^<|>$/g, ''))
    .filter((part) => EMAIL.test(part))
    .map((email) => ({ email, name: nameFromEmail(email) }))
}

/**
 * gh-b-3 (B5): the addresses an invite refuses — an active or a suspended person's. The API invites an invited person again
 * (a new link: the old one lapsed, or the window closed before Copy) and a deactivated one (they come back).
 */
export const takenEmails = (users: readonly Pick<User, 'email' | 'status'>[]): string[] =>
  users.filter((user) => user.status === 'ACTIVE' || user.status === 'SUSPENDED').map((user) => user.email)

/** gh-b-3 (B20): the office roles an administrator may pick — an archived role is given to nobody (the API refuses it). */
export const givableRoles = (roles: readonly Role[] | null): Role[] => (roles ?? []).filter((role) => role.audience === 'office' && role.archivedAt === null)

/** gh-b-3 (B20): why a role is held for this giver — a role that sees prices is given only by an Owner (B-CP-011). */
export const giveRoleHeld = (role: Pick<Role, 'grains'>, giverIsOwner: boolean): string | null => (seesPrices(role.grains) && !giverIsOwner ? 'user.held.ownerGivesPrices' : null)

/**
 * What somebody is missing when they come here to invite a second person: the address says it by one of these names, and the role that may do
 * it stands first and ticked. A fixed list: no link ticks another right.
 */
const INVITE_FOR: Readonly<Record<string, string>> = { releaseLots: 'quality.lots.release' }
/** The role with that right and the fewest others, of those that can be given; null: none, or nothing was asked. */
export function roleInvitedFor<R extends Pick<Role, 'permissions'>>(roles: readonly R[], what: string | null | undefined): R | null {
  const right = what && Object.hasOwn(INVITE_FOR, what) ? INVITE_FOR[what]! : null
  if (!right) return null
  return roles.filter((role) => role.permissions.includes(right)).sort((a, b) => a.permissions.length - b.permissions.length)[0] ?? null
}

/** Field → message key ("people.0.email": the first person's address). */
export function inviteProblems(draft: InviteDraft, existing: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  const taken = new Set(existing.map((email) => email.toLowerCase()))
  const seen = new Set<string>()
  const people = draft.people.filter((person) => person.name.trim() !== '' || person.email.trim() !== '')
  if (people.length === 0) out.people = 'users.invite.nobody'
  draft.people.forEach((person, index) => {
    if (person.name.trim() === '' && person.email.trim() === '') return
    const email = person.email.trim().toLowerCase()
    if (!EMAIL.test(email)) out[`people.${index}.email`] = 'form.email'
    else if (taken.has(email)) out[`people.${index}.email`] = 'users.invite.exists'
    else if (seen.has(email)) out[`people.${index}.email`] = 'users.invite.twice'
    seen.add(email)
    if (person.name.trim() === '') out[`people.${index}.name`] = 'form.required'
  })
  if (draft.roleIds.length > 0 && !draft.scope.allCompanies && draft.scope.companyIds.length === 0) out.scope = 'users.invite.scopeNeeded'
  return out
}

export const invitees = (draft: InviteDraft) => draft.people.filter((person) => person.email.trim() !== '')

// ---- add a floor worker ----

export interface WorkerDraft {
  displayName: string
  locale: string
  employeeCode: string
  siteId: string
  roleIds: string[]
  /** "I work here too": the person of the office who fills this in. */
  self?: boolean
}

// ── W1-BGF (the W1 browser stages' repair): what the admin typed survives the site list arriving ──
/** A new worker's empty form: the first site, Italian on the tablet. */
export function blankWorkerDraft(sites: readonly { id: string }[]): WorkerDraft {
  return { displayName: '', locale: 'it', employeeCode: '', siteId: sites[0]?.id ?? '', roleIds: [] }
}

/** The site list arrived (or changed) while the form is open: it fills an empty site, never what was typed or picked. */
export function workerDraftWithSites(draft: WorkerDraft, sites: readonly { id: string }[]): WorkerDraft {
  if (draft.siteId && sites.some((site) => site.id === draft.siteId)) return draft
  return { ...draft, siteId: sites[0]?.id ?? '' }
}
// ── end W1-BGF ──

/** `givesRoles`: the reader may give floor roles. Then one is asked for: without a role the tablet lets nobody work. */
export function workerProblems(draft: WorkerDraft, givesRoles = false): Record<string, string> {
  const out: Record<string, string> = {}
  if (draft.displayName.trim() === '') out.displayName = 'form.required'
  if (!draft.siteId) out.siteId = 'form.required'
  if (draft.employeeCode.trim().length > 32) out.employeeCode = 'form.tooLong'
  if (givesRoles && draft.roleIds.length === 0) out.roles = 'users.worker.roleNeeded'
  return out
}

/** The badge is made with the press that adds the worker: who may give codes, and nothing of the new worker has to be read first. */
export const badgeAtOnce = (made: Pick<SavedWorker, 'sameName' | 'language' | 'badge'>, can: Pick<UsersAbilities, 'credentials'>): boolean => can.credentials === true && !made.badge && !made.sameName && made.language?.state !== 'WAITS'
/** "I work here too": while no worker has this person's name. */
export const mayBeMe = (model: Pick<UsersViewModel, 'meName' | 'workers'>): boolean => !!model.meName?.trim() && !(model.workers.items ?? []).some((worker) => worker.displayName.trim().toLowerCase() === model.meName!.trim().toLowerCase())

/** The floor languages a worker may speak on a tablet (PLT-062): the office two and the floor's common ones. */
export const FLOOR_LOCALES = ['it', 'en', 'ro', 'sq', 'ar', 'zh', 'ur', 'bn'] as const
