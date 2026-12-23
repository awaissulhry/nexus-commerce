import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { can } from '@nexus/factory-domain/core/permissions'
import { clearedBy, isPaperWait, type ReleaseWait } from '@nexus/factory-domain/quality/release/basket'
import { heldRolesOf } from '../../../platform/auth/roles/access'
import { floorGrantsOf, isLiveSession } from '../../../platform/auth/floor/store'
import { MAX_PEOPLE } from '../../../platform/notifications/fan-out'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { workerNames } from '../../production/scans/store'
import { scanSubjectFor } from '../../production/settings/subject'
import { identityOf, makerCheck, samePerson, type Identity } from './facts'
import { makersOf, type Reader } from './store'

/**
 * Who can clear what a checked basket's release waits for, by name, for the phone's and the office's "Who can do it now" — read with the
 * tenant's system view, after the caller's own wall over the basket:
 *
 *   a paper        the office people whose role keeps it (certificates, declarations), over the work order's company, site and customer
 *   the release    who may release it as the second person: never the person who signed the check, never a maker of the garments; the
 *                  office people, and the floor's inspectors signed in at the site now
 *
 * An office person is named: they are asked to do something. A worker is named to a phone only where the site's records name workers, to the
 * office only through the worker gate; elsewhere the answer says that an inspector is signed in, without the name.
 */

const SHOWN = 3

export interface Clearer {
  readonly name: string | null
  readonly where: 'OFFICE' | 'SIGNED_IN'
}

export interface WaitPeople {
  readonly people: Clearer[]
  /** When the office people were told (their notification); null: nobody was, or not yet. */
  readonly toldAt: Date | null
}

export interface WaitPlace {
  readonly tenantId: string
  readonly workOrderId: string
  readonly number: string
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string | null
}

export async function whoClears(
  db: Reader,
  place: WaitPlace,
  input: { /** Null: the check is not signed yet, so nobody was told. */ readonly inspectionId: string | null; readonly inspector: Identity; readonly codes: readonly ReleaseWait['code'][]; readonly reader: 'FLOOR' | 'OFFICE'; readonly now: Date },
): Promise<Map<ReleaseWait['code'], WaitPeople>> {
  const answer = new Map<ReleaseWait['code'], WaitPeople>()
  if (input.codes.length === 0) return answer
  const record = { companyId: place.companyId, siteId: place.siteId, ...(place.partyId ? { partyId: place.partyId } : {}) }
  const users = await db.user.findMany({ where: { status: 'ACTIVE' }, orderBy: { displayName: 'asc' }, take: MAX_PEOPLE, select: { id: true, displayName: true } })
  const roles = await heldRolesOf(db, users.map((user) => user.id), input.now)
  const holders = (code: ReleaseWait['code']) =>
    users.filter((user) => can({ audience: 'office', tenantId: place.tenantId, userId: user.id, grants: sessionGrants({ requireMfa: false }, roles.get(user.id) ?? [], true) }, clearedBy(code), record))
  const told = input.inspectionId === null ? null : await db.notification.findFirst({ where: { eventType: 'quality.release_waits', recordType: 'Inspection', recordId: input.inspectionId }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } })
  const makers = input.codes.every(isPaperWait) ? null : await makersOf(db, place.workOrderId)
  const mayRelease = (who: Identity) => makers !== null && !samePerson(who, input.inspector) && !makerCheck(who, makers, place.number).made

  for (const code of new Set(input.codes)) {
    if (isPaperWait(code)) {
      answer.set(code, { people: holders(code).slice(0, SHOWN).map((user) => ({ name: user.displayName, where: 'OFFICE' as const })), toldAt: told?.createdAt ?? null })
      continue
    }
    const people: Clearer[] = []
    if (code === 'SECOND_PERSON') {
      const sessions = (await db.floorSession.findMany({ where: { siteId: place.siteId, endedAt: null }, select: { workerId: true, endedAt: true, idleExpiresAt: true, endsAt: true } })).filter((session) => isLiveSession(session, input.now))
      const workers = await db.worker.findMany({ where: { id: { in: [...new Set(sessions.map((session) => session.workerId))] }, status: 'ACTIVE' }, select: { id: true, pinMustChange: true } })
      const signedIn: string[] = []
      for (const worker of workers) {
        const grants = await floorGrantsOf(db, worker, { companyId: place.companyId, siteId: place.siteId })
        if (can({ audience: 'floor', tenantId: place.tenantId, siteId: place.siteId, grants }, clearedBy(code), record) && mayRelease(await identityOf(db, { workerId: worker.id, userId: null }))) signedIn.push(worker.id)
      }
      const names = await workerNames(db, signedIn)
      const gate = input.reader === 'OFFICE' ? (await workerGatesFor(db, [place.siteId])).at(place.siteId) : null
      const named = input.reader === 'FLOOR' ? (await scanSubjectFor(db, place.siteId)) === 'WORKER' : gate!.open
      people.push(...signedIn.map((id) => ({ name: named ? (gate ? gate.name(id, names) : (names.get(id) ?? null)) : null, where: 'SIGNED_IN' as const })))
    }
    for (const user of holders(code)) {
      if (people.length >= SHOWN) break
      if (mayRelease(await identityOf(db, { workerId: null, userId: user.id }))) people.push({ name: user.displayName, where: 'OFFICE' })
    }
    answer.set(code, { people: people.slice(0, SHOWN), toldAt: code === 'SECOND_PERSON' ? (told?.createdAt ?? null) : null })
  }
  return answer
}
