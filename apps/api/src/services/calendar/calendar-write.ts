/**
 * What the Calendar may write: its own notes and reminders, and the DAY of a date that another area owns. Moving never writes behind
 * the owner's back: it calls the owner's own change, with the owner's own right, and the first call only says what will happen.
 */
import prisma from '../../db.js'
import type { Viewer } from '../../lib/auth/viewer.js'
import { addDays, businessPlace, dayOf, daysBetween, isDay, startOf } from '../numbers/period.js'
import { changePlanned } from '../pricing/sales/planned-prices.js'
import { SaleAskError, type SaleAsk } from '../pricing/sales/sale-plan.js'
import { changeSale } from '../pricing/sales/sale-write.js'
import { salesList, type SaleRow } from '../pricing/sales/sales-read.js'
import { RetailEventEditError, updateRetailEvent } from '../replenishment/retail-events.service.js'
import { askOf, CalendarError } from './calendar.js'
import { SOURCES } from './sources.js'
import { longDay, many, type Entry } from './types.js'

const GONE_STATES = ['REMOVED', 'REMOVED_DONE']
const GONE = 'This date is not there any more. Read the page again.'
const need = (viewer: Viewer, right: string, what: string) => { if (!viewer.can(right)) throw new CalendarError(`You do not have the right to ${what}. Ask an owner.`, 403) }

// ── notes and reminders ──
export interface OwnInput { kind?: unknown; title?: unknown; from?: unknown; until?: unknown; words?: unknown; done?: unknown }
async function ownData(b: OwnInput, first: boolean) {
  const { timeZone } = await businessPlace()
  const out: { kind?: string; title?: string; startsAt?: Date; endsAt?: Date | null; notes?: string | null; status?: string } = {}
  if (first || b.kind !== undefined) { if (b.kind !== 'NOTE' && b.kind !== 'REMINDER') throw new CalendarError('Say NOTE or REMINDER.'); out.kind = b.kind }
  if (first || b.title !== undefined) { const title = typeof b.title === 'string' ? b.title.trim() : ''; if (!title) throw new CalendarError('Write what it is.'); if (title.length > 200) throw new CalendarError('At most 200 letters. Write the rest under it.'); out.title = title }
  if (first || b.from !== undefined) { if (!isDay(b.from as string)) throw new CalendarError('Choose the day.'); out.startsAt = startOf(b.from as string, timeZone) }
  if (b.until !== undefined) {
    if (b.until === null || b.until === '' || b.until === b.from) out.endsAt = null
    else { if (!isDay(b.until as string)) throw new CalendarError('Choose the last day.'); if (typeof b.from === 'string' && (b.until as string) < b.from) throw new CalendarError('The last day must not be before the first day.'); out.endsAt = startOf(b.until as string, timeZone) }
  }
  if (b.words !== undefined) { if (b.words !== null && typeof b.words !== 'string') throw new CalendarError('The words are text.'); out.notes = (b.words as string | null)?.trim().slice(0, 4000) || null }
  if (b.done !== undefined) out.status = b.done === true ? 'DONE' : 'PLANNED'
  return out
}
export async function addOwn(input: OwnInput, by: string | null): Promise<{ id: string }> {
  const { kind, title, startsAt, ...rest } = await ownData(input, true)
  const row = await prisma.calendarEntry.create({ data: { kind: kind!, title: title!, startsAt: startsAt!, ...rest, createdBy: by }, select: { id: true } })
  return { id: `own:${row.id}` }
}
const ownId = (id: string) => { if (!id.startsWith('own:')) throw new CalendarError('This is no note of the Calendar.'); return id.slice(4) }
export async function changeOwn(id: string, input: OwnInput): Promise<{ id: string }> {
  const { count } = await prisma.calendarEntry.updateMany({ where: { id: ownId(id), status: { notIn: GONE_STATES } }, data: await ownData(input, false) })
  if (!count) throw new CalendarError(GONE, 404)
  return { id }
}
/** Taken away, not destroyed: `putBackOwn` is its Undo. */
export async function removeOwn(id: string): Promise<{ id: string }> {
  // A reminder that was done stays done when it comes back.
  const [open, done] = await Promise.all([['PLANNED', 'REMOVED'], ['DONE', 'REMOVED_DONE']].map(([status, next]) => prisma.calendarEntry.updateMany({ where: { id: ownId(id), status }, data: { status: next } })))
  if (!open.count && !done.count) throw new CalendarError(GONE, 404)
  return { id }
}
export async function putBackOwn(id: string): Promise<{ id: string }> {
  const [open, done] = await Promise.all([['REMOVED', 'PLANNED'], ['REMOVED_DONE', 'DONE']].map(([status, next]) => prisma.calendarEntry.updateMany({ where: { id: ownId(id), status }, data: { status: next } })))
  if (!open.count && !done.count) throw new CalendarError(GONE, 404)
  return { id }
}

