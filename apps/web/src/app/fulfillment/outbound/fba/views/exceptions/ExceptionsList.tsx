'use client'

/**
 * FBA home › Today › All exceptions (`?exceptions=all`, FBA v3 FW-22; board F35 FbaExceptionCards, phone F43): every open
 * card with an exception — one card per send, each naming the limit that stopped it, its words and its one-tap fixes
 * (the blue one is Nexus's pick). The cards are Today's (`ExceptionCard`, `cardView`); a card's name opens the exception
 * window over this list (▲ / ▼ walk these cards). `&code=` narrows to one kind.
 *
 * The read is the home's (GET /api/fba/inbound/automation/exceptions, again on fba.automation_changed); decide is
 * `useExceptionDecide`, the same call as Today and the window. Nothing here changes an Amazon FBA quantity.
 */
import { CheckCircle2 } from 'lucide-react'

import { Card, EmptyState } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import { ConflictBanner, RefreshFailedBanner } from '../../../../_ui/AreaStates'
import { ReadError } from '../../../../_ui/ReadError'
import { FBA_HOME } from '../../../_lib/fbaLegacyRedirect'
import { checkLabel, cardView, type TodayAnswer, type TodayCard } from '../today/todayModel'
import { ExceptionCard } from './ExceptionCard'
import { decideContext, listWords, windowHref, type ExceptionList } from './exceptionsModel'
import { useExceptionDecide } from './useExceptionDecide'
import s from './exceptions.module.css'

export const LIST_COPY = {
  sub: 'One card per send (or per SKU when only that line is outside). The blue fix is the one Nexus picks; every fix says what it costs and whether it stays inside the limits. Every card names the limit that stopped it.',
  newest: (n: number) => `Showing the newest ${n} cards.`,
} as const

export function ExceptionsList({ list, cards, error, loading, updatedAt, onReload, today, query, code, heldReason, phone, timeZone, onDecided }: {
  list: ExceptionList | null
  /** The cards in Today's shape (`listCards`), in the order shown. */
  cards: TodayCard[]
  error: string | null
  loading: boolean
  updatedAt: number | null
  onReload: () => void
  today: TodayAnswer | null
  /** The address now (a card's name keeps it and adds `exception=`). */
  query: string
  /** The kind the list is narrowed to (`&code=`), else null. */
  code: string | null
  heldReason: string | null
  phone: boolean
  timeZone: string
  /** After a decide: Today and the header re-read too. */
  onDecided: () => void
}) {
  const decide = useExceptionDecide({ heldReason, timeZone, onSettled: () => { onReload(); onDecided() } })
  const ctx = decideContext(heldReason, today)

  if (!list) {
    if (error) return <ReadError thing="the FBA exceptions" error={error} shown={false} onRetry={onReload} reading={loading} />
    return (
      <div className={s.list} aria-busy="true" aria-label="Reading the FBA exceptions">
        <Skeleton width="70%" height={14} />
        <div className={s.cards}>{[0, 1].map((i) => <Skeleton key={i} height={180} />)}</div>
      </div>
    )
  }

  return (
    <div className={s.list} data-fba-exceptions>
      {!phone && <p className={s.sub}>{LIST_COPY.sub}</p>}
      <RefreshFailedBanner thing="the FBA exceptions" error={error} at={updatedAt} onRetry={onReload} reading={loading} />
      <ConflictBanner sentence={decide.conflict} onReload={() => { decide.clearConflict(); onReload(); onDecided() }} reading={loading} />
      {(code || cards.length > 0) && (
        <p className={s.filterLine}>
          <span>{code ? `${checkLabel(code)} only · ` : ''}{listWords(cards)}</span>
          {code && <Link className={s.link} href={`${FBA_HOME}?exceptions=all`}>Show every kind</Link>}
        </p>
      )}
      {cards.length === 0 ? (
        <Card padded>
          <EmptyState
            icon={<CheckCircle2 size={22} aria-hidden />}
            title="Nothing needs you"
            description={code ? `No open card stopped at ${checkLabel(code)}.` : 'Every send of the last run stayed inside the limits, or a person decided it.'}
            action={<Button size="sm" touch={phone} asChild><Link href={FBA_HOME}>Today</Link></Button>}
          />
        </Card>
      ) : (
        <div className={s.cards}>
          {cards.map((card) => {
            const view = cardView(card, ctx, today?.needsYou.comingLater ?? {})
            return (
              <ExceptionCard
                key={card.proposalId}
                card={card}
                view={{ ...view, href: windowHref(query, card.proposalId) }}
                phone={phone}
                timeZone={timeZone}
                busy={decide.busy}
                error={decide.errors[card.proposalId] ?? null}
                done={decide.done[card.proposalId] ?? null}
                onFix={(fix) => decide.press(card, fix)}
              />
            )
          })}
        </div>
      )}
      {list.next && <p className={s.sub}>{LIST_COPY.newest(list.cards.length)}</p>}
      {decide.dialog}
    </div>
  )
}
