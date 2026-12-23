import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { businessDate } from '@nexus/factory-domain/core/time'
import { LATE_DAYS, LATE_REASONS, type BasketTeam, type ForYouItem, type LateReason, type LeaderDayRead, type TeamRow, type TeamShareRead } from '../../basket/api'
import { seenKeyOf, type SeenItem } from '../../basket/home/seen'
import { basketNameOf } from '../../basket/model'
import type { QueueItem } from '../../queue/model'
import type { HandFacts } from '../handover'
import { handShortName } from '../../../lib/team-hand/model'
import type { SeenWith, ShareGiveBody, StoppedBasket } from '../../../lib/team-hand/give-many'

/**
 * The team leader's day on the phone, without React or the network: what stands on the first screen at each moment of the shift, and the rows
 * of the window that shares baskets out. The server says the moment, the proposal and what may be late (factory-domain
 * production/baskets/leader-day); nothing is decided here, and no number of one person is made.
 */

export const DAY_NS = 'floor-day'
export const SHARE_KIND = 'production.dispatch.give'

export const rowsOf = (team: Pick<BasketTeam, 'orders'>): TeamRow[] => team.orders.flatMap((order) => order.baskets)
const rowMap = (team: Pick<BasketTeam, 'orders'>): ReadonlyMap<string, TeamRow> => new Map(rowsOf(team).map((row) => [row.bundleId, row]))

/** 'YYYY-MM-DD' as "24/12"; `today` for the site's day now; null: no day. */
export function dayWord(day: string | null | undefined, today: string): { readonly today: boolean; readonly over: boolean; readonly words: string } | null {
  if (!day) return null
  return { today: day === today, over: day < today, words: `${day.slice(8, 10)}/${day.slice(5, 7)}` }
}

/** True when the instant is of the site's day now (its time says enough); an older one is said with its day. */
export const isOfToday = (at: string, today: string, zone: string): boolean => businessDate(new Date(at), zone) === today

// ---- what this phone holds and has not sent ----------------------------------------------------------------------------------------------

const givesIn = (item: Pick<QueueItem, 'payload'>): ShareGiveBody[] => (Array.isArray(item.payload.gives) ? (item.payload.gives as ShareGiveBody[]) : [])

/** The baskets of this person's share-outs that wait on this phone: they are proposed to nobody a second time (another leader's on a shared tablet hide nothing: who sends first gives). */
export const keptBaskets = (items: readonly Pick<QueueItem, 'kind' | 'state' | 'payload' | 'workerId'>[], me: string | null): ReadonlySet<string> =>
  new Set(items.filter((item) => item.kind === SHARE_KIND && item.state === 'waiting' && item.workerId === me).flatMap((item) => givesIn(item).flatMap((give) => give.bundleIds)))

/** The last share-out the office refused after it waited here: nothing of it was given, and the leader must hear it. null: none. */
export function refusedShare(items: readonly Pick<QueueItem, 'kind' | 'state' | 'payload' | 'clientEventId' | 'refusal' | 'workerId'>[], me: string | null, team: Pick<BasketTeam, 'orders'>): { readonly id: string; readonly code: string; readonly count: number; /** The baskets that stopped it, by name. */ readonly names: readonly string[] } | null {
  const last = items.filter((item) => item.kind === SHARE_KIND && item.state === 'refused' && item.workerId === me).at(-1)
  if (!last) return null
  const ids = givesIn(last).flatMap((give) => give.bundleIds)
  // The office's words name each basket that stopped it: those of this press that stand in them.
  const said = new Set((last.refusal?.message ?? '').split(/[\s.,:;]+/))
  const rows = rowMap(team)
  return { id: last.clientEventId, code: last.refusal?.code ?? '', count: ids.length, names: ids.flatMap((id) => (rows.has(id) ? [basketNameOf(rows.get(id)!.code)] : [])).filter((name) => said.has(name)) }
}

// ---- the window: who gets which basket ---------------------------------------------------------------------------------------------------

/** What the window shares out: the baskets nobody has, the ones of everybody who is missing, or the ones of one person who goes home. */
export type ShareFrom = { readonly kind: 'waiting' } | { readonly kind: 'away' } | { readonly kind: 'person'; readonly key: string }

export interface ShareRow {
  readonly bundleId: string
  readonly basket: TeamRow
  /** Who gets it; null: nobody in this press. */
  readonly to: string | null
  /** The proposed person who is not set up for this step (the press asks for a reason); null: nobody, or not known. */
  readonly unfit: string | null
  /** Who has it now (their baskets are passed on); null: nobody. */
  readonly from: string | null
  /** Why the last press stopped at it. */
  readonly stopped: StoppedBasket | null
}

export interface SharePerson {
  readonly key: string
  readonly label: string
  readonly name: string
  readonly mine: boolean
  readonly here: boolean
}

