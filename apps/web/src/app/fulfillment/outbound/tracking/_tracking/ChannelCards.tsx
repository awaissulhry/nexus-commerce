'use client'

/**
 * Outbound › Tracking to channels — the four channel cards (board O23, states O23b; visual pass 12-14). One card per
 * channel the job serves, in one row (one column on a phone):
 *
 *   eBay  [● Dry run] (i)                     next run in 1 min
 *   ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬ (StageBar share, sm)
 *   ■ Sent 1   ■ Failed 2   ■ Missing 1
 *
 * The card is one press (`Card pressLabel`): it shows only that channel's uploads, pressed again every channel. Dry run
 * and Off carry a warning edge and the switch's words in the info icon (they replace the old banners); Off says "Not
 * sent on this server" instead of the next run. Counts not read (a failed read, an older API): the mode only and one
 * line, never a bar built from the rows on the page.
 */
import { Card, Countdown } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import { InfoTip, Pill } from '@/design-system/primitives'
import { COUNTS_NOT_READ, LOADING_SEGS, type ChannelCardView } from './trackingModel'
import s from './tracking.module.css'

export interface ChannelCardsProps {
  cards: readonly ChannelCardView[]
  /** The job's next run (null: its cron is off or the API does not say). */
  nextRunAt: string | null
  onPress: (channel: string) => void
  /** The next run came: read again. */
  onRun: () => void
}

export function ChannelCards({ cards, nextRunAt, onPress, onRun }: ChannelCardsProps) {
  return (
    <div className={s.chcards} role="group" aria-label="Channels: press one to show only its uploads">
      {cards.map((c) => (
        <Card
          key={c.channel}
          className={s.chcard}
          tone={c.warn ? 'warning' : undefined}
          onClick={() => onPress(c.channel)}
          pressed={c.pressed}
          pressLabel={c.pressLabel}
        >
          <div className={s.chcardHead}>
            <span className={s.chcardName}>{c.name}</span>
            <Pill tone={c.mode.tone} dot>{c.mode.label}</Pill>
            {c.tip && <InfoTip tip={c.tip} />}
            <span className={s.chcardRun}>
              {c.off ? 'Not sent on this server' : nextRunAt ? (
                <Countdown to={nextRunAt} label={(left) => `next run in ${left}`} doneLabel="running now" onDone={onRun} announce={false} />
              ) : null}
            </span>
          </div>
          {c.state === 'unread' ? (
            <p className={s.chcardNone}>{COUNTS_NOT_READ}</p>
          ) : (
            <StageBar
              label={c.barLabel}
              size="sm"
              percent={false}
              status={c.state === 'loading' ? 'loading' : 'ready'}
              segments={c.state === 'loading' ? LOADING_SEGS : c.segments}
              labels={{ empty: c.emptyWords }}
            />
          )}
        </Card>
      ))}
    </div>
  )
}
