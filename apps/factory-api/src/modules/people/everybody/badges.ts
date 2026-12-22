import { badgeHint, newBadgeCode, printedBadgeCode } from '@nexus/factory-domain/auth/floor/badge'
import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { issueBadgeInCommand } from '../../../platform/auth/floor/workers'
import { may, officeOf, refuse, type Placed } from '../employees/access'
import { nameOf } from '../employees/store'
import { WORKERS_CREDENTIALS, type StepUp } from './access'
import type { BadgePaper } from './contract'

/**
 * Badges for the paper. The code of a badge is made here, printed once and never kept: the database holds its hash (the badge that is
 * printed IS the one that signs in). So a badge is never "printed again": each paper is a new badge and the one before it stops.
 *
 *   POST /people/everybody/badges   { workerIds }: a new badge for each, on one sheet, all or none, in one command. workers.credentials
 *                                   over each worker and a fresh code; never one's own.
 *
 * The codes are minted before the command and join the answer after it: the command's input, result, receipt and audit hold none.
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

/** Issues one minted badge in the command; what the receipt may keep of it. */
export async function badgeInCommand(tools: Pick<CommandTools, 'tx' | 'now' | 'audit'>, actorId: string, worker: BadgedWorker, siteName: string, minted: MintedBadge) {
  await issueBadgeInCommand(tools, actorId, worker, minted.id, minted.code)
  return { workerId: worker.id, name: worker.name, place: siteName, hint: badgeHint(minted.code) }
}

export async function newBadges(caller: CommandCaller, body: { readonly workerIds: readonly string[] }, stepUp: StepUp, idempotencyKey?: string) {
  const context = officeOf(caller)
  const ids = [...new Set(body.workerIds)]
  const known = await caller.withClient((client) => client.worker.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, siteId: true, userId: true } }))
  if (known.length !== ids.length || known.some((worker) => !may(context, 'workers.view', worker))) throw new NotFoundError('Worker not found.')
  if (known.some((worker) => !may(context, WORKERS_CREDENTIALS, worker))) throw new ForbiddenError('The badges of this site are printed by who keeps them.')
  if (known.some((worker) => worker.userId !== null && worker.userId === context.actorId)) throw new ForbiddenError('One of them is you: another administrator prints your badge.')
  stepUp()
  const minted = mintBadges(ids.length)
  const { result, replayed } = await command(caller, { name: 'people.printBadges', idempotencyKey, input: { workerIds: ids } }, async (tools) => {
    const workers = await tools.tx.worker.findMany({ where: { id: { in: ids } }, select: { id: true, companyId: true, siteId: true, displayName: true, status: true, site: { select: { name: true } }, employee: { select: { firstName: true, lastName: true } } } })
    const badges = []
    for (const [index, id] of ids.entries()) {
      const worker = workers.find((row) => row.id === id)!
      if (worker.status !== 'ACTIVE') refuse('SIGN_IN_OFF', `The floor sign-in of ${worker.displayName} is switched off: open it again first.`)
      badges.push(await badgeInCommand(tools, context.actorId, { ...worker, name: worker.employee ? nameOf(worker.employee) : worker.displayName }, worker.site.name, minted[index]!))
    }
    return { badges }
  })
  return { badges: papersOf(result.badges, minted, replayed) }
}
