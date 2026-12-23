import { businessDate } from '@nexus/factory-domain/core/time'
import { formatTime } from '../../../../lib/i18n/format'
import type { Locale } from '../../../../lib/i18n/locales'
import type { Translate } from '../../../../lib/i18n/messages'
import { basketNameOf } from '../../../../lib/production/basket-name'
import type { NowBasket, NowRow } from '../api'
import { dueWords, oldest, sinceOf, wordsIn, type Departments } from '../model'

/** The page's sentences, from the facts of a row: said once, for the list and for the panel. */

export interface Say {
  readonly t: Translate
  /** The board's words: what the floor gave as the reason of "will be late". */
  readonly board: Translate
  readonly locale: Locale
  readonly now: Date
  readonly today: string
  readonly departments: Departments
}

/** 18/12 (18/12/2027 in another year). */
export const dayWords = (day: string, today: string): string => {
  const [year, month, date] = day.split('-')
  return year === today.slice(0, 4) || Math.abs(Number(year) - Number(today.slice(0, 4))) * 12 + Number(month) - Number(today.slice(5, 7)) < 6 ? `${date}/${month}` : `${date}/${month}/${year}`
}

export function sinceWords(iso: string | null, say: Say): string | null {
  if (iso === null) return null
  const since = sinceOf(iso, say.now, (date) => businessDate(date))
  const time = formatTime(iso, { locale: say.locale })
  if (since.kind === 'minutes') return since.minutes < 1 ? say.t('since.now') : say.t('since.minutes', { count: since.minutes })
  if (since.kind === 'time') return say.t('since.time', { time })
  return since.kind === 'yesterday' ? say.t('since.yesterday', { time }) : say.t('since.day', { day: dayWords(businessDate(new Date(iso)), say.today) })
}

/** The day of a row and what is said under it: "18/12" and "4 days late"; `tone`: how it is drawn. */
export function dayOf(row: Pick<NowRow, 'due' | 'late' | 'reason' | 'calls'>, say: Say): { readonly day: string; readonly words: string; readonly tone: 'late' | 'near' | 'plain' } {
  if (row.due === null) {
    const at = row.calls[0]?.sentAt
    return at ? { day: formatTime(at, { locale: say.locale }), words: say.t('due.called'), tone: 'plain' } : { day: '—', words: say.t('due.none'), tone: 'plain' }
  }
  const day = dayWords(row.due, say.today)
  if (row.late?.why === 'DAY_OVER') return { day, words: say.t('late.dayOver', { count: row.late.days }), tone: 'late' }
  const due = dueWords(row.due, say.today)
  return { day, words: say.t(due.key, { count: due.count }), tone: due.key === 'due.tomorrow' || due.key === 'due.today' ? 'near' : 'plain' }
}

export const titleOf = (row: NowRow, say: Say): string => row.title ?? row.number ?? row.calls[0]?.place ?? say.t('row.noName')
export const underTitle = (row: NowRow, say: Say): string => (row.kind === 'CALL' ? say.t('row.noOrder') : [row.repair ? say.t('row.repair') : null, row.title ? row.number : null, row.customer?.name ?? row.customer?.code].filter(Boolean).join(' · '))

const aboutOf = (row: NowRow): NowBasket[] => row.baskets.filter((basket) => row.about.includes(basket.bundleId))
const placeOf = (baskets: readonly NowBasket[], say: Say): string | null => {
  const ids = [...new Set(baskets.map((basket) => basket.departmentId))]
  return ids.length === 1 && ids[0] ? (say.departments.get(ids[0])?.shortName ?? null) : null
}

/** Who has a basket and since when: one short line. */
export function basketWords(basket: NowBasket, say: Say, repair = false): string {
  const { t } = say
  const since = sinceWords(basket.since, say)
  const tail = since ? ` ${since}` : ''
  if (basket.ready) return t(repair ? 'basket.repairDone' : 'basket.ready')
  if (basket.held) return t('basket.held')
  if (basket.state !== 'WAITING') return t(basket.state === 'PAUSED' ? 'basket.paused' : 'basket.works', { name: basket.worker ?? t('someone') })
  if (basket.given) return t('basket.given', { name: basket.given.name ?? t('someone') })
  return `${t('basket.nobody')}${tail}`
}

