import { signsOnFloor } from '@nexus/factory-domain/auth/floor/first-pin'
import { badgeHint, newBadgeCode, printedBadgeCode } from '@nexus/factory-domain/auth/floor/badge'
import { ForbiddenError, NotFoundError, said } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { issueBadgeInCommand, type TellPin, type ToldPin } from '../../../platform/auth/floor/workers'
import { may, officeOf, refuse, type Placed } from '../employees/access'
import { nameOf } from '../employees/store'
import { WORKERS_CREDENTIALS, type StepUp } from './access'
import type { BadgePaper, PinToTell } from './contract'

/**
 * Badges for the paper. The code of a badge is made here, printed once and never kept: the database holds its hash (the badge that is
 * printed IS the one that signs in). So a badge is never "printed again": each paper is a new badge and the one before it stops.
 *
 *   POST /people/everybody/badges   { workerIds }: a new badge for each, on one sheet, all or none, in one command. workers.credentials
 *                                   over each worker and a fresh code; never one's own.
 *
 * A new badge is a new PIN: the worker chooses it with the badge. Who signs with the PIN (a technician, an inspector, a team leader) gets one
 * told instead: `pins` names them, once, for the office to say.
 *
 * The codes and the PINs are minted before the command and join the answer after it: the command's input, result, receipt and audit hold none.
 */

export interface MintedBadge {
  readonly id: string
  readonly code: string
}
export const mintBadges = (count: number): MintedBadge[] => Array.from({ length: count }, () => ({ id: newId(), code: newBadgeCode() }))

/** One badge as the paper prints it; on a repeat of the press the code is gone. */
export const paperOf = (badge: { readonly workerId: string; readonly name: string; readonly place: string; readonly hint: string }, code: string | null): BadgePaper => ({
  ...badge,
  code,
  printed: code === null ? null : printedBadgeCode(code),
})

/** The papers of what a command stored, in its order. A receipt's answer names badges of the first press: their codes are not these. */
export const papersOf = (stored: readonly { readonly workerId: string; readonly name: string; readonly place: string; readonly hint: string }[], minted: readonly MintedBadge[], replayed: boolean): BadgePaper[] =>
  stored.map((badge, index) => paperOf(badge, replayed ? null : minted[index]!.code))

export interface BadgedWorker extends Placed {
  readonly id: string
  /** The name on the paper: the whole name of the record, else the name the floor shows. */
  readonly name: string
}

/** Issues one minted badge in the command; what the receipt may keep of it. `told`: the PIN of a worker whose role signs. */
export async function badgeInCommand(tools: Pick<CommandTools, 'tx' | 'now' | 'audit'>, actorId: string, worker: BadgedWorker, siteName: string, minted: MintedBadge, told: ToldPin | null) {
  await issueBadgeInCommand(tools, actorId, worker, minted.id, minted.code, told)
  return { workerId: worker.id, name: worker.name, place: siteName, hint: badgeHint(minted.code) }
}

/** A PIN for each badge whose worker signs, in the badges' order; the others choose their own. */
export const pinsFor = (signs: readonly boolean[], tellPin: TellPin, employeeCodes: readonly (string | null)[] = []): Promise<(ToldPin | null)[]> =>
  Promise.all(signs.map((one, index) => (one ? tellPin({ employeeCode: employeeCodes[index] ?? null }) : null)))

/** The PINs the office tells now; on a repeat of the press they are gone, as the codes are. */
export const pinsToTell = (stored: readonly { readonly workerId: string; readonly name: string }[], told: readonly (ToldPin | null)[], replayed: boolean): PinToTell[] =>
  stored.flatMap((badge, index) => (told[index] ? [{ workerId: badge.workerId, name: badge.name, pin: replayed ? null : told[index]!.pin }] : []))

export async function newBadges(caller: CommandCaller, body: { readonly workerIds: readonly string[] }, stepUp: StepUp, tellPin: TellPin, idempotencyKey?: string) {
  const context = officeOf(caller)
  const ids = [...new Set(body.workerIds)]
  const known = await caller.withClient((client) => client.worker.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, siteId: true, userId: true, employeeCode: true, roles: { where: { endedAt: null, role: { audience: 'FLOOR' } }, select: { role: { select: { permissions: true } } } } } }))
  if (known.length !== ids.length || known.some((worker) => !may(context, 'workers.view', worker))) throw new NotFoundError('Worker not found.')
  if (known.some((worker) => !may(context, WORKERS_CREDENTIALS, worker))) throw new ForbiddenError('The badges of this site are printed by who keeps them.', 'I badge di questo stabilimento li stampa chi li gestisce.')
  if (known.some((worker) => worker.userId !== null && worker.userId === context.actorId)) throw new ForbiddenError('One of them is you: another administrator prints your badge.', 'Una di queste persone sei tu: il tuo badge lo stampa un altro amministratore.')
  stepUp()
  const minted = mintBadges(ids.length)
  const inOrder = ids.map((id) => known.find((worker) => worker.id === id)!)
  const told = await pinsFor(inOrder.map((worker) => signsOnFloor(worker.roles.map((entry) => entry.role))), tellPin, inOrder.map((worker) => worker.employeeCode))
  const { result, replayed } = await command(caller, { name: 'people.printBadges', idempotencyKey, input: { workerIds: ids } }, async (tools) => {
    const workers = await tools.tx.worker.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, siteId: true, displayName: true, status: true, site: { select: { name: true } }, employee: { select: { firstName: true, lastName: true } } } })
    const badges = []
    for (const [index, id] of ids.entries()) {
      const worker = workers.find((row) => row.id === id)!
      if (worker.status !== 'ACTIVE') refuse('SIGN_IN_OFF', said(`The floor sign-in of ${worker.displayName} is switched off: open it again first.`, `L’accesso in reparto di ${worker.displayName} è spento: prima riaprilo.`))
      badges.push(await badgeInCommand(tools, context.actorId, { ...worker, name: worker.employee ? nameOf(worker.employee) : worker.displayName }, worker.site.name, minted[index]!, told[index]!))
    }
    return { badges }
  })
  return { badges: papersOf(result.badges, minted, replayed), pins: pinsToTell(result.badges, told, replayed) }
}
