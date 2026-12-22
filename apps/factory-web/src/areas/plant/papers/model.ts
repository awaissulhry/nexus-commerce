import type { MachineTab } from '../_tabs/MachineTabs'
import type { CountsAnswer as CalendarCounts } from '../calendar/api'
import type { CountsAnswer as ChemicalCounts } from '../chemicals/api'
import type { HealthTiles } from '../health/api'
import type { CountsAnswer as PpeCounts } from '../ppe/api'
import type { CountsAnswer as RiskCounts } from '../risk/api'

/**
 * Machines & safety › Safety papers: what the law asks for the people of the plant, one line each, which says itself what is missing. The
 * numbers are each paper's own page's (its read, its rights); nobody is named here. Pure.
 */

export const PAPERS = ['risk', 'ppe', 'health', 'training', 'chemicals', 'dates'] as const
export type Paper = (typeof PAPERS)[number]

/** A line's words: a message key with its count. */
export interface Said {
  readonly key: string
  readonly count?: number
}
export type Tone = 'ok' | 'soon' | 'missing' | 'unread'
export interface PaperLine {
  readonly id: Paper
  readonly tone: Tone
  readonly said: readonly Said[]
  readonly href: string
  /** The word of its button; null: "Open". */
  readonly act: string | null
}

export interface PapersRead {
  readonly risk?: RiskCounts | 'unread'
  readonly ppe?: PpeCounts | 'unread'
  readonly health?: HealthTiles | 'unread'
  readonly training?: { readonly overdue: number; readonly dueSoon: number } | 'unread'
  readonly chemicals?: ChemicalCounts | 'unread'
  readonly dates?: CalendarCounts | 'unread'
}

export interface PapersModel {
  readonly lines: readonly PaperLine[] | null
  readonly prefix: string
  readonly tabs: readonly MachineTab[]
}

const HREF: Readonly<Record<Paper, string>> = { risk: '/plant/risk', ppe: '/plant/ppe', health: '/plant/health', training: '/people/skills?view=needs', chemicals: '/plant/chemicals', dates: '/plant/calendar' }

/** The papers a person's role reads. The doctor has the visits, and what the safety officer shows everybody. */
export function papersFor(permissions: readonly string[]): Paper[] {
  const held = new Set(permissions)
  return PAPERS.filter((paper) => (paper === 'health' ? held.has('safety.health.view') : held.has('safety.view')))
}

const some = (key: string, count: number): Said[] => (count > 0 ? [{ key, count }] : [])

function line(id: Paper, missing: readonly Said[], soon: readonly Said[], ok: Said, act: string | null = null): PaperLine {
  const said = [...missing, ...soon]
  return { id, tone: missing.length > 0 ? 'missing' : soon.length > 0 ? 'soon' : 'ok', said: said.length > 0 ? said : [ok], href: HREF[id], act: said.length > 0 ? act : null }
}

/** The lines, what is missing first. */
export function linesOf(papers: readonly Paper[], read: PapersRead): PaperLine[] {
  const lines = papers.map((id): PaperLine => {
    if (read[id] === 'unread' || read[id] === undefined) return { id, tone: 'unread', said: [{ key: 'unread' }], href: HREF[id], act: null }
    if (id === 'risk') {
      const counts = read.risk as RiskCounts
      if (counts.assessments === 0 || counts.withoutVersion >= counts.assessments) return line(id, [{ key: 'risk.none' }], [], { key: 'risk.ok' })
      return line(id, [...some('risk.unsigned', counts.signaturesMissing), ...some('risk.overdue', counts.measuresOverdue)], some('risk.review', counts.reviewsDue), { key: 'risk.ok' })
    }
    if (id === 'ppe') {
      const counts = read.ppe as PpeCounts
      return line(id, [...some('ppe.missing', counts.peopleMissingKit), ...some('ppe.unsigned', counts.receiptsNotSigned)], some('ppe.replace', counts.replacementsDue), { key: 'ppe.ok' }, 'ppe.act')
    }
    if (id === 'health') {
      const tiles = read.health as HealthTiles
      return line(id, some('health.late', tiles.overdue + tiles.beforeTask), some('health.soon', tiles.dueIn30 + tiles.returnVisits), { key: 'health.ok' }, 'health.act')
    }
    if (id === 'training') {
      const tiles = read.training as { overdue: number; dueSoon: number }
      return line(id, some('training.late', tiles.overdue), some('training.soon', tiles.dueSoon), { key: 'training.ok' }, 'training.act')
    }
    if (id === 'chemicals') {
      const counts = read.chemicals as ChemicalCounts
      return line(id, some('chemicals.missing', counts.withoutSds), [], counts.active === 0 ? { key: 'chemicals.none' } : { key: 'chemicals.ok', count: counts.active })
    }
    const counts = read.dates as CalendarCounts
    return line(id, [...some('dates.late', counts.overdue), ...some('dates.roles', counts.rolesWithoutPerson)], some('dates.soon', counts.dueSoon), { key: 'dates.ok' })
  })
  const rank: Readonly<Record<Tone, number>> = { missing: 0, soon: 1, unread: 2, ok: 3 }
  return lines.map((one, index) => ({ one, index })).sort((a, b) => rank[a.one.tone] - rank[b.one.tone] || a.index - b.index).map(({ one }) => one)
}