/** Why the row stands where it stands: the bold words, and the line under them. */
export function whyOf(row: NowRow, say: Say): { readonly title: string; readonly line: string | null } {
  const { t } = say
  const about = aboutOf(row)
  const since = sinceWords(oldest(about.map((basket) => basket.since)), say)
  const place = placeOf(about, say)
  switch (row.reason) {
    case 'CALL': {
      const call = row.calls[0]
      return call ? { title: wordsIn(call.words, say.locale), line: t('why.asks', { name: call.by ?? t('floor'), since: sinceWords(call.sentAt, say) ?? '' }) } : { title: t('why.WAITS'), line: null }
    }
    case 'FIRST_YES':
      if (row.firsts[0]?.other) return { title: t('why.FIRST_OTHER'), line: row.firsts[0].other[say.locale === 'it' ? 'it' : 'en'] }
      return { title: t('why.FIRST_YES'), line: row.firsts[0]?.note ?? t('why.firstYes') }
    case 'FIRST_CHANGE':
      return { title: t('why.FIRST_CHANGE'), line: row.firsts[0]?.note ?? null }
    case 'FIRST_WAITS':
      return { title: t('why.FIRST_WAITS'), line: t('why.firstAsk') }
    case 'TO_START':
      return { title: t('why.TO_START'), line: row.pieces ? t('why.pieces', { count: row.pieces }) : null }
    case 'PART_LEFT':
      return { title: t('why.PART_LEFT', { count: row.toStart }), line: t('why.partLeft') }
    case 'READY':
      // Not to ship: its work order is completed first, then its safety check is made.
      if (row.repair) return { title: t('why.repairDone'), line: t('why.repairNext') }
      return { title: t('why.READY', { count: about.length }), line: t('why.checked') }
    case 'HOLD': {
      const hold = row.holds[0]
      return { title: t('why.HOLD'), line: hold ? [wordsIn(hold.words, say.locale), sinceWords(hold.since, say)].filter(Boolean).join(' · ') : null }
    }
    case 'FLOOR_SAYS': {
      const open = [...row.lates].filter((late) => late.state === 'OPEN').sort((a, b) => b.days - a.days)[0]
      return { title: t('why.FLOOR_SAYS', { count: open?.days ?? row.late?.days ?? 1 }), line: open ? t('why.says', { name: open.by ?? t('floor'), why: say.board(`lateReason.${open.reason}`) }) : null }
    }
    case 'NO_TEAM':
      return { title: t('why.NO_TEAM'), line: since ? t('why.workWaits', { since }) : null }
    case 'NOBODY':
      // Its team has it, and only the team leader gives baskets out here: the office has done its part.
      if (row.act === 'LOOK' && row.teams[0]) return { title: t('why.teamHas', { team: row.teams[0].name }), line: [t('why.toGive', { count: about.length }), since].filter(Boolean).join(' ') }
      return { title: t('why.NOBODY', { count: about.length }), line: [place ? t('why.waitAt', { count: about.length, place }) : t('why.wait', { count: about.length }), since].filter(Boolean).join(' ') }
    case 'DAY_OVER':
      return { title: t('why.DAY_OVER'), line: t('why.open', { count: row.baskets.filter((basket) => !basket.ready).length }) }
    case 'WORKING': {
      const names = [...new Set(about.map((basket) => basket.worker))]
      return { title: names.length === 1 && names[0] ? t('why.works', { name: names[0] }) : t('why.WORKING', { count: about.length }), line: [place, since].filter(Boolean).join(' · ') || null }
    }
    case 'GIVEN': {
      const names = [...new Set(about.map((basket) => basket.given?.name ?? null))]
      return { title: names.length === 1 && names[0] ? t('why.has', { name: names[0], count: about.length }) : t('why.GIVEN', { count: about.length }), line: [place, since].filter(Boolean).join(' · ') || null }
    }
    case 'WAITS':
      return { title: t('why.WAITS'), line: [place, since].filter(Boolean).join(' · ') || null }
  }
}

/** "size 50"; a size that says it itself ("One size") stands alone. */
const sizeWords = (size: string, t: Translate): string => (/size|taglia/i.test(size) ? size : t('basket.size', { size }))

/** "B-0401 · size 50 · 20 pieces" without the name. */
export const basketFacts = (basket: NowBasket, t: Translate): string => [basket.size ? sizeWords(basket.size, t) : null, basket.pieces ? t('basket.pieces', { count: basket.pieces }) : null].filter(Boolean).join(' · ')
export const nameOf = (basket: Pick<NowBasket, 'code'>): string => basketNameOf(basket.code)

/** What Sales is asked, written from the row's facts; the person changes it as they like. */
export function askWords(row: Pick<NowRow, 'number' | 'late' | 'lates' | 'reason'>, t: Translate): string {
  const order = row.number ?? ''
  if (row.reason === 'FIRST_WAITS') return t('ask.first', { order })
  if (row.reason === 'FIRST_CHANGE') return t('ask.firstChange', { order })
  const says = [...row.lates].filter((late) => late.state === 'OPEN').sort((a, b) => b.days - a.days)[0]
  if (says) return t('ask.floorSays', { order, count: says.days })
  if (row.late?.why === 'DAY_OVER') return t('ask.dayOver', { order, count: row.late.days })
  return t('ask.about', { order })
}
