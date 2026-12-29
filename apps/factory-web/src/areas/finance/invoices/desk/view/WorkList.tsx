'use client'

import { Button, Checkbox, Pill } from '@nexus/ui/primitives'
import { Banner, EmptyState, PressableRow } from '@nexus/ui/components'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { dayInstant, daysBetween, decimal, money, companyToday, sdiErrorKey } from '../../../_shared/model'
import { monthClosed, waitSaid } from '../../../../_shared/invoice-waits/model'
import { mailProblemKey, type Group, type Row, type RowKind } from '../model'

/** What waits, in groups: a row opens on the side; goods and reminders can be ticked and go together. Fetches nothing. */
export function WorkList({
  groups,
  pick,
  ticked,
  tickable,
  mayPrice,
  remindersOff,
  onPick,
  onTick,
  onTickAll,
  onUndo,
  remindHref,
}: {
  readonly groups: readonly Group[]
  readonly pick: string | null
  readonly ticked: ReadonlySet<string>
  readonly tickable: (row: Row) => boolean
  /** The reader sees prices; without the right a row has no amount at all. */
  readonly mayPrice: boolean
  /** Customers are late and the company's reminders are off; null: nothing to say. */
  readonly remindersOff: number | null
  readonly onPick?: (key: string) => void
  readonly onTick?: (key: string) => void
  readonly onTickAll?: (kind: RowKind, on: boolean) => void
  readonly onUndo?: (pressId: string) => void
  readonly remindHref: string | null
}) {
  const t = useT('finance-desk')
  if (groups.length === 0) return <EmptyState title={t('empty.title')} description={t('empty.body')} />
  return (
    <div className="fw-ivd-groups">
      {groups.map((group) => {
        const can = group.rows.filter(tickable)
        const all = can.length > 0 && can.every((row) => ticked.has(row.key))
        return (
          <section key={group.kind} aria-label={t(`group.${group.kind}`, { count: group.count })}>
            <div className="fw-ivd-group">
              <h2>{t(`group.${group.kind}`, { count: group.count })}</h2>
              {can.length > 1 && (
                <Button size="sm" variant="link" onClick={() => onTickAll?.(group.kind, !all)}>
                  {t(all ? 'tick.none' : 'tick.all')}
                </Button>
              )}
            </div>
            {group.kind === 'late' && remindersOff !== null && (
              <Banner
                tone="info"
                title={t('remind.off', { count: remindersOff })}
                action={
                  remindHref ? (
                    <Button size="sm" asChild>
                      <a href={remindHref}>{t('remind.switch')}</a>
                    </Button>
                  ) : undefined
                }
              />
            )}
            {group.rows.map((row) => (
              <WorkRow key={row.key} row={row} current={row.key === pick} ticked={ticked.has(row.key)} tickable={tickable(row)} hasTicks={can.length > 0} mayPrice={mayPrice} onPick={onPick} onTick={onTick} onUndo={onUndo} />
            ))}
            {group.count > group.rows.length && <p className="fw-fin-hint fw-ivd-more">{t('group.more', { count: group.count - group.rows.length })}</p>}
          </section>
        )
      })}
    </div>
  )
}

function WorkRow({ row, current, ticked, tickable, hasTicks, mayPrice, onPick, onTick, onUndo }: { readonly row: Row; readonly current: boolean; readonly ticked: boolean; readonly tickable: boolean; readonly hasTicks: boolean; readonly mayPrice: boolean; readonly onPick?: (key: string) => void; readonly onTick?: (key: string) => void; readonly onUndo?: (pressId: string) => void }) {
  const t = useT('finance-desk')
  const f = useT('finance')
  const locale = useLocale()
  const today = companyToday()
  const day = (value: string) => formatDate(value.length === 10 ? dayInstant(value) : value, { locale })
  const words = lineOf(row, { t, f, day, today, pieces: (value) => decimal(value, locale, 2) })
  return (
    <div className={`fw-ivd-row${current ? ' is-current' : ''}`}>
      {hasTicks && <span className="fw-ivd-tick">{tickable && <Checkbox aria-label={t('tick.one', { name: words.title })} checked={ticked} onChange={() => onTick?.(row.key)} />}</span>}
      <PressableRow
        current={current}
        onClick={() => onPick?.(row.key)}
        label={
          <span className="fw-ivd-what">
            <b>{words.title}</b>
            <span className="fw-fin-hint">{words.line}</span>
          </span>
        }
        actions={
          row.kind === 'press' && row.row.mayUndo ? (
            <Button size="sm" onClick={() => onUndo?.(row.row.id)}>
              {t('undo.go')}
            </Button>
          ) : undefined
        }
      >
        <span className="fw-ivd-sum">
          {row.kind === 'goods' && row.row.noPrice ? <Pill tone="warning">{t('goods.noPrice')}</Pill> : mayPrice && words.amount !== undefined ? <b>{money(words.amount, words.currency, locale)}</b> : null}
        </span>
        <span className={`fw-ivd-until${words.late ? ' is-late' : ''}`}>{words.until}</span>
      </PressableRow>
    </div>
  )
}