const proposalOf = (day: LeaderDayRead, from: ShareFrom): readonly (TeamShareRead & { readonly from: string | null })[] =>
  from.kind === 'waiting' ? day.shares.map((share) => ({ ...share, from: null })) : day.offers.filter((offer) => (from.kind === 'away' ? offer.away : offer.key === from.key)).flatMap((offer) => offer.shares.map((share) => ({ ...share, from: offer.key })))

/** The window's rows, as proposed; a basket that waits on this phone already, or that the list does not carry, is left out. */
export function shareRowsOf(team: BasketTeam, from: ShareFrom, kept: ReadonlySet<string> = new Set()): ShareRow[] {
  if (!team.day) return []
  const rows = rowMap(team)
  return proposalOf(team.day, from).flatMap((share): ShareRow[] => {
    const basket = rows.get(share.bundleId)
    return basket && !kept.has(share.bundleId) ? [{ bundleId: share.bundleId, basket, to: share.key, unfit: share.unfit ? share.key : null, from: share.from, stopped: null }] : []
  })
}

/** The people a basket may go to: who is here first, the reader last; never the ones the baskets come from. */
export function sharePeopleOf(team: Pick<BasketTeam, 'people' | 'day'>, from: ShareFrom, meKey: string | null): SharePerson[] {
  const names = team.people.map((person) => person.name)
  const leaves = (key: string) => (from.kind === 'person' ? key === from.key : from.kind === 'away' ? (team.day?.offers.some((offer) => offer.away && offer.key === key) ?? false) : false)
  return team.people
    .flatMap((person): SharePerson[] => (person.name === null || leaves(person.key) ? [] : [{ key: person.key, name: person.name, label: handShortName(person.name, names), mine: person.key === meKey, here: person.signedIn === true }]))
    .sort((a, b) => Number(b.here) - Number(a.here) || Number(a.mine) - Number(b.mine))
}

/** Another person for one row; picking the one it has takes it out of the press. */
export const withPerson = (rows: readonly ShareRow[], bundleId: string, key: string | null, /** Who has it by now, when the row says so. */ holder: string | null = null): ShareRow[] =>
  rows.map((row) => (row.bundleId === bundleId ? { ...row, to: row.to === key ? null : key, from: row.stopped?.stop === 'TAKEN' && holder !== null ? holder : row.from, stopped: null } : row))

/** After a press that was stopped: each such basket says why and goes to nobody, so the next press gives the others. */
export const withStops = (rows: readonly ShareRow[], stopped: readonly StoppedBasket[]): ShareRow[] =>
  rows.map((row) => {
    const stop = stopped.find((one) => one.bundleId === row.bundleId)
    return stop ? { ...row, to: null, stopped: stop } : row
  })

export const shareCount = (rows: readonly ShareRow[]): number => rows.filter((row) => row.to !== null).length

/** The press: each person once with all their baskets; the baskets the window showed with somebody are passed on, each from that person. */
export function pressOf(rows: readonly ShareRow[]): { readonly gives: ShareGiveBody[]; readonly passOn: SeenWith[] } {
  const byPerson = new Map<string, string[]>()
  for (const row of rows) if (row.to !== null) byPerson.set(row.to, [...(byPerson.get(row.to) ?? []), row.bundleId])
  return { gives: [...byPerson].map(([workerId, bundleIds]) => ({ workerId, bundleIds })), passOn: rows.flatMap((row) => (row.to !== null && row.from !== null ? [{ bundleId: row.bundleId, workerId: row.from }] : [])) }
}

/** The names of the people the baskets come from ("Omar", "Omar, Petra"). */
export const fromNames = (team: Pick<BasketTeam, 'people'>, rows: readonly ShareRow[]): string[] => {
  const names = team.people.map((person) => person.name)
  return [...new Set(rows.flatMap((row) => (row.from ? [row.from] : [])))].flatMap((key) => {
    const name = team.people.find((person) => person.key === key)?.name
    return name ? [handShortName(name, names)] : []
  })
}

/** Who has a basket now, by the newest read: the row of a stopped press says who was quicker. */
export const holderNow = (team: Pick<BasketTeam, 'orders'>, bundleId: string): string | null => {
  const row = rowsOf(team).find((one) => one.bundleId === bundleId)
  return row?.worker?.name ?? row?.givenTo?.name ?? null
}

/** … and which person of the team that is; null: nobody of the team, or not known. */
export const holderKeyNow = (team: Pick<BasketTeam, 'orders' | 'people'>, bundleId: string): string | null => {
  const row = rowsOf(team).find((one) => one.bundleId === bundleId)
  if (!row) return null
  return team.people.find((person) => person.holds?.bundleId === bundleId || person.working?.includes(row.code))?.key ?? team.people.find((person) => person.given?.includes(row.code))?.key ?? null
}

// ---- the lists of the first screen -------------------------------------------------------------------------------------------------------

/** How many cards of one list the first screen holds; the rest stand behind the button of all baskets. */
export const SHOWN = Object.freeze({ late: 2, free: 1, half: 3, tomorrow: 2 })

