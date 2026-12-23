import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { actorOf } from '../../../core/context'
import { keepersReader, type Keeper } from '../../compliance/missing/keepers'

/** Who may do a step of a problem at its place, and the office people who hold every right of a step ("Ask…", "waits for the yes of…"). */

export const WORKORDERS_VIEW: Permission = 'workorders.view'
export const WORKORDERS_HOLD: Permission = 'workorders.hold'
export const CALLS_VIEW: Permission = 'production.calls.view'
export const CALLS_ANSWER: Permission = 'production.calls.answer'

/** The right at any place at all (which rows, the list's own wall says). */
export const holdsAnywhere = (context: OfficeContext, permission: Permission): boolean => context.grants.some((grant) => grant.permissions.includes(permission))

export interface ProblemPlace {
  readonly companyId: string
  readonly siteId: string
}

export const mayAt =
  (context: OfficeContext, place: ProblemPlace) =>
  (permission: Permission): boolean =>
    can(actorOf(context), permission, place)

export async function holdersReader(caller: CommandCaller, context: OfficeContext, now: Date): Promise<(permissions: readonly Permission[], companyId: string) => Keeper[]> {
  const of = await keepersReader(caller, context.tenantId, now)
  return (permissions, companyId) => {
    const [first, ...rest] = permissions.map((permission) => of(permission, companyId))
    return (first ?? []).filter((person) => person.id !== context.actorId && rest.every((list) => list.some((other) => other.id === person.id)))
  }
}
