import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { DomainError, isDomainError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { businessDate } from '@nexus/factory-domain/core/time'
import { holdChecks } from '@nexus/factory-domain/receivables/reminders'
import { PRESS_REFUSED, pressWaitMs, type PressOutcome, type PressRefused } from '@nexus/factory-domain/invoicing/presses/rules'
import { events as pressEvents } from '@nexus/factory-domain/invoicing-presses/events'
import { command, StaleVersionError, type CommandCaller } from '../../../core/command'
import { mapError } from '../../../core/errors'
import { serverClock, type Clock } from '../../../core/time'
import type { FilesRuntime } from '../../../platform/files/service'
import { processFiles } from '../../../platform/files/service'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { passChecks } from '../../../platform/overrides/overrides'
import { approveReminder, holdsNow } from '../../receivables/reminders'
import { filesAfterIssue, issueInCommand } from '../issue'
import { processSdi, type SdiRuntime } from '../sdi/runtime'
import { sendToSdi } from '../sdi/send'
import { depositsUnsentOf } from '../tax-office'
import { mayOn, readInvoice } from '../store'
import { mailInvoice, MailNotSentError } from './mail'
import { asPerson, lockPress, movePress, outcomeOf, PRESS_RIGHT, problemRows, readPress, type PressProblem, type PressRow } from './store'

/**
 * The worker acts on a press when its seconds are over (event money_press.asked, its job delayed to `goesAt`), as the person who pressed and
 * with the rights they hold then:
 *
 *   1. ONE command: the record's row at the version that was pressed, the press's row, WAITING still → the number is taken (or the reminder
 *      approved and sent) and the press is ACTED. From here on Undo is refused. A refusal takes no number, whoever says it (a check here,
 *      a rule of the database): the press is REFUSED with why. So is one that still fails at the job's last try: nobody waits for nothing.
 *   2. what follows, each part once and kept in `outcome`: the paper (its PDF), the tax office when asked, the mail when asked. A part that
 *      cannot be done now for good says why and the rest goes on; a paper that is not made yet is waited for (the job is tried again, and the
 *      event invoice.files_attached brings the worker back).
 * Every command has a key of the press, so a job that runs twice does nothing twice.
 */

export interface PressRuntime {
  readonly files: FilesRuntime
  readonly sdi: SdiRuntime
  readonly clock: Clock
}

/** Thrown inside the act when the press is not WAITING any more: taken back, or another job was faster. Nothing is written. */
class NotWaiting extends Error {
  override name = 'NotWaiting'
}

interface Asked {
  /** The day it had when it was pressed. */
  readonly day?: string
  readonly mail?: boolean
  readonly taxOffice?: boolean
  readonly contactId?: string
  readonly message?: string
  readonly subject?: string
  readonly body?: string
  readonly override?: OverrideInput
  readonly periodLockOverride?: PeriodLockOverride
}
const askedOf = (row: PressRow): Asked => (row.asked && typeof row.asked === 'object' && !Array.isArray(row.asked) ? (row.asked as unknown as Asked) : {})
const why = (code: PressRefused): PressProblem[] => [{ code, path: `press/${code}`, message: PRESS_REFUSED[code] }]

async function refuse(caller: CommandCaller, pressId: string, problem: readonly PressProblem[], causationId: string): Promise<void> {
  await command(caller, { name: 'invoices.pressRefused', idempotencyKey: `press-refused.${pressId}`, input: { pressId }, causationId }, async (tools) => {
    const row = await lockPress(tools, pressId)
    if (row.status === 'WAITING') await movePress(tools, row, 'REFUSED', { problem })
    else tools.audit({ action: 'invoices.pressRefused', recordType: 'MoneyPress', recordId: row.id, companyId: row.companyId, after: { status: row.status, unchanged: true } })
    return { status: row.status }
  })
}

/** Why the act was refused, in codes; null: it is no refusal (try again). */
function refusedFor(error: unknown): PressProblem[] | null {
  if (error instanceof StaleVersionError) return why('CHANGED')
  if (error instanceof NotFoundError) return why('GONE')
  if (!isDomainError(error)) {
    // A rule of the database (a stop recorded this second, a race) says no as finally as a check does; anything else is tried again.
    const mapped = mapError(error, 'office')
    return mapped.unexpected || mapped.code !== 'conflict' ? null : problemRows(mapped.issues ?? [], mapped.message, mapped.code.toUpperCase())
  }
  // The invoice has its number already: somebody issued the draft themselves.
  if (error.code === 'invalid_state' && !error.issues?.length) return why('ALREADY')
  return problemRows(error.issues ?? [], error.message, error.code.toUpperCase())
}

async function actOnInvoice(person: CommandCaller, row: PressRow, causationId: string): Promise<void> {
  const asked = askedOf(row)
  await command(person, { name: 'invoices.pressIssue', idempotencyKey: `press-issue.${row.id}`, input: { pressId: row.id }, causationId, record: { type: 'Invoice', id: row.recordId, expectedVersion: row.recordVersion } }, async (tools) => {
    const press = await lockPress(tools, row.id)
    if (press.status !== 'WAITING') throw new NotWaiting()
    // The number, the date and the year are those of this moment: over midnight they are not the ones that were seen.
    if (asked.day && asked.day !== businessDate(tools.now)) throw new DomainError('conflict', PRESS_REFUSED.DAY_CHANGED, [{ path: 'press/DAY_CHANGED', message: PRESS_REFUSED.DAY_CHANGED }])
    const issued = await issueInCommand(tools, press.recordId, asked.periodLockOverride, asked.override)
    await movePress(tools, press, 'ACTED', { outcome: { number: issued.number } })
    return { number: issued.number }
  })
}

async function actOnReminder(person: Awaited<ReturnType<typeof asPerson>>, row: PressRow): Promise<void> {
  const asked = askedOf(row)
  await approveReminder(person, row.recordId, { version: row.recordVersion, send: true, ...(asked.subject ? { subject: asked.subject } : {}), ...(asked.body ? { body: asked.body } : {}) }, `press-remind.${row.id}`, async (tools, reminder) => {
    const press = await lockPress(tools, row.id)
    if (press.status !== 'WAITING') throw new NotWaiting()
    // What came in since the press holds it too ("I paid", money, a stop): only what the person passed then is passed now.
    await passChecks(tools, holdChecks(await holdsNow(tools.tx, person.factoryContext, reminder)), asked.override)
    await movePress(tools, press, 'ACTED', { outcome: {} })
  })
}

/** Keeps what became of a part, and closes the press when nothing is left to do. */
async function keep(caller: CommandCaller, pressId: string, part: PressOutcome, done: boolean, causationId: string): Promise<PressRow> {
  await command(caller, { name: 'invoices.pressFollow', input: { pressId, part, done }, causationId }, async (tools) => {
    const row = await lockPress(tools, pressId)
    if (row.status !== 'ACTED') {
      tools.audit({ action: 'invoices.pressFollow', recordType: 'MoneyPress', recordId: row.id, companyId: row.companyId, after: { status: row.status, unchanged: true } })
      return { status: row.status }
    }
    await movePress(tools, row, done ? 'DONE' : 'ACTED', { outcome: { ...outcomeOf(row), ...part } })
    if (!done) tools.audit({ action: 'invoices.pressFollow', recordType: 'MoneyPress', recordId: row.id, companyId: row.companyId, after: { mail: part.mail?.state ?? null, taxOffice: part.taxOffice?.state ?? null } })
    return { status: 'ACTED' }
  })
  return (await caller.withClient((db) => readPress(db, pressId)))!
}

/** The paper, the tax office, the mail: what is asked and not done yet. */
async function followInvoice(runtime: PressRuntime, person: CommandCaller, start: PressRow, causationId: string): Promise<void> {
  let row = start
  const asked = askedOf(row)
  const { filesPending } = await filesAfterIssue(runtime.files, person, row.recordId)
  if (asked.taxOffice && !outcomeOf(row).taxOffice) {
    let taxOffice: PressOutcome['taxOffice']
    try {
      // The deposit's invoice first: this one takes it off. One that cannot go keeps this one here too, where a person finds both.
      for (const deposit of await person.withClient((db) => depositsUnsentOf(db, start.recordId))) {
        await filesAfterIssue(runtime.files, person, deposit.id)
        const { sdi } = await sendToSdi(runtime.files, runtime.sdi, person, deposit.id, {}, `press-sdi.${row.id}.${deposit.id}`, () => undefined)
        if (sdi.sends.at(-1)?.status === 'FAILED') throw new DomainError('conflict', `Deposit invoice ${deposit.number} did not reach the tax office.`, [{ path: 'press/DEPOSIT_NOT_SENT', message: `Deposit invoice ${deposit.number} did not reach the tax office.` }])
      }
      const { sdi } = await sendToSdi(runtime.files, runtime.sdi, person, row.recordId, {}, `press-sdi.${row.id}`, () => undefined)
      const failed = sdi.sends.at(-1)?.status === 'FAILED'
      taxOffice = { state: failed ? 'NOT_SENT' : 'SENT', problem: failed ? 'NO_ANSWER' : null }
    } catch (error) {
      if (!isDomainError(error)) throw error
      taxOffice = { state: 'NOT_SENT', problem: error.issues?.[0]?.path.split('/').at(-1) ?? error.code.toUpperCase() }
    }
    row = await keep(person, row.id, { taxOffice }, false, causationId)
  }
  if (asked.mail && !outcomeOf(row).mail) {
    let mail: PressOutcome['mail']
    try {
      const sent = await mailInvoice(person, row.recordId, { contactId: asked.contactId, message: asked.message }, `press-mail.${row.id}`)
      mail = { state: 'QUEUED', emailId: sent.emailId, to: sent.to }
    } catch (error) {
      // The paper is still being made: this job comes again, and so does the one of invoice.files_attached.
      if (error instanceof MailNotSentError && error.why === 'NO_PAPER') throw new Error(`press ${row.id}: the paper is not made yet`)
      if (!isDomainError(error)) throw error
      mail = { state: 'NOT_SENT', problem: error instanceof MailNotSentError ? error.why : 'REFUSED' }
    }
    row = await keep(person, row.id, { mail }, true, causationId)
    return
  }
  if (filesPending) throw new Error(`press ${row.id}: the paper is not made yet`)
  await keep(person, row.id, {}, true, causationId)
}

/** One press, from wherever it stands (see the file's comment). */
export async function goPress(runtime: PressRuntime, system: CommandCaller, pressId: string, causationId: string): Promise<'nothing' | 'refused' | 'done'> {
  let row = await system.withClient((db) => readPress(db, pressId))
  if (!row || row.status === 'TAKEN_BACK' || row.status === 'REFUSED' || row.status === 'DONE') return 'nothing'
  const person = await asPerson(system, row.createdById, row.companyId, runtime.clock.now())
  if (row.status === 'WAITING') {
    if (pressWaitMs(row.goesAt, runtime.clock.now()) > 0) throw new Error(`press ${pressId}: its time has not come`)
    if (!mayOn(person.factoryContext, PRESS_RIGHT[row.kind], row)) {
      await refuse(person, pressId, why('NO_RIGHT'), causationId)
      return 'refused'
    }
    try {
      if (row.kind === 'INVOICE_SEND') await actOnInvoice(person, row, causationId)
      else await actOnReminder(person, row)
    } catch (error) {
      if (error instanceof NotWaiting) return 'nothing'
      const problem = refusedFor(error)
      if (problem === null) throw error
      await refuse(person, pressId, problem, causationId)
      return 'refused'
    }
    row = (await system.withClient((db) => readPress(db, pressId)))!
  }
  if (row.kind === 'INVOICE_SEND') await followInvoice(runtime, person, row, causationId)
  else await keep(person, row.id, { mail: { state: 'QUEUED' } }, true, causationId)
  return 'done'
}

/** The job's last try failed too: a press that still waits is refused in words (nothing of it was done); one that acted stands as late. */
export async function giveUp(runtime: PressRuntime, system: CommandCaller, pressId: string, causationId: string): Promise<void> {
  const row = await system.withClient((db) => readPress(db, pressId))
  if (row?.status !== 'WAITING' || pressWaitMs(row.goesAt, runtime.clock.now()) > 0) return
  await refuse(await asPerson(system, row.createdById, row.companyId, runtime.clock.now()), pressId, why('FAILED'), causationId)
}

/** It has its number, and half a day later its paper or its mail still cannot go: closed as "the mail did not go", which stands in To do. */
export async function letGo(runtime: PressRuntime, system: CommandCaller, pressId: string, causationId: string): Promise<void> {
  const row = await system.withClient((db) => readPress(db, pressId))
  if (row?.status !== 'ACTED') return
  const asked = askedOf(row)
  await keep(await asPerson(system, row.createdById, row.companyId, runtime.clock.now()), pressId, asked.mail && !outcomeOf(row).mail ? { mail: { state: 'NOT_SENT', problem: 'NO_PAPER' } } : {}, true, causationId)
}

const TRIES = 8
const asked = pressEvents.find((event) => event.type === 'money_press.asked')!.payload

/** The worker's handlers: a press whose seconds are over; an invoice whose paper was made while its press waited for it. */
export function pressHandlers(options: { readonly runtime?: () => PressRuntime } = {}): EventHandler[] {
  const runtime = options.runtime ?? (() => ({ files: processFiles(), sdi: processSdi(), clock: serverClock }))
  return [
    defineHandler({
      name: 'invoicing.pressGo',
      events: ['money_press.asked'],
      attempts: TRIES,
      delayMs: (event, now) => pressWaitMs((event.payload as { goesAt: string }).goesAt, now),
      async handle(event, tools) {
        const { pressId } = asked.parse(event.payload) as { pressId: string }
        try {
          await goPress(runtime(), tools.caller, pressId, event.eventId)
        } catch (error) {
          if (tools.attempt >= TRIES) await giveUp(runtime(), tools.caller, pressId, event.eventId)
          throw error
        }
      },
    }),
    defineHandler({
      name: 'invoicing.pressFollow',
      events: ['invoice.files_attached'],
      attempts: 5,
      async handle(event, tools) {
        const { invoiceId } = event.payload as { invoiceId: string }
        const rows = await tools.caller.withClient((db) => db.moneyPress.findMany({ where: { recordId: invoiceId, kind: 'INVOICE_SEND', status: 'ACTED' }, select: { id: true } }))
        for (const row of rows) {
          // The PDF may still be on its way when only the file was attached; the first handler's next try finds it.
          if ((await tools.caller.withClient((db) => readInvoice(db, invoiceId)))?.pdfFileId) await goPress(runtime(), tools.caller, row.id, event.eventId)
        }
      },
    }),
  ]
}
