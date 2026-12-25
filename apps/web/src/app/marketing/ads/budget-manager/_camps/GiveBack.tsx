'use client'

/** All bids of a market that Nexus stopped at its limit: they are read when the question is asked, then they go back in one press. */
import type { AdsMonthRow } from '@nexus/shared/ads-month'
import type { AdsManagerAnswer, AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { NotRead, ReadingLines } from '../../_parts/states'
import { many } from '../../_parts/money/format'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { whenSaid } from '../../rules-automation/dayparting/_model/clock'
import { listWords, placeWords } from '../_model/month'
import { LowBids } from './LowBids'

export function GiveBack({ rows, held, onChanged, onClose }: { rows: readonly AdsMonthRow[]; held: string | null; onChanged: () => void; onClose: () => void }) {
  const places = [...new Set(rows.map((r) => r.place))], names = listWords(rows.map(placeWords)), since = rows.map((r) => r.stopped?.since).filter((x): x is string => !!x).sort()[0]
  const read = useRead<AdsManagerAnswer<AdsManagerCampaignLine>>(places.length && !held ? `manager/lines?${new URLSearchParams({ at: places.join(','), level: 'campaigns', size: '200', sets: 'settings,delivery,auto', status: 'on,sleeping,paused', low: 'yes', fresh: '1' })}` : null)
  const lines = read.data?.lines ?? []
  if (lines.length) return <LowBids lines={lines} first="back" name={rows.length === 1 ? `${names}, ${many(lines.length, 'campaign')}` : many(lines.length, 'campaign')} said={since ? `Low since ${whenSaid(since)}, because the money of the month is spent.` : undefined} onChanged={onChanged} onClose={onClose}
    note={rows.some((r) => r.stopped) ? 'The month is at its limit. At the next look, in at most 30 minutes, Nexus puts them low again. Raise the budget of the month first, or switch “Stop at the limit” off.' : undefined} />
  return <Modal open onClose={onClose} size="md" title={`Give all bids back${names ? ` in ${names}` : ''}`} footer={<><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Close</Button></>}>
    {held ? <p>{held}.</p> : !rows.length ? <p>This market is not in the choice above.</p> : read.error ? <NotRead what="The campaigns" onRetry={() => void read.again()}>Their bids are as before.</NotRead> : !read.data ? <ReadingLines rows={3} label="the campaigns" /> : <p>No campaign has very low bids there now.</p>}
  </Modal>
}