interface Line {
  readonly title: string
  readonly line: string
  readonly amount?: number | undefined
  readonly currency: string
  readonly until: string
  readonly late: boolean
}
type Say = (key: string, params?: Record<string, string | number>) => string
/** One row in words: who, what, how much, until when. */
function lineOf(row: Row, { t, f, day, today, pieces }: { t: Say; f: Say; day: (value: string) => string; today: string; pieces: (value: string) => string }): Line {
  const ago = (value: string): string => {
    const days = daysBetween(value.slice(0, 10), today)
    return days <= 0 ? t('day.today') : days === 1 ? t('day.yesterday') : day(value)
  }
  const orders = (list: readonly { number: string }[]): string | null => (list.length === 0 ? null : list.length <= 2 ? list.map((order) => order.number).join(', ') : t('orders.many', { first: list[0]!.number, count: list.length - 1 }))
  const join = (...parts: (string | null)[]): string => parts.filter(Boolean).join(' · ')
  switch (row.kind) {
    case 'press':
      return { title: row.row.party.name, line: t(row.row.kind === 'REMINDER_SEND' ? 'press.reminder' : 'press.invoice', { number: row.row.number ?? '—' }), currency: 'EUR', until: row.row.late ? t('press.late') : row.row.status === 'WAITING' ? t('press.soon') : t('press.now'), late: row.row.late }
    case 'unsent':
      return { title: join(row.row.number, row.row.party.name), line: t(mailProblemKey(row.row.mail.problem)), currency: 'EUR', until: t('unsent.state'), late: true }
    case 'goods':
      return { title: row.row.party.name, line: join(orders(row.row.orders), t('pieces', { count: Number(row.row.pieces), shown: pieces(row.row.pieces) }), t('goods.left', { day: ago(row.row.leftOn) })), amount: row.row.amount, currency: row.row.currency, until: row.row.until === null ? '' : (row.row.daysLeft ?? 0) < 0 ? t('until.over', { day: day(row.row.until) }) : t(row.row.monthly ? 'until.month' : 'until.day', { day: day(row.row.until) }), late: (row.row.daysLeft ?? 0) < 0 }
    case 'deposit': {
      const { whys } = waitSaid(row.row, { prefix: '', can: { viewParties: false, manageCompanies: false } })
      return { title: join(row.row.order?.number ?? null, row.row.party.name), line: whys.length > 0 ? whys.map((why) => f(why.key, why.params)).join(' ') : t(monthClosed(row.row) ? 'deposit.closed' : 'deposit.notMade'), amount: row.row.amount, currency: row.row.currency, until: t(row.row.daysLeft < 0 ? 'until.over' : 'until.day', { day: day(row.row.until) }), late: row.row.daysLeft < 0 }
    }
    case 'free':
      return { title: join(row.row.order.number, row.row.party.name), line: t('free.line'), amount: row.row.amount, currency: row.row.currency, until: '', late: false }
    case 'vat':
      return { title: join(row.row.order.number, row.row.party.name), line: t(`vat.${row.row.stand}`), amount: row.row.waiting.every((money) => money.amount !== undefined) ? row.row.waiting.reduce((sum, money) => sum + money.amount!, 0) : undefined, currency: row.row.waiting[0]?.currency ?? 'EUR', until: t('vat.waits'), late: true }
    case 'refused':
      return { title: join(row.row.number, row.row.party.name), line: row.row.code ? sdiWords(row.row.code, row.row.words, f) : t(row.row.state === 'ERROR' ? 'refused.error' : 'refused.no'), amount: row.row.gross, currency: row.row.currency, until: row.row.until ? t('refused.until', { day: day(row.row.until) }) : t('refused.again'), late: true }
    case 'notSent':
      return { title: join(row.row.number, row.row.party.name), line: t(`notSent.why.${row.row.why}`), amount: row.row.gross, currency: row.row.currency, until: row.row.daysLeft < 0 ? t('until.over', { day: day(row.row.until) }) : t('until.day', { day: day(row.row.until) }), late: row.row.daysLeft <= 3 }
    case 'said':
      return { title: join(row.row.order.number, row.row.party.name), line: row.row.note ? `“${row.row.note}”` : t('said.day', { day: day(row.row.paidOn) }), amount: row.row.amount, currency: row.row.currency, until: t('said.when', { day: ago(row.row.at) }), late: false }
    case 'late':
      return { title: join(row.row.number, row.row.party.name), line: join(row.row.order?.number ?? null, row.row.reminded > 0 ? t('late.reminded', { count: row.row.reminded, day: day(row.row.remindedAt!) }) : t('late.never')), amount: row.row.lateOpen, currency: row.row.currency, until: t('late.days', { count: row.row.daysLate }), late: true }
    case 'draft':
      return { title: row.row.party.name, line: join(f(`docType.${row.row.docType}`), orders(row.row.orders), t('draft.started', { day: ago(row.row.startedAt), name: row.row.startedBy ?? t('draft.somebody') })), amount: row.row.gross, currency: row.row.currency, until: row.row.until ? t('until.day', { day: day(row.row.until) }) : '', late: (row.row.daysLeft ?? 0) < 0 }
  }
}
const sdiWords = (code: string, words: string | null, f: Say): string => {
  const key = sdiErrorKey(code)
  return key ? f(key) : (words ?? code)
}

