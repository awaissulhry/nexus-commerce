import type { FactoryDatabase, Prisma } from '@nexus/factory-db'
import { legalProblems } from '@nexus/factory-domain/documents/legal'
import { newId } from '@nexus/factory-domain/core/ids'
import { DEPOSIT_INVOICE_WAIT_MINUTES, ownInvoicesDue } from '@nexus/factory-domain/invoicing/deposit'
import { askedAgain, turnOf } from '@nexus/factory-domain/invoicing/deposit-waits'
import { callerFor, type CommandCaller } from '../../../core/command'
import { defineCron, type CronJob } from '../../../core/cron'
import { serverClock } from '../../../core/time'
import { groupToday } from '../../../core/today'
import { companyLegalIn } from '../../../platform/documents/documents'
import { processFiles } from '../../../platform/files/service'
import { activeTenants, systemContext, tenantOf } from '../../../platform/outbox/system'
import { depositInvoiceAfterPayment } from '../../payments/deposit-invoice'
import { depositPlacesOf } from '../../payments/deposit-waiting'
import { depositsThatWait } from '../../payments/deposit-waits'
import { makeInvoiceFiles } from '../invoice-files'
import { processSdi } from '../sdi/runtime'
import { giveUp, goPress, letGo, type PressRuntime } from './go'

/**
 * What the worker's queue lost is done all the same (scheduler, every minute): a job lives outside the database, and money must not hang on it.
 *
 *   a press       whose time is over by more than a minute goes now, by the very code of its job: safe to repeat, so exactly one number and one
 *                 mail. One that still fails half an hour later is refused in words; one that has its number and waits for its paper or its mail
 *                 half a day is let go with "the mail did not go", where a person finds it.
 *   a deposit     paid more than fifteen minutes ago whose own invoice nobody made (and nobody refused): it is made now, by the one rule; or
 *                   its money goes onto the invoice of the goods, when they were invoiced without it.
 *   a refusal     a deposit whose invoice was refused (no tax details, no number series, a closed month) is asked again every minute, however
 *                 old it is: when what was missing is there, it is made, once, with nobody's press. Stopped by the same thing it writes nothing. Not one
 *                 whose VAT needs a person's word, and not one that a closed month stopped: those are a person's.
 */
const LATE_MS = 60_000
const HOPELESS_MS = 30 * 60_000
const PAPERLESS_MS = 12 * 3_600_000
const DEPOSIT_LATE_MS = (DEPOSIT_INVOICE_WAIT_MINUTES + 5) * 60_000
const DEPOSIT_LOOK_BACK_MS = 14 * 86_400_000
const MOST = 50

export interface SweepOptions {
  readonly database: FactoryDatabase
  readonly log: { info(facts: object, words: string): void; error(facts: object, words: string): void }
  readonly runtime?: () => PressRuntime
}

async function sweepPresses(runtime: PressRuntime, caller: CommandCaller, options: SweepOptions): Promise<{ gone: number; failed: number }> {
  const now = runtime.clock.now().getTime()
  const rows = await caller.withClient((db) => db.moneyPress.findMany({ where: { status: { in: ['WAITING', 'ACTED'] }, goesAt: { lt: new Date(now - LATE_MS) } }, select: { id: true, status: true, goesAt: true }, orderBy: [{ goesAt: 'asc' }, { id: 'asc' }], take: MOST }))
  let gone = 0
  let failed = 0
  for (const row of rows) {
    const cause = newId()
    try {
      if ((await goPress(runtime, caller, row.id, cause)) !== 'nothing') gone++
    } catch (error) {
      failed++
      const late = now - row.goesAt.getTime()
      if (row.status === 'WAITING' && late > HOPELESS_MS) await giveUp(runtime, caller, row.id, cause)
      else if (row.status === 'ACTED' && late > PAPERLESS_MS) await letGo(runtime, caller, row.id, cause)
      else options.log.error({ err: error, tenantId: tenantOf(caller), pressId: row.id }, 'a money press that was late could not go')
    }
  }
  return { gone, failed }
}

