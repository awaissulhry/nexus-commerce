import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { DEMO_USER } from '../../../../shell/design-data'
import { ASSIGNMENTS, COMPANIES, inShell, PREFIX, ROLES, SITES, USERS, WORKERS } from '../../shared/fixtures'
// ---- B-TH-269: the person's docked thread in the design cases (notes only — W03; docked CLOSED by the view — R-10) ----
import { designDockedThread } from '../../../_shared/record-frame/fixtures'
import { failed, loaded, loading, STEP_UP_CLOSED } from '../../shared/model'
import type { UserRecordModel, WorkerRecordModel } from './model'
import { UserRecordView } from './view/UserRecordView'
import { DEMO_PERSON_SESSIONS } from '../../../me/sessions/fixtures'
import { UserSessionsTab, type UserSessionsModel } from './sessions/view/UserSessionsTab'
import { WorkerRecordView } from './view/WorkerRecordView'

/**
 * SCR-011 a person's record: an office person (made-up, example.com) and a floor worker (invented name and badge). B-TH-269: each
 * with its thread docked CLOSED beside the tabs (notes only; the band's Thread button shows it); `thread: false` — a person without
 * users.view / workers.view beside threads.read: no thread, no Thread button.
 */

type Case = { kind: 'user'; model: UserRecordModel; sessions?: UserSessionsModel | null; thread?: false } | { kind: 'worker'; model: WorkerRecordModel; thread?: false }

const companies = COMPANIES.map((company) => ({ id: company.id, name: company.legalName, sites: company.sites.map((site) => ({ id: site.id, name: site.name })) }))
const CAN = { suspend: true, reactivate: true, deactivate: true, resetPassword: true, assign: true }
const dora = USERS[3]!
const PRICED = ROLES.find((role) => role.audience === 'office' && role.grains.includes('price') && role.key !== 'owner')!
const PLAIN = ROLES.find((role) => role.audience === 'office' && role.grains.length === 0 && role.permissions.length > 0)!
const user = (over: Partial<UserRecordModel> = {}): Case => ({
  kind: 'user',
  model: { prefix: PREFIX, tab: 'roles', user: dora, me: DEMO_USER.id, assignments: loaded(ASSIGNMENTS), roles: ROLES, companies, can: CAN, lastAdmin: false, stepUp: STEP_UP_CLOSED, ...over },
})
/** Prices of one company beside a role without money for every company. */
const MONEY_FURTHER = [
  { ...ASSIGNMENTS[0]!, id: 'further-1', roleId: PRICED.id, roleKey: PRICED.key, roleName: PRICED.name, allCompanies: false, companyIds: [companies[0]!.id], siteIds: [], partyIds: [] },
  { ...ASSIGNMENTS[0]!, id: 'further-2', roleId: PLAIN.id, roleKey: PLAIN.key, roleName: PLAIN.name, allCompanies: true, companyIds: [], siteIds: [], partyIds: [] },
]
const SESSIONS: UserSessionsModel = { prefix: PREFIX, name: dora.displayName, self: false, read: { state: 'ok', sessions: DEMO_PERSON_SESSIONS }, confirm: null, notice: null }
const sessionsCase = (over: Partial<UserSessionsModel> = {}, record: Partial<UserRecordModel> = {}): Case => ({ ...(user({ tab: 'sessions', ...record }) as Extract<Case, { kind: 'user' }>), sessions: { ...SESSIONS, ...over } })
const anna = WORKERS[0]!
const worker = (over: Partial<WorkerRecordModel> = {}): Case => ({
  kind: 'worker',
  model: { prefix: PREFIX, tab: 'badge', worker: anna, siteName: SITES[0]!.name, floorRoles: ROLES.filter((role) => role.audience === 'floor'), me: DEMO_USER.id, can: { manage: true, credentials: true, roles: true }, stepUp: STEP_UP_CLOSED, ...over },
})

function RecordDesign({ model }: { model: Case }) {
  if (model.kind === 'user') {
    const person = model.model.user
    // B-TH-269: the person's thread, notes only (no party), with threads.read and users.view.
    const thread = person && model.thread !== false ? designDockedThread({ recordType: 'User', record: person.displayName, party: null }) : null
    // B-W2b-413: Sessions & sign-ins (users.sessions.manage): null = the person may not see them (no tab).
    const sessions = model.sessions === null ? null : createElement(UserSessionsTab, { model: model.sessions ?? SESSIONS })
    return inShell(`/admin/users/${person?.id ?? 'x'}`, createElement(UserRecordView, { model: model.model, thread, sessions }))
  }
  const person = model.model.worker
  // B-TH-269: the worker's thread, notes only (no party), with threads.read and workers.view.
  const thread = person && model.thread !== false ? designDockedThread({ recordType: 'Worker', record: person.displayName, party: null }) : null
  return inShell(`/admin/users/floor/${person?.id ?? 'x'}`, createElement(WorkerRecordView, { model: model.model, thread }))
}

