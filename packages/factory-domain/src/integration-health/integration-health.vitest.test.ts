import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '../auth/permissions/catalogue'
import { EVENT_CATALOGUE } from '../events/catalogue'
import { dismissReasonProblem, errorKeyOf, fixPlaceOf, reasonCodeOf, reasonTextOf, retryHeldOf } from './errors'
import { events } from './events'
import { CronScheduleError, faultOf, illnessOf, jobStateOf, missedTickOf, nextRunOf, parseCron, partErrorOf, runErrorOf, runNowHeldOf, runNowKeyOf, sharedErrorOf, tickKeyOf, topicOfJob, STUCK_AFTER_MS } from './jobs'
import { backupIll, backupStateOf } from './backup'
import { updateStateOf } from './server-update'
import { INTEGRATION_HEALTH_PERMISSIONS } from './permissions'

const ROME = 'Europe/Rome'
const at = (iso: string) => new Date(iso)

describe('integration health: permissions and events', () => {
  it('declares both permissions and every event', () => {
    for (const name of INTEGRATION_HEALTH_PERMISSIONS) expect(FACTORY_PERMISSIONS.isDeclared(name)).toBe(true)
    for (const definition of events) expect(EVENT_CATALOGUE.find(definition.type, 1)).toBeTruthy()
  })
})

describe('the error queue rules', () => {
  it('says why Retry is held', () => {
    expect(retryHeldOf({ source: 'OUTBOX', state: 'OPEN', reasonCode: 'publish_failed' })).toBeNull()
    expect(retryHeldOf({ source: 'WEBHOOK', state: 'OPEN', reasonCode: 'processing_failed' })).toBeNull()
    expect(retryHeldOf({ source: 'WEBHOOK', state: 'OPEN', reasonCode: 'signature_mismatch' })).toBe('SIGNATURE')
    expect(retryHeldOf({ source: 'CALL', state: 'OPEN', reasonCode: 'timeout' })).toBe('FROM_RECORD')
    expect(retryHeldOf({ source: 'OUTBOX', state: 'RETRIED', reasonCode: 'job_failed' })).toBe('WAITING')
    expect(retryHeldOf({ source: 'OUTBOX', state: 'DISMISSED', reasonCode: 'job_failed' })).toBe('DISMISSED')
  })

  it('checks a dismiss reason and shapes codes, texts and keys', () => {
    expect(dismissReasonProblem('')).toBe('REQUIRED')
    expect(dismissReasonProblem(' ab ')).toBe('TOO_SHORT')
    expect(dismissReasonProblem('x'.repeat(501))).toBe('TOO_LONG')
    expect(dismissReasonProblem('Sent by hand to the customer')).toBeNull()
    expect(reasonCodeOf('00404')).toBe('00404')
    expect(reasonCodeOf('not a code!')).toBe('provider_error')
    expect(reasonCodeOf(null)).toBe('provider_error')
    expect(reasonTextOf('  two\nlines  ')).toBe('two lines')
    expect(reasonTextOf('   ')).toBeNull()
    expect(errorKeyOf('CALL', 'abc')).toBe('call:abc')
    expect(fixPlaceOf('CALL', 'sdi.send_invoice')).toBe('invoices')
    expect(fixPlaceOf('CALL', 'parcel.create')).toBe('shipments')
    expect(fixPlaceOf('CALL', 'unknown.op')).toBeNull()
    expect(fixPlaceOf('OUTBOX', 'sdi.send_invoice')).toBeNull()
  })
})

