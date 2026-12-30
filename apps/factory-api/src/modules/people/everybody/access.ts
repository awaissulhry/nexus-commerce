import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { holds, reachesEveryParty, type Permission } from '@nexus/factory-domain/core/permissions'
import { PEOPLE_EMPLOYEES_MANAGE, PEOPLE_VIEW } from '@nexus/factory-domain/people/employees/permissions'
import { PEOPLE_LEAVERS_MANAGE } from '@nexus/factory-domain/people/leavers/permissions'
import { PEOPLE_TEAMS_MANAGE } from '@nexus/factory-domain/people/teams/permissions'
import { actorOf, type OfficeContext } from '../../../core/context'
import { may, type Placed } from '../employees/access'

/**
 * Who sees and does what on People › Everybody. Three registers stand in one list, each behind its own right, as on their old pages:
 * the staff records (people.view), the floor workers (workers.view) and the office logins (users.view, and only for who reaches every
 * customer). No right is made here and none is widened: a row shows the acts its reader could do before, on another page.
 */

export const WORKERS_VIEW: Permission = 'workers.view'
export const WORKERS_MANAGE: Permission = 'workers.manage'
export const WORKERS_ROLES: Permission = 'workers.roles'
export const WORKERS_CREDENTIALS: Permission = 'workers.credentials'

export const seesLogins = (context: OfficeContext): boolean => {
  const actor = actorOf(context)
  return holds(actor, 'users.view') && reachesEveryParty(actor, 'users.view')
}

const everyCustomer = (context: OfficeContext, permission: Permission): boolean => {
  const actor = actorOf(context)
  return holds(actor, permission) && reachesEveryParty(actor, permission)
}

export interface LoginRights {
  readonly view: boolean
  readonly invite: boolean
  readonly pause: boolean
  readonly reopen: boolean
  readonly newPhone: boolean
  readonly close: boolean
}

export const loginRights = (context: OfficeContext): LoginRights => ({
  view: seesLogins(context),
  invite: everyCustomer(context, 'users.invite') && holds(actorOf(context), 'roles.assign'),
  pause: everyCustomer(context, 'users.suspend'),
  reopen: everyCustomer(context, 'users.reactivate'),
  newPhone: everyCustomer(context, 'users.resetPassword'),
  close: everyCustomer(context, 'users.deactivate'),
})

/** The list opens for who reads any of the three registers. */
export function assertReader(context: OfficeContext): void {
  const actor = actorOf(context)
  if (!holds(actor, PEOPLE_VIEW) && !holds(actor, WORKERS_VIEW) && !seesLogins(context)) throw new ForbiddenError('The people of the factory are read by who keeps them.', 'Le persone della fabbrica le legge chi le gestisce.')
}

export const mayKeepRecords = (context: OfficeContext, place: Placed): boolean => may(context, PEOPLE_EMPLOYEES_MANAGE, place)
/** Making a floor sign-in is three acts of one hand: the worker, the floor role and the badge. */
export const mayGiveFloor = (context: OfficeContext, place: Placed): boolean => may(context, WORKERS_MANAGE, place) && may(context, WORKERS_ROLES, place) && may(context, WORKERS_CREDENTIALS, place)
export const mayMoveTeams = (context: OfficeContext, place: Placed): boolean => may(context, PEOPLE_TEAMS_MANAGE, place)
export const mayEndWork = (context: OfficeContext, place: Placed): boolean => may(context, PEOPLE_LEAVERS_MANAGE, place)

/** The fresh code of a step-up, asked by the route (it holds the sign-in core). */
export type StepUp = () => void