// ── move ──
export interface MoveAsk { id: string; from: string; until?: string | null; yes?: boolean }
export interface MoveAnswer {
  moved: boolean
  /** Before a yes: what will happen, line by line. */
  question?: { title: string; words: string[]; warnings: string[]; yes: string }
  /** Send this back, with a yes, and it is as it was. */
  undo?: { id: string; from: string; until: string | null }
  words?: string
}
export async function move(viewer: Viewer, ask: MoveAsk, by: string | null, now = new Date()): Promise<MoveAnswer> {
  if (!isDay(ask.from) || (ask.until && !isDay(ask.until))) throw new CalendarError('Choose the day.')
  if (ask.until && ask.until < ask.from) throw new CalendarError('The last day must not be before the first day.')
  const at = ask.id.indexOf(':'), source = ask.id.slice(0, at), id = ask.id.slice(at + 1)
  try {
    switch (source) {
      case 'sale': return await moveSale(viewer, ask, id, by, now)
      case 'price': return await movePrice(viewer, ask, id, now)
      case 'event': return await moveEvent(viewer, ask, id, by)
      case 'own': return await moveOwn(viewer, ask, id)
      case 'followup': return await moveFollowUp(viewer, ask, id)
      default: throw new CalendarError('This date cannot be moved here.', 409)
    }
  } catch (error) {
    if (error instanceof SaleAskError) throw new CalendarError(error.message)
    if (error instanceof RetailEventEditError) throw new CalendarError(error.message, error.status === 404 ? 404 : 409)
    throw error
  }
}

