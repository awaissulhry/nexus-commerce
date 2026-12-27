'use client'

/** "Buy Box by market": how often we won it in each market in 7, 14 or 30 days, and who won it when we did not. */
import { useState } from 'react'
import { Banner, EmptyState, Modal, SummaryTable } from '@/design-system/components'
import { Button, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { useAnswer } from '../../insights/_lib/useAnswer'
import { at } from '../_lib/api'
import { pct } from '../_lib/words'
import s from './auto.module.css'

interface Boxes {
  observations: number
  byMarketplace: Array<{ channel: string; marketplace: string; observations: number; ourWins: number; winRatePct: number | null }>
  topCompetitors: Array<{ winnerSellerId: string | null; fulfillmentMethod: string | null; timesWon: number }>
}
const DAYS = ['7', '14', '30'] as const
const count = (n: number) => n.toLocaleString('en-GB')
const ships = (method: string | null) => (method === 'FBA' ? 'Amazon ships' : method === 'FBM' || method === 'MFN' ? 'ships itself' : 'not known')

export function BuyBoxWindow({ touch, onClose }: { touch: boolean; onClose: () => void }) {
  const [days, setDays] = useState<(typeof DAYS)[number]>('7')
  const read = useAnswer<Boxes>(at('/buybox-stats', { days }), 0)
  const { data } = read
  return (
    <Modal open onClose={onClose} size="md" sheet title="Buy Box by market" subtitle="Nexus asks Amazon again and again who has the Buy Box of your sizes. This is how often it was you."
      footer={<Button touch={touch} onClick={onClose}>Close</Button>}>
      <div className={s.boxes}>
        <SegmentedControl size="sm" touch={touch} ariaLabel="Days" value={days} onChange={(v) => setDays(v as (typeof DAYS)[number])} options={DAYS.map((d) => ({ value: d, label: `${d} days` }))} />
        {!data ? (read.error ? <Banner tone="danger" title="The numbers could not be read" action={<Button size="sm" onClick={read.again}>Try again</Button>}>{read.error}</Banner> : <Skeleton height={180} />)
          : data.observations === 0 ? <EmptyState title="Nothing seen yet" description={`Amazon gave no Buy Box in the last ${days} days.`} />
            : (
              <>
                <SummaryTable label="By market" density="compact" columns={['Market', 'You had it', 'Seen']} rows={data.byMarketplace.map((m) => ({ id: `${m.channel}:${m.marketplace}`, cells: [`${m.channel === 'AMAZON' ? 'Amazon' : m.channel} ${m.marketplace}`, m.winRatePct === null ? 'Not known' : `${pct(m.winRatePct)} · ${count(m.ourWins)} times`, count(m.observations)] }))} />
                {data.topCompetitors.length > 0 && <SummaryTable label="Who had it when you did not" density="compact" columns={['Seller at Amazon', 'Sends', 'Had it']} rows={data.topCompetitors.map((c, i) => ({ id: `${c.winnerSellerId}:${c.fulfillmentMethod}:${i}`, cells: [c.winnerSellerId ?? 'Not known', ships(c.fulfillmentMethod), `${count(c.timesWon)} times`] }))} />}
              </>
            )}
      </div>
    </Modal>
  )
}