export interface LateCard {
  readonly basket: TeamRow
  readonly why: LeaderDayRead['mayBeLate'][number]['why']
  readonly then: LeaderDayRead['mayBeLate'][number]['then']
  /** Nobody has it: it is given from here. */
  readonly free: boolean
}

export function lateCardsOf(team: BasketTeam): LateCard[] {
  const rows = rowMap(team)
  return (team.day?.mayBeLate ?? []).flatMap((late) => {
    const basket = rows.get(late.bundleId)
    return basket ? [{ basket, why: late.why, then: late.then, free: basket.state === 'WAITING' && !basket.givenTo }] : []
  })
}

/** Who is here with nothing to do, while baskets wait. */
export function freeNow(team: BasketTeam, meKey: string | null, waits: number): SharePerson[] {
  if (waits === 0) return []
  const busy = new Set(team.people.filter((person) => person.holds !== null || (person.working ?? []).length > 0 || (person.given ?? []).length > 0 || person.elsewhere === true).map((person) => person.key))
  return sharePeopleOf(team, { kind: 'waiting' }, meKey).filter((person) => person.here && !person.mine && !busy.has(person.key))
}

/** Work somebody began and did not finish: it is what the next leader finds on the tables. */
export const halfDoneOf = (team: Pick<BasketTeam, 'orders'>): TeamRow[] => rowsOf(team).filter((row) => row.state !== 'WAITING')

/** What waits for tomorrow, the first day first (a late one before all). */
export const forTomorrowOf = (team: Pick<BasketTeam, 'orders'>): TeamRow[] =>
  rowsOf(team)
    .filter((row) => row.state === 'WAITING')
    .sort((a, b) => Number(b.flags.first) - Number(a.flags.first) || ((a.due ?? '9') < (b.due ?? '9') ? -1 : (a.due ?? '9') > (b.due ?? '9') ? 1 : 0) || a.code.localeCompare(b.code))

/** The baskets the first button shares out now (without the ones that wait on this phone). */
export const waitingShares = (team: BasketTeam, kept: ReadonlySet<string>): number => shareRowsOf(team, { kind: 'waiting' }, kept).length

/** What the next leader finds: the work somebody began, and the problems that are open, each in the floor's words. */
export function handFactsOf(team: Pick<BasketTeam, 'orders' | 'forYou'>, readAt: number, words: (item: ForYouItem) => string | null): HandFacts {
  const rows = rowMap(team)
  return { half: halfDoneOf(team), problems: team.forYou.filter((item) => item.kind === 'PROBLEM').map((item) => ({ key: `${item.bundleId ?? ''}:${item.at}`, row: item.bundleId ? (rows.get(item.bundleId) ?? null) : null, words: words(item) ?? item.words })), readAt }
}

// ---- will be late ------------------------------------------------------------------------------------------------------------------------

export interface LateChoice {
  /** Late by this many days (the server's own four choices). */
  readonly days: (typeof LATE_DAYS)[number]
  /** The new day; null: the promised day is unknown or too long over, so only the days are said. */
  readonly day: string | null
}

/** The days the leader may name: the promised day and 1, 2, 3 or 5 days more, never one that is over already. The first one is picked. */
export function lateChoicesOf(due: string | null | undefined, today: string): readonly LateChoice[] {
  const named = due ? LATE_DAYS.map((days) => ({ days, day: plusDays(due, days) as string })).filter((choice) => choice.day > today) : []
  return named.length > 0 ? named : LATE_DAYS.map((days) => ({ days, day: null }))
}

export interface OfficeAnswer {
  readonly id: string
  readonly basket: TeamRow
  /** The day moved; false: the day stays. */
  readonly moved: boolean
  readonly day: string | null
  readonly at: string
}

const seenOf = (answer: Pick<OfficeAnswer, 'basket' | 'at'>): SeenItem => ({ kind: 'ANSWER', bundleId: answer.basket.bundleId, at: answer.at })
export { seenOf as answerSeenItem }

/** What the office answered and was not read on this phone, the newest first. */
export function answersOf(team: BasketTeam, seen: readonly string[]): OfficeAnswer[] {
  const rows = rowMap(team)
  return (team.day?.late ?? [])
    .flatMap((late): OfficeAnswer[] => {
      const basket = rows.get(late.bundleId)
      return basket && late.answeredAt ? [{ id: late.id, basket, moved: late.state === 'CHANGED', day: late.day, at: late.answeredAt }] : []
    })
    .filter((answer) => !seen.includes(seenKeyOf(seenOf(answer))))
    .sort((a, b) => b.at.localeCompare(a.at))
}

/** Told, and the office has not answered: the baskets the leader need not think of now. */
export const waitsForOffice = (team: BasketTeam): readonly { readonly id: string; readonly code: string }[] => (team.day?.late ?? []).filter((late) => late.state === 'OPEN').map(({ id, code }) => ({ id, code }))

export { LATE_REASONS, type LateReason }