const span = (from: string, until: string | null) => (until && until !== from ? `${longDay(from)} – ${longDay(until)}` : longDay(from))
/** The days on which people buy (not the holidays of suppliers, `public:ramadan-…`): those that the sale covered and does not cover any more, and the other way round. */
async function eventsAround(viewer: Viewer, from: string, until: string, now: Date): Promise<Entry[]> {
  const ask = await askOf(viewer, { from, until }, now)
  return (await Promise.all(SOURCES.filter((s) => s.id === 'public' || s.id === 'events').map((s) => s.read(ask).catch(() => [])))).flat().filter((e) => e.kind === 'event' && !/^public:(ramadan|chinese)/.test(e.id))
}
async function moveSale(viewer: Viewer, ask: MoveAsk, id: string, by: string | null, now: Date): Promise<MoveAnswer> {
  need(viewer, 'pricing.edit', 'change a sale')
  const row: SaleRow | undefined = (await salesList(viewer.seesMoney, now)).rows.find((r) => r.id === id)
  if (!row) throw new CalendarError(GONE, 404)
  if (row.kind !== 'SALE' || !row.ask || !row.actions.includes('CHANGE')) throw new CalendarError('This sale cannot be moved here. Open it in Pricing.', 409)
  const { firstDay, lastDay } = row.ask, today = (await askOf(viewer, {}, now)).today, runs = row.when === 'RUNNING'
  const length = daysBetween(firstDay, lastDay)
  // A sale that runs has begun: only its end can move.
  const from = runs ? firstDay : ask.from, until = runs ? ask.until ?? addDays(ask.from, length) : ask.until ?? addDays(ask.from, length)
  if (runs && until < today) throw new CalendarError('Its last day must not be before today. To end it now, press “End now” in Pricing.')
  if (!runs && from < today) throw new CalendarError('A sale cannot begin before today.')
  if (from === firstDay && until === lastDay) return { moved: false, words: 'It stands on these days already.' }
  if (!ask.yes) {
    const [a, b] = [from < firstDay ? from : firstDay, until > lastDay ? until : lastDay]
    const events = await eventsAround(viewer, a, b, now)
    const covered = (e: Entry, x: string, y: string) => e.from >= x && e.from <= y
    const warnings = events.filter((e) => covered(e, firstDay, lastDay) && !covered(e, from, until)).map((e) => `${until < e.from ? 'It now ends before' : 'It now begins after'} ${e.title} (${longDay(e.from)}).`)
    if (row.stock && row.stock.needed > row.stock.here) warnings.push(`Stock is short: ${row.stock.here} here, about ${row.stock.needed} needed.`)
    const by = row.where.filter((k) => k.startsWith('ETSY:')).length
    return { moved: false, question: { title: `Move “${row.name}”?`, yes: 'Yes, move it', warnings, words: [
      runs ? `It runs since ${longDay(firstDay)}: only its last day moves, from ${longDay(lastDay)} to ${longDay(until)}.` : `From ${span(firstDay, lastDay)} to ${span(from, until)}.`,
      `${many(row.where.length - by, 'market')} ${row.where.length - by === 1 ? 'gets' : 'get'} the new days: ${row.whereNames.join(', ')}.${by ? ' Etsy you change by hand.' : ''}`,
      ...(row.stock && row.stock.needed <= row.stock.here ? [`Stock is enough: ${row.stock.here}.`] : []),
    ] } }
  }
  const changed = await changeSale(id, { ...(row.ask as SaleAsk), firstDay: from, lastDay: until }, { by, lowToo: true, now })
  if (!changed) throw new CalendarError(GONE, 404)
  if (!changed.saleId) throw new CalendarError(changed.question ?? changed.refused[0]?.words ?? changed.left[0]?.words ?? 'The sale could not be moved.')
  // A size that is not on sale there was not in it before either.
  const left = changed.left.filter((l) => l.no !== 'NOT_ON')
  return { moved: true, undo: { id: ask.id, from: firstDay, until: lastDay }, words: `“${row.name}” is now on ${span(from, until)}.${left.length ? ` ${many(left.length, 'price is', 'prices are')} left out: ${left[0].words}` : ''}` }
}
async function movePrice(viewer: Viewer, ask: MoveAsk, id: string, now: Date): Promise<MoveAnswer> {
  need(viewer, 'pricing.edit', 'change a price')
  const row = (await salesList(false, now)).rows.find((r) => r.id === id)
  if (!row?.changeIds || !row.firstDay) throw new CalendarError(GONE, 404)
  if (!row.actions.includes('CHANGE')) throw new CalendarError('This price change has happened.', 409)
  if (row.firstDay === ask.from) return { moved: false, words: 'It stands on this day already.' }
  if (!ask.yes) return { moved: false, question: { title: 'Move the price change?', yes: 'Yes, move it', warnings: [], words: [`“${row.name}” gets its new price on ${longDay(ask.from)}, not on ${longDay(row.firstDay)}.`, `${many(row.sizes, 'size')}${row.whereNames.length ? ` on ${row.whereNames.join(', ')}` : ''}.`] } }
  const moved = await changePlanned(row.changeIds, { day: ask.from }, now)
  return { moved: true, undo: { id: ask.id, from: moved.fromDay!, until: null }, words: `The new price comes on ${longDay(ask.from)}.` }
}
async function moveEvent(viewer: Viewer, ask: MoveAsk, id: string, by: string | null): Promise<MoveAnswer> {
  need(viewer, 'replenishment.run', 'change an event')
  const e = await prisma.retailEvent.findUnique({ where: { id }, select: { name: true, startDate: true, endDate: true, updatedAt: true, prepLeadTimeDays: true } })
  if (!e) throw new CalendarError(GONE, 404)
  const [first, last] = [e.startDate, e.endDate].map((d) => d.toISOString().slice(0, 10))
  const until = ask.until ?? addDays(ask.from, daysBetween(first, last))
  if (!ask.yes) return { moved: false, question: { title: `Move “${e.name}”?`, yes: 'Yes, move it', warnings: [], words: [`From ${span(first, last)} to ${span(ask.from, until)}.`, `The last day to order for it moves too: ${longDay(addDays(ask.from, -e.prepLeadTimeDays))}.`] } }
  await updateRetailEvent(id, { startDate: ask.from, endDate: until, expectedUpdatedAt: e.updatedAt.toISOString() }, by ?? undefined)
  return { moved: true, undo: { id: ask.id, from: first, until: last }, words: `“${e.name}” is now on ${span(ask.from, until)}.` }
}
/** Nobody else sees a note: it moves at once, and Undo is there. */
async function moveOwn(viewer: Viewer, ask: MoveAsk, id: string): Promise<MoveAnswer> {
  need(viewer, 'marketing.campaigns.manage', 'change notes')
  const { timeZone } = await businessPlace()
  const row = await prisma.calendarEntry.findFirst({ where: { id, status: { notIn: GONE_STATES } }, select: { title: true, startsAt: true, endsAt: true } })
  if (!row) throw new CalendarError(GONE, 404)
  const first = dayOf(row.startsAt, timeZone), last = row.endsAt ? dayOf(row.endsAt, timeZone) : null
  const until = ask.until ?? (last ? addDays(ask.from, daysBetween(first, last)) : null)
  await prisma.calendarEntry.update({ where: { id }, data: { startsAt: startOf(ask.from, timeZone), endsAt: until && until !== ask.from ? startOf(until, timeZone) : null } })
  return { moved: true, undo: { id: ask.id, from: first, until: last }, words: `“${row.title}” is now on ${span(ask.from, until)}.` }
}
async function moveFollowUp(viewer: Viewer, ask: MoveAsk, id: string): Promise<MoveAnswer> {
  need(viewer, 'suppliers.manage', 'change reminders of suppliers')
  const { timeZone } = await businessPlace()
  const row = await prisma.supplierFollowUp.findUnique({ where: { id }, select: { title: true, dueDate: true } })
  if (!row) throw new CalendarError(GONE, 404)
  await prisma.supplierFollowUp.update({ where: { id }, data: { dueDate: startOf(ask.from, timeZone) } })
  return { moved: true, undo: { id: ask.id, from: dayOf(row.dueDate, timeZone), until: null }, words: `“${row.title}” is now on ${longDay(ask.from)}.` }
}
