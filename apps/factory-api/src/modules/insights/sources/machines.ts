import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { machineBrokenWords } from '@nexus/factory-domain/insights/words'
import { PLANT_JOBS_WORK } from '@nexus/factory-domain/plant/permissions'
import { KEEPS_ROLES, officePeopleWhoEach } from '../../../platform/auth/who-may'
import { contextOf } from '../../plant/access'
import { listRepairs } from '../../plant/repairs/read'
import { machineWordsFor } from '../../plant/said'
import type { Source } from './common'

/**
 * The floor calls: a machine that is reported broken, or a call for help about one, while nobody goes there (modules/plant/repairs, the
 * same list and walls as Machines & safety › Repairs). Gone with "I go". Who only sorts the reports has it until a job is made of it: from then
 * on it is for who repairs. Where nobody of the office repairs at that site (who keeps the roles does not count), it stays with who sorts: a
 * machine that is not safe is never nobody's. The machine, its place and what is wrong; never a person.
 */
export const machinesBroken: Source = async ({ caller, viewer }) => {
  const { repairs, more } = await listRepairs(caller, { doneDays: 0 })
  type Place = { readonly companyId: string; readonly siteId: string }
  const repairsAt = (actor: Actor, { companyId, siteId }: Place) => can(actor, PLANT_JOBS_WORK, { companyId, siteId })
  const sorted = repairs.filter((repair) => repair.job !== null && (repair.state === 'REPORTED' || repair.state === 'CALLED') && !repairsAt(viewer.actor, repair))
  const { tenantId } = viewer.actor
  const others = sorted.length === 0 || !tenantId ? {} : await caller.withClient((client) => officePeopleWhoEach(client, tenantId, Object.fromEntries(sorted.map((repair) => [repair.siteId, (person: Actor) => repairsAt(person, repair) && !can(person, KEEPS_ROLES)])), viewer.now))
  // Tapped and nothing typed: the symptom as this person reads it.
  const inWords = repairs.some((repair) => repair.words === null && repair.symptom) ? await caller.withClient((client) => machineWordsFor(client, contextOf(caller))) : (words: string) => words
  const candidates: AttentionCandidate[] = repairs.flatMap((repair) => {
    if (repair.state !== 'REPORTED' && repair.state !== 'CALLED') return []
    // A job somebody planned for a day is no call of the floor.
    if (repair.state === 'REPORTED' && repair.requestId === null) return []
    if ((others[repair.siteId]?.length ?? 0) > 0 && sorted.includes(repair)) return []
    const state = repair.state === 'CALLED' ? ('CALLED' as const) : repair.notSafe ? ('NOT_SAFE' as const) : ('REPORTED' as const)
    const symptom = repair.symptom ? inWords(repair.symptom.labelEn) : null
    const machine = repair.machine?.assetNumber ?? repair.station?.name ?? repair.siteCode
    const stands = repair.standsSince !== null
    return [
      {
        kind: 'MACHINE_BROKEN' as const,
        state,
        severity: state === 'NOT_SAFE' || stands || state === 'CALLED' ? ('HIGH' as const) : ('MEDIUM' as const),
        record: repair.callId ? { type: 'HelpCall', id: repair.callId, label: machine } : { type: 'MaintenanceRequest', id: repair.requestId!, label: machine },
        scope: { companyId: repair.companyId, siteId: repair.siteId, partyId: null },
        ...machineBrokenWords({ state, machine, wrong: repair.words ?? symptom ?? '-' }),
        due: null,
        since: new Date(repair.reportedAt),
        condition: [state, stands ? 'STANDS' : 'RUNS'],
      },
    ]
  })
  return { kind: 'MACHINE_BROKEN', candidates, complete: !more }
}