describe('cron schedules', () => {
  it('reads 5 and 6 fields and refuses the rest', () => {
    expect([...parseCron('*/15 8-18 * * 1-5').minutes]).toEqual([0, 15, 30, 45])
    expect([...parseCron('*/10 * * * * *').seconds]).toEqual([0, 10, 20, 30, 40, 50])
    expect(parseCron('0 9 * * 7').weekdays.has(0)).toBe(true)
    expect(() => parseCron('* * *')).toThrow(CronScheduleError)
    expect(() => parseCron('61 * * * *')).toThrow(CronScheduleError)
    expect(() => parseCron('a * * * *')).toThrow(CronScheduleError)
  })

  it('finds the next run in the time zone, across days and the clock change', () => {
    // 20 0 * * * in Rome (UTC+1 in November): 00:20 Rome = 23:20 UTC the day before.
    expect(nextRunOf('20 0 * * *', ROME, at('2026-11-15T10:00:00Z'))?.toISOString()).toBe('2026-11-15T23:20:00.000Z')
    expect(nextRunOf('* * * * *', ROME, at('2026-11-15T10:00:30Z'))?.toISOString()).toBe('2026-11-15T10:01:00.000Z')
    expect(nextRunOf('*/5 * * * *', ROME, at('2026-11-15T10:00:00Z'))?.toISOString()).toBe('2026-11-15T10:05:00.000Z')
    // Weekdays only: from Friday evening to Monday 16:30 Rome.
    expect(nextRunOf('30 16,18 * * 1-5', ROME, at('2026-11-13T18:00:00Z'))?.toISOString()).toBe('2026-11-16T15:30:00.000Z')
    // Summer time (UTC+2): 03:15 Rome = 01:15 UTC.
    expect(nextRunOf('15 3 * * *', ROME, at('2026-07-01T12:00:00Z'))?.toISOString()).toBe('2026-07-02T01:15:00.000Z')
    expect(nextRunOf('*/10 * * * * *', ROME, at('2026-11-15T10:00:05Z'))?.toISOString()).toBe('2026-11-15T10:00:10.000Z')
  })
})

describe('a job state', () => {
  const run = (status: 'RUNNING' | 'SUCCEEDED' | 'FAILED', iso: string, trigger: 'SCHEDULE' | 'RUN_NOW' = 'SCHEDULE') => ({ status, trigger, scheduledAt: at(iso), startedAt: at(iso) })
  const base = { schedule: '*/5 * * * *', timeZone: ROME }

  it('is never, running, stuck, failing, missed or ok', () => {
    const now = at('2026-11-15T10:02:00Z')
    expect(jobStateOf({ ...base, last: null, lastFinished: null, lastScheduled: null, now })).toBe('never')
    const ok = run('SUCCEEDED', '2026-11-15T10:00:00Z')
    expect(jobStateOf({ ...base, last: ok, lastFinished: ok, lastScheduled: ok, now })).toBe('ok')
    const failed = run('FAILED', '2026-11-15T10:00:00Z')
    expect(jobStateOf({ ...base, last: failed, lastFinished: failed, lastScheduled: failed, now })).toBe('failing')
    const running = run('RUNNING', '2026-11-15T10:00:00Z')
    expect(jobStateOf({ ...base, last: running, lastFinished: ok, lastScheduled: running, now })).toBe('running')
    expect(jobStateOf({ ...base, last: running, lastFinished: ok, lastScheduled: running, now: new Date(now.getTime() + STUCK_AFTER_MS) })).toBe('stuck')
    const later = at('2026-11-15T10:20:00Z')
    expect(jobStateOf({ ...base, last: ok, lastFinished: ok, lastScheduled: ok, now: later })).toBe('missed')
    expect(missedTickOf({ ...base, lastScheduled: ok, now: later })?.toISOString()).toBe('2026-11-15T10:05:00.000Z')
  })

  it('says why Run now is held and shapes keys and errors', () => {
    expect(runNowHeldOf({ known: false, policy: null, switchedOn: null, asked: false })).toBe('UNKNOWN_JOB')
    expect(runNowHeldOf({ known: true, policy: 'schedule', switchedOn: null, asked: false })).toBe('SCHEDULE_ONLY')
    expect(runNowHeldOf({ known: true, policy: 'check', switchedOn: false, asked: false })).toBe('SWITCHED_OFF')
    expect(runNowHeldOf({ known: true, policy: 'check', switchedOn: true, asked: true })).toBe('ASKED')
    expect(runNowHeldOf({ known: true, policy: 'check', switchedOn: null, asked: false })).toBeNull()
    expect(runNowKeyOf('outbox.lag', 'req-1')).toBe('outbox.lag@now:req-1')
    expect(tickKeyOf('outbox.lag', at('2026-11-15T10:00:00.400Z'))).toBe('outbox.lag@1794736800')
    expect(runErrorOf(new Error('boom'))).toBe('Error: boom')
    expect(runErrorOf('')).toBe('The job failed without a message.')
    expect(runErrorOf(new Error('x'.repeat(5000))).length).toBe(4000)
  })
})

