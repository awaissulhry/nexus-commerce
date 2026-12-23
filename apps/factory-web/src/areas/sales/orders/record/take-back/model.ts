import { standsSentence, type BothWords } from '@nexus/factory-domain/core/take-back'
import type { Locale } from '../../../../../lib/i18n/locales'
import type { Translate } from '../../../../../lib/i18n/messages'
import { formatDate, formatDateTime } from '../../../../../lib/i18n/format'
import type { SaidPart } from '../../../../../lib/undo/model'
import type { TakeBackAct, TakeBacks } from '../../draft/look-api'

/** "Take back…" of an order, pure: each act's words, why it cannot go back now with the record in the way, and what the press names first. */
export interface ActSaid {
  readonly act: TakeBackAct
  readonly title: string
  readonly line: string
  /** null: it can go back now. */
  readonly held: string | null
  readonly record: { readonly type: string; readonly id: string; readonly label: string } | null
}

const day = (value: string, locale: Locale): string => formatDate(`${value.slice(0, 10)}T12:00:00Z`, { locale })

export function actsSaid(read: TakeBacks, f: Translate, locale: Locale): ActSaid[] {
  const inWords = (words: BothWords): string => words[locale]
  return read.acts.map((act) => {
    const values: Readonly<Record<string, string>> = act.kind === 'PROMISE' ? { from: day(act.from ?? '', locale), to: day(act.to ?? '', locale) } : act.kind === 'PRIORITY' ? { from: f(`tb.priority.${act.from}`), to: f(`tb.priority.${act.to}`) } : {}
    const first = act.door.stands[0]
    return {
      act,
      // An order that started in parts: which of them goes back.
      title: act.print && act.print.of.length > 0 ? f('tb.act.PRINT_PART', { of: act.print.of.join(', ') }) : f(`tb.act.${act.kind}`, values),
      line: [act.by, formatDateTime(act.at, { locale }), act.told ? f('tb.told') : null].filter(Boolean).join(' · '),
      held: !act.door.offered ? f('tb.noRight') : act.door.held ? inWords(first ? standsSentence(first) : act.door.held) : null,
      record: first ? { type: first.type, id: first.id, label: first.label } : null,
    }
  })
}

/** What a take-back of the confirm leaves, said before the press: papers that were sent, a deposit asked, teams and drafts that stay. */
export function confirmLeaves(read: TakeBacks, f: Translate): string[] {
  const { confirm } = read
  return [
    ...(confirm.paperSent.length > 0 ? [f('tb.leaves.paper', { to: confirm.paperSent.join(', ') })] : []),
    ...(confirm.depositAsked ? [f('tb.leaves.deposit')] : []),
    ...(confirm.teamsStay ? [f('tb.leaves.teams')] : []),
    ...(confirm.draftWorkOrders.length > 0 ? [f('tb.leaves.drafts', { numbers: confirm.draftWorkOrders.join(', ') })] : []),
  ]
}

/** What a take-back leaves as it is, said before the press; nothing: one press is enough. */
export const leavesOf = (act: Pick<TakeBackAct, 'kind'>, read: TakeBacks, f: Translate): string[] =>
  act.kind === 'CONFIRM' ? confirmLeaves(read, f) : act.kind === 'CANCEL' ? [f('tb.leaves.cancelled'), ...(read.confirm.teamsStay ? [f('tb.leaves.teams')] : [])] : act.kind === 'CLOSE' && read.asksEnded > 0 ? [f('tb.leaves.asks', { count: read.asksEnded })] : []

/** The second step (words, or what it leaves) is asked only when there is something to say or a reason to write; else one press takes it back. */
export const needsWindow = (act: TakeBackAct, leaves: readonly string[]): boolean => act.door.asksReason || leaves.length > 0

/** Why the server refused a take-back, as one sentence. */
export const refusalText = (parts: readonly SaidPart[]): string => parts.map((part) => part.text).join('')