export const designScreen = defineDesignScreen<Case>({
  screen: 'SCR-011',
  title: "A person's record: roles and scope, badge and PIN",
  view: RecordDesign,
  cases: [
    { id: 'roles', label: 'Office: roles & scope', model: user(), note: 'Role × where × when; what they can do in sentences with their money sight; an ended role stays listed.' },
    {
      id: 'roles-money-further',
      label: 'Office: two roles that do not go together',
      model: user({ assignments: loaded(MONEY_FURTHER) }),
      note: 'One shows money of one company only, the other reaches every company: which two, why, and the two ways out.',
    },
    { id: 'give-role', label: 'Office: give a role', model: user({ dialog: 'give-role' }), note: 'The summary says when the role raises rights: the API then asks for a fresh code.' },
    { id: 'give-role-step-up', label: 'Office: give a role, fresh code', model: user({ dialog: 'give-role', busy: true, stepUp: { open: true, busy: false, sentence: 'stepUp.sentence.giveRole', problem: null } }) },
    { id: 'roles-selected', label: 'Office: two roles ticked, End 2', model: user({ selected: [ASSIGNMENTS[0]!.id, ASSIGNMENTS[1]!.id] }), note: 'Both live: End 2. Shift-click ticks a range; x ticks the focused row.' },
    { id: 'roles-selected-ended', label: 'Office: a live and an ended role ticked, End 1', model: user({ selected: [ASSIGNMENTS[0]!.id, ASSIGNMENTS[2]!.id] }), note: 'An ended role stays listed and cannot end again: End reaches the live one.' },
    { id: 'end-roles', label: 'Office: end 2 roles, one confirm', model: user({ selected: [ASSIGNMENTS[0]!.id, ASSIGNMENTS[1]!.id], dialog: 'end-roles' }), note: 'One fresh code covers both calls (the API ends one assignment per call).' },
    { id: 'end-roles-result', label: 'Office: the result notice, one refused', model: user({ notice: { key: 'user.bulk.done.end', tone: 'warning', params: { count: 1 }, refused: [{ name: 'Finance', problem: 'problem.conflict' }] } }) },
    { id: 'roles-self', label: 'Office: my own roles, End held', model: user({ user: USERS[0]!, selected: [ASSIGNMENTS[0]!.id] }), note: 'Nobody ends their own roles: held with the reason.' },
    { id: 'profile', label: 'Office: profile and danger zone', model: user({ tab: 'profile' }) },
    { id: 'no-mail', label: 'Office: no mail reaches this person, and the news of the bank account did not', model: user({ tab: 'profile', blockedHref: '/w/SEED/admin/connections?view=blocked', user: { ...USERS[1]!, noMail: { why: 'BLOCKED', since: '2026-12-22T09:00:00Z' }, newsMissed: { since: '2026-12-23T16:00:00Z', company: 'Seed A' } } }), note: 'They cannot know it themselves: what to do stands beside it.' },
    { id: 'no-mail-back', label: 'Office: the last mail came back', model: user({ tab: 'profile', user: { ...USERS[1]!, noMail: { why: 'CAME_BACK', since: '2026-12-22T09:00:00Z' }, newsMissed: null } }) },
    { id: 'last-admin', label: 'Office: the last administrator', model: user({ tab: 'profile', user: USERS[1]!, lastAdmin: true, assignments: loaded([]) }), note: 'Suspend and Deactivate are held before the click: the tenant keeps one administrator.' },
    { id: 'self', label: 'Office: my own record', model: user({ tab: 'profile', user: USERS[0]!, assignments: loaded([]) }), note: 'Nobody suspends, deactivates or gives roles to themselves.' },
    { id: 'suspend', label: 'Office: suspend', model: user({ tab: 'profile', dialog: 'suspend' }) },
    { id: 'deactivate', label: 'Office: deactivate', model: user({ tab: 'profile', dialog: 'deactivate' }) },
    { id: 'sign-in-link', label: 'Office: new sign-in link (owr-b-95)', model: user({ tab: 'profile', dialog: 'sign-in-link' }), note: 'By mail when mail can go; else the link once, here (the Owner’s 12-05 A). A fresh code first.' },
    {
      id: 'sign-in-link-by-hand',
      label: 'Office: new sign-in link, mail off (owr-b-95)',
      model: user({ tab: 'profile', dialog: 'sign-in-link', signInLink: { link: 'http://localhost:3300/reset-password#token=made-up-sign-in-token', expiresAt: '2026-12-08T22:00:00.000Z' } }),
      note: 'Shown once, in this window only; Copy; Done forgets it.',
    },
    { id: 'suspended', label: 'Office: a suspended person', model: user({ tab: 'profile', user: USERS[5]! }) },
    { id: 'invited', label: 'Office: invited, not joined', model: user({ tab: 'profile', user: USERS[4]!, assignments: loaded([]) }) },
    { id: 'no-role', label: 'Office: no role', model: user({ user: USERS[6]!, assignments: loaded([]) }) },
    // B-TH-269: Activity went (its tools in the thread's "⋯"); the thread docks closed (R-10), the band's Thread button shows it.
    { id: 'thread-closed', label: 'Office: the thread docked closed', model: user({ tab: 'profile' }), note: 'R-10: notes about a person dock closed; Thread or ⌘J shows them (users.view beside threads.read).' },
    { id: 'no-thread', label: 'Office: without users.view, no thread', model: { ...user({ tab: 'profile' }), thread: false } as Case, note: 'B-TH-005: no thread and no Thread button without the right to view the person.' },
    { id: 'given', label: 'Office: role given', model: user({ notice: { key: 'user.done.given', tone: 'success', params: { role: 'Planner' } } }) },
    { id: 'not-found', label: 'Office: not found', model: user({ user: null, problem: 'problem.notFound', assignments: failed('problem.notFound') }) },
    { id: 'loading', label: 'Office: loading', model: user({ user: null, assignments: loading() }) },
    // B-W2b-413: Sessions & sign-ins › Signed in now (PLT-064).
    { id: 'w2b-413-sessions', label: 'Office: signed in now', model: sessionsCase(), note: 'Device, place, started, last used; End all sessions with an optional reason. Rows only: no figure about the person.' },
    { id: 'w2b-413-sessions-confirm', label: 'Office: end all sessions?', model: sessionsCase({ confirm: { busy: false, problem: null } }) },
    { id: 'w2b-413-sessions-ended', label: 'Office: sessions ended', model: sessionsCase({ read: { state: 'ok', sessions: [] }, notice: { key: 'person.done', tone: 'success', params: { count: 2, name: dora.displayName } } }) },
    { id: 'w2b-413-sessions-none', label: 'Office: not signed in anywhere', model: sessionsCase({ read: { state: 'ok', sessions: [] } }), note: 'End all sessions held with why.' },
    { id: 'w2b-413-sessions-self', label: 'Office: my own sessions here', model: sessionsCase({ self: true, name: USERS[0]!.displayName, read: { state: 'loading' } }, { user: USERS[0]! }), note: 'Not read here: my own sessions are on My profile (a link); End all held with why.' },
    { id: 'w2b-413-sessions-loading', label: 'Office: sessions loading', model: sessionsCase({ read: { state: 'loading' } }) },
    { id: 'w2b-413-sessions-error', label: 'Office: sessions not available', model: sessionsCase({ read: { state: 'failed', problem: 'session.problem.unavailable' } }) },
    { id: 'w2b-413-sessions-no-right', label: 'Office: without the right to see sessions', model: { ...user({ tab: 'sessions' }), sessions: null } as Case, note: 'No Sessions & sign-ins tab (the address falls back to Profile).' },
    { id: 'worker-badge', label: 'Floor: badge & PIN', model: worker(), note: 'Only the badge\'s last 4; the PIN never shown, only its state.' },
    { id: 'worker-reveal-badge', label: 'Floor: a new badge, shown once', model: worker({ reveal: { kind: 'badge', value: 'DEMOBADGE0000000000000000000', printed: 'DEMO-BADG-E000-0000', owner: anna.displayName } }), note: 'Made-up code. Close is held until "I printed it" is ticked: the API keeps only a hash.' },
    { id: 'worker-reveal-pin', label: 'Floor: a reset PIN, shown once', model: worker({ reveal: { kind: 'pin', value: '000000', owner: anna.displayName } }) },
    { id: 'worker-pin-confirm', label: 'Floor: reset the PIN', model: worker({ dialog: 'pin' }) },
    { id: 'worker-roles', label: 'Floor: change floor roles', model: worker({ dialog: 'roles' }) },
    { id: 'worker-locked', label: 'Floor: locked out, no badge', model: worker({ worker: { ...WORKERS[2]!, badge: null } }) },
    { id: 'worker-profile', label: 'Floor: profile', model: worker({ tab: 'profile' }) },
    { id: 'worker-no-rights', label: 'Floor: without credentials rights', model: worker({ can: { manage: false, credentials: false, roles: false } }) },
    { id: 'worker-own', label: 'Floor: my own worker', model: worker({ worker: { ...anna, userId: DEMO_USER.id } }) },
    { id: 'worker-inactive', label: 'Floor: an inactive worker', model: worker({ tab: 'profile', worker: WORKERS[5]! }) },
    // B-TH-269: the worker's thread docks closed (R-10, art. 4); none without workers.view.
    { id: 'worker-thread-closed', label: 'Floor: the thread docked closed', model: worker({ tab: 'profile' }), note: 'R-10, art. 4: notes about a worker dock closed; Thread or ⌘J shows them (workers.view beside threads.read).' },
    { id: 'worker-no-thread', label: 'Floor: without workers.view, no thread', model: { ...worker({ tab: 'profile' }), thread: false } as Case },
    { id: 'worker-not-found', label: 'Floor: not found', model: worker({ worker: null, problem: 'problem.notFound' }) },
  ],
})