describe('a job that could not do all of its work', () => {
  const named = (name: string, message: string, code?: string) => Object.assign(new Error(message), { name, ...(code ? { code } : {}) })

  it('keeps how many, the job’s own words and the error’s name: never its message, which may name a person', () => {
    const words = 'a chase reminder could not be sent'
    const text = partErrorOf([
      { words, error: named('SmtpError', 'no such address ada@example.com') },
      { words, error: named('SmtpError', 'no such address bob@example.com') },
      { words: 'the orders could not be read', error: named('PrismaClientKnownRequestError', 'where: { name: "Ada" }', 'P2024') },
    ])
    expect(text).toBe('Not done: 3\n2× a chase reminder could not be sent · SmtpError\n1× the orders could not be read · PrismaClientKnownRequestError P2024')
    expect(faultOf(text)).toEqual({ whole: false, count: 3, cause: 'AWAY' })
    // A code instead of an error, and nothing at all.
    expect(partErrorOf([{ words, error: 'SCANNER_UNAVAILABLE' }])).toMatch(/· SCANNER_UNAVAILABLE$/)
    expect(partErrorOf([{ words, error: 'a sentence with Ada in it' }])).toMatch(/· Error$/)
    // The database client writes the values of a query into its message: a job that stopped keeps its name and code alone.
    expect(runErrorOf(named('PrismaClientKnownRequestError', 'where: { name: "Ada" }', 'P1001'))).toBe('PrismaClientKnownRequestError P1001')
  })

  it('says why, as far as the error says', () => {
    const cause = (text: string) => faultOf(text).cause
    expect(cause('PrismaClientInitializationError P1001')).toBe('DATABASE')
    expect(cause('Error: connect ECONNREFUSED 127.0.0.1:25')).toBe('AWAY')
    expect(cause('InvalidStateError: the period is locked')).toBe('REFUSED')
    expect(cause('Not done: 1\n1× a quote could not be marked expired · ConflictError')).toBe('REFUSED')
    expect(cause('The cluster lock (Redis) did not answer: nothing ran.')).toBe('LOCK')
    expect(cause('TypeError: x is not a function')).toBe('OTHER')
    expect(faultOf('TypeError: x is not a function')).toMatchObject({ whole: true, count: 1 })
  })
})

describe('when the Owner must hear of a job', () => {
  const now = new Date('2026-11-16T10:00:00Z')
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000)
  const ask = (over: Partial<Parameters<typeof illnessOf>[0]>) =>
    illnessOf({ schedule: '*/5 * * * *', timeZone: 'Europe/Rome', last: { status: 'SUCCEEDED', startedAt: ago(3) }, lastScheduledAt: ago(3), failsInRow: 0, failingSince: null, fails: 3, now, ...over })

  it('three failures one after the other, and not in the minutes a server needs to start again', () => {
    expect(ask({})).toBeNull()
    expect(ask({ failsInRow: 2, failingSince: ago(60) })).toBeNull()
    expect(ask({ failsInRow: 3, failingSince: ago(11) })).toBe('failing')
    expect(ask({ schedule: '* * * * *', failsInRow: 4, failingSince: ago(4) })).toBeNull()
  })

  it('one failure of a job that runs twice a day or less: three nights are three days nobody was told', () => {
    const failed = { failsInRow: 1, failingSince: ago(60) }
    expect(ask({ ...failed, schedule: '20 3 * * *', lastScheduledAt: new Date('2026-11-15T02:20:00Z') })).toBe('failing')
    expect(ask({ ...failed, schedule: '0 6,18 * * *', lastScheduledAt: new Date('2026-11-16T05:00:00Z') })).toBe('failing')
    expect(ask({ ...failed, schedule: '0 */8 * * *', lastScheduledAt: new Date('2026-11-16T07:00:00Z') })).toBeNull()
    expect(ask({ ...failed, schedule: '20 3 * * *', failingSince: ago(5), lastScheduledAt: new Date('2026-11-15T02:20:00Z') })).toBeNull()
  })

  it('a job that stopped while it worked for several businesses: the name and the code, never the message', () => {
    const error = Object.assign(new Error('Made-up Customer owes 120.00'), { code: 'ECONNREFUSED' })
    expect(sharedErrorOf(error)).toBe("Error ECONNREFUSED: it stopped before its end. The server's log says more.")
    expect(faultOf(sharedErrorOf(error))).toEqual({ whole: true, count: 1, cause: 'AWAY' })
  })

  it('no run for twice its time: a job of the night after two nights, one of every minute after half an hour', () => {
    const nightly = { schedule: '20 3 * * *' }
    expect(ask({ ...nightly, lastScheduledAt: new Date('2026-11-15T02:20:00Z') })).toBeNull()
    expect(ask({ ...nightly, lastScheduledAt: new Date('2026-11-14T02:20:00Z') })).toBe('late')
    expect(ask({ schedule: '* * * * *', lastScheduledAt: ago(20) })).toBeNull()
    expect(ask({ schedule: '* * * * *', lastScheduledAt: ago(31) })).toBe('late')
    // Friday's rate, asked on Monday morning: the next one is on Monday afternoon.
    expect(ask({ schedule: '30 16 * * 1-5', lastScheduledAt: new Date('2026-11-13T15:30:00Z') })).toBeNull()
  })

  it('a run that hangs; a job never seen running says nothing', () => {
    expect(ask({ last: { status: 'RUNNING', startedAt: ago(31) } })).toBe('stuck')
    expect(ask({ last: null, lastScheduledAt: null })).toBeNull()
  })

  it('every job has its topic', () => {
    expect(topicOfJob('email.mailboxQueue')).toBe('MAIL')
    expect(topicOfJob('invoicing.sdiPoll')).toBe('MONEY')
    expect(topicOfJob('receivables.ladder')).toBe('MAIL')
    expect(topicOfJob('files.sweepDeleted')).toBe('UPKEEP')
  })
})

