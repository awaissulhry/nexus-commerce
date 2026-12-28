/**
 * The business a test works in.
 *
 * Live runs with business profiles ON (NEXUS_WORKSPACES_ENABLED=1). There no code works without a business: a request gets it
 * from `lib/workspace-hook.ts`, a cron from `lib/cron/clustered.ts`, a queued job from `lib/workspace-jobs.ts`. A test that calls
 * a service or a route directly stands in the place of that caller, so it names the business itself.
 *
 *     testsInBusiness()                 // once, at the top of the file
 *
 * Not for a door that comes WITHOUT a business on live (a sign-in callback, a message from a channel, a timer of the process):
 * call that one bare, or the test hides that the door lost its business.
 */
import { aroundAll } from 'vitest'
import { LEGACY_WORKSPACE_ID, withWorkspace, type WorkspaceContext } from '../lib/workspace-context.js'

/** What a cron or a queued job gives the code: a business, and nobody who pressed. */
export const TEST_BUSINESS: WorkspaceContext = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }

/** What the request of a signed-in person gives the code. */
export const TEST_PERSON: WorkspaceContext = { ...TEST_BUSINESS, actorUserId: 'test-person', membershipId: 'test-member', membershipVersion: 1, roleKeys: ['OWNER'] }

/** Every test and every hook of the file (or of the `describe` it is called in) runs in `business`. */
export function testsInBusiness(business: WorkspaceContext = TEST_BUSINESS): void {
  aroundAll((runSuite) => withWorkspace(business, runSuite))
}

/**
 * For a test with a faked database: what the live-update bus reads before it hands an event to an open page (profiles ON,
 * `deliverVerified` in `lib/events/bus.ts`). The page belongs to `person`, whose access is good.
 */
export function openPageRows(person: WorkspaceContext = TEST_PERSON) {
  return {
    workspaceMembership: { findMany: async ({ where }: { where: { id: { in: string[] }; workspaceId: string } }) =>
      where.workspaceId === person.workspaceId && where.id.in.includes(person.membershipId!) ? [{ id: person.membershipId, userId: person.actorUserId, version: person.membershipVersion }] : [] },
    userSession: { findMany: async () => [] },
  }
}

/** Let the bus finish that check. With profiles OFF an event is there at once; with profiles ON it comes right after the check. */
export const eventsHandedOver = () => new Promise<void>((resolve) => { setTimeout(resolve, 5) })