async function sweepDeposits(runtime: PressRuntime, caller: CommandCaller, options: SweepOptions): Promise<number> {
  const now = runtime.clock.now().getTime()
  // Only money placed lately enough to have been lost, and long enough ago for its own step to have run.
  const placed = await caller.withClient((db) =>
    db.paymentAllocation.findMany({
      where: { amount: { gt: 0 }, reversalOfId: null, createdAt: { gt: new Date(now - DEPOSIT_LOOK_BACK_MS), lt: new Date(now - DEPOSIT_LATE_MS) }, depositRequest: { fiscalDocument: 'TD02', status: { in: ['OPEN', 'PAID'] }, orderId: { not: null } } },
      select: { id: true, paymentId: true, depositRequestId: true, depositRequest: { select: { orderId: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
    }),
  )
  if (placed.length === 0) return 0
  let made = 0
  for (const depositRequestId of new Set(placed.map((row) => row.depositRequestId!))) {
    const places = await caller.withClient(async (db) => ((await db.invoice.count({ where: { depositRequestId, docType: 'TD02', status: 'DRAFT' } })) > 0 ? [] : depositPlacesOf(db, depositRequestId)))
    const due = [...ownInvoicesDue(places).map((money) => ({ ...money, own: true })), ...places.filter((place) => place.goes === 'GOODS_INVOICE').slice(0, 1).map((money) => ({ ...money, own: false }))]
    for (const money of due) {
      const allocation = placed.find((row) => row.paymentId === money.paymentId && row.depositRequestId === depositRequestId)
      if (!allocation || now - money.writtenAt.getTime() < DEPOSIT_LATE_MS) continue
      // Refused once with why: `askAgain` below has it.
      const held = await caller.withClient((db) => db.auditLog.findFirst({ where: { recordType: 'DepositRequest', recordId: depositRequestId, ...(money.own ? { action: { endsWith: 'DepositInvoiceHeld' }, after: { path: ['paymentId'], equals: money.paymentId } } : { action: 'payments.depositOntoInvoiceHeld' }) }, select: { id: true } }))
      if (held) continue
      try {
        const outcome = await depositInvoiceAfterPayment(caller, { paymentId: money.paymentId, depositRequestId, paidOn: money.paidOn, through: { kind: 'ALLOCATION', allocationId: allocation.id, placedBy: 'invoicing.moneySweep' } }, newId())
        if (outcome === 'issued' || outcome === 'moved') made++
      } catch (error) {
        options.log.error({ err: error, tenantId: tenantOf(caller), depositRequestId }, 'the invoice of a paid deposit that was late could not be made')
      }
    }
  }
  return made
}

/** The refused ones, asked again. The money's lock and what is owed under it keep it at one invoice, whoever is faster. */
async function askAgain(runtime: PressRuntime, caller: CommandCaller, options: SweepOptions): Promise<number> {
  const now = runtime.clock.now()
  const waits = await caller.withClient(async (db) => (await depositsThatWait(db, {}, await groupToday(db, now), now)).filter((row) => row.refused && !row.vatFirst && askedAgain(row.problems)))
  let made = 0
  for (const { depositRequestId } of turnOf(waits, Math.floor(now.getTime() / 60_000), MOST)) {
    const { due, placed } = await caller.withClient(async (db) => ({ due: ownInvoicesDue(await depositPlacesOf(db, depositRequestId)), placed: await db.paymentAllocation.findMany({ where: { depositRequestId, amount: { gt: 0 } }, select: { id: true, paymentId: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }) }))
    for (const money of due) {
      const allocation = placed.find((row) => row.paymentId === money.paymentId)
      // The ten minutes of a payment that came since are its own.
      if (!allocation || now.getTime() - money.writtenAt.getTime() < DEPOSIT_LATE_MS) continue
      try {
        if ((await depositInvoiceAfterPayment(caller, { paymentId: money.paymentId, depositRequestId, paidOn: money.paidOn, through: { kind: 'ALLOCATION', allocationId: allocation.id, placedBy: 'invoicing.moneySweep' } }, newId())) === 'issued') made++
      } catch (error) {
        options.log.error({ err: error, tenantId: tenantOf(caller), depositRequestId }, 'the invoice of a paid deposit that was refused could not be asked again')
      }
    }
  }
  return made
}

/**
 * Issued invoices whose paper or file is not made: the company lacked something its paper must print, or the file store did not answer for as long
 * as the job tried. Asked again every five minutes, once nothing is missing at the company any more.
 */
async function sweepPapers(runtime: PressRuntime, caller: CommandCaller, options: SweepOptions): Promise<number> {
  const now = runtime.clock.now()
  if (Math.floor(now.getTime() / 60_000) % 5 !== 0) return 0
  const rows = await caller.withClient(async (db) => {
    const missing = { status: { not: 'DRAFT' }, issuedAt: { lt: new Date(now.getTime() - DEPOSIT_LATE_MS) }, OR: [{ pdfFileId: null }, { xmlFileId: null, seller: { path: ['taxRegime'], string_starts_with: 'RF' } }] } satisfies Prisma.InvoiceWhereInput
    // The companies first: the invoices of one that lacks something never stand before those of a whole one.
    const whole: string[] = []
    for (const { companyId } of await db.invoice.groupBy({ by: ['companyId'], where: missing })) if (legalProblems((await companyLegalIn(db as never, companyId))!).length === 0) whole.push(companyId)
    const pending = whole.length === 0 ? [] : await db.invoice.findMany({ where: { AND: [missing, { companyId: { in: whole } }] }, select: { id: true }, orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }] })
    // In turns: fifty that cannot be made keep nobody else waiting.
    return turnOf(pending, Math.floor(now.getTime() / 300_000), MOST)
  })
  let made = 0
  for (const { id } of rows) {
    try {
      await makeInvoiceFiles(runtime.files, caller, id, newId())
      made++
    } catch (error) {
      options.log.error({ err: error, tenantId: tenantOf(caller), invoiceId: id }, 'the paper of an issued invoice could not be made')
    }
  }
  return made
}

/** One pass over every tenant (the cron's body; tests call it with a moved clock). */
export async function runMoneySweep(options: SweepOptions): Promise<{ readonly presses: number; readonly failed: number; readonly deposits: number }> {
  const runtime = (options.runtime ?? (() => ({ files: processFiles(), sdi: processSdi(), clock: serverClock })))()
  const requestId = `money-sweep-${newId()}`
  const sum = { presses: 0, failed: 0, deposits: 0 }
  for (const tenantId of await activeTenants(options.database)) {
    const caller = callerFor(options.database, systemContext(tenantId, requestId))
    const presses = await sweepPresses(runtime, caller, options)
    sum.presses += presses.gone
    sum.failed += presses.failed
    sum.deposits += await sweepDeposits(runtime, caller, options)
    sum.deposits += await askAgain(runtime, caller, options)
    await sweepPapers(runtime, caller, options)
  }
  if (sum.presses + sum.failed + sum.deposits > 0) options.log.info(sum, 'money acts that were late are done')
  return sum
}

/** The clustered cron (scheduler only; one replica per tick): every minute. */
export function moneySweepCron(options: SweepOptions): CronJob {
  return defineCron({
    name: 'invoicing.moneySweep',
    schedule: '* * * * *',
    async run() {
      await runMoneySweep(options)
    },
  })
}