describe('the nightly copy, by the note of the server’s script', () => {
  const now = new Date('2026-11-16T08:00:00Z')
  const hours = (n: number) => new Date(now.getTime() - n * 3_600_000)
  const note = { setUpAt: hours(900), finishedAt: hours(10), bytes: 1, copies: 1, copiesDone: 1, copiedAt: hours(10), checkedAt: null, damaged: false }
  const say = (over: Partial<typeof note> | { finishedAt: null } | { copiedAt: null }) => backupStateOf({ ...note, ...over }, now)

  it('a missed night is told the same day, so is one that did not leave this machine, and damage at once; no other place set up is not', () => {
    expect([say({}), say({ finishedAt: hours(35) }), say({ finishedAt: hours(37) })]).toEqual(['ok', 'ok', 'late'])
    expect([say({ copiesDone: 0, copiedAt: hours(34) }), say({ copiesDone: 0, copiedAt: hours(58) }), say({ copiesDone: 0, copiedAt: null })]).toEqual(['ok', 'copy_late', 'copy_late'])
    expect(say({ copies: 0, copiesDone: 0, copiedAt: null })).toBe('here_only')
    // Set up today, and no night has passed yet.
    expect(backupStateOf({ ...note, setUpAt: hours(5), finishedAt: null, copiedAt: null }, now)).toBe('ok')
    expect(backupStateOf({ ...note, finishedAt: null }, now)).toBe('late')
    expect(say({ damaged: true })).toBe('damaged')
    expect((['ok', 'here_only', 'copy_late', 'late', 'damaged'] as const).map(backupIll)).toEqual([false, false, true, true, true])
  })
})

describe('the server’s automatic, by its note', () => {
  const now = new Date('2026-11-16T08:00:00Z')
  const note = { lookedAt: new Date('2026-11-16T07:53:00Z'), on: true, build: '0123456789', runsSince: null, trouble: null }

  it('says what stopped a new build; a day without a look is told too; switched off is not', () => {
    expect(updateStateOf(note, now)).toBe('ok')
    expect(updateStateOf({ ...note, trouble: { code: 'DISK', build: 'fedcba9876', since: now, free: 8, need: 9 } }, now)).toBe('DISK')
    expect(updateStateOf({ ...note, lookedAt: new Date('2026-11-15T07:00:00Z') }, now)).toBe('SILENT')
    expect(updateStateOf({ ...note, on: false, lookedAt: new Date('2026-10-01T07:00:00Z') }, now)).toBe('off')
  })
})
