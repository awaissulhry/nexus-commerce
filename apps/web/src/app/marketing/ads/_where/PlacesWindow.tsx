'use client'

/**
 * "Pick single places": markets under each other, channels side by side, one tick for each place with ads. The first row
 * takes a whole channel, the first column a whole market. A long list has a search. On a phone every market is a line of ticks.
 */
import { useState, type ReactNode } from 'react'
import { Modal } from '@/design-system/components/Modal'
import { SummaryTable } from '@/design-system/components/SummaryTable'
import { useNarrow } from '@/design-system/components/useNarrow'
import { searchOptions } from '@/design-system/lib/option-search'
import { Button, Checkbox, FilterChip, Input } from '@/design-system/primitives'
import { ChannelMark } from './ChannelMark'
import type { AdsChannel, AdsPlace } from './places'
import { channelName, channelsIn, costNote, costOf, costWords, marketName, marketsIn } from './whereModel'
import styles from './where.module.css'

/** The row of the channels whose numbers do not say a market (one account for all of them: Google, Meta). */
const NO_MARKET = '-'
/** Room for a channel's name and its amount; more channels than fit make the table slide, never touch each other. */
const CHANNEL_PX = 105, MARKET_PX = 140

export function PlacesWindow({ places, cards, days, value, onPick, onClose }: {
  /** The places with ads. */
  places: readonly AdsPlace[]; cards: readonly AdsChannel[]; days: number; value: readonly string[]
  onPick: (places: string[]) => void; onClose: () => void
}) {
  const [ticked, setTicked] = useState<readonly string[]>(value)
  const [q, setQ] = useState('')
  const phone = useNarrow()
  const channels = channelsIn(places)
  const markets = [...marketsIn(places), ...(places.some((p) => p.market === null) ? [NO_MARKET] : [])]
  const nameOf = (m: string) => (m === NO_MARKET ? 'Without a market' : marketName(m))
  const seen = searchOptions(q, markets, nameOf)
  const inRow = (m: string) => places.filter((p) => (p.market ?? NO_MARKET) === m)
  const inColumn = (c: string) => places.filter((p) => p.channel.toLowerCase() === c)

  const flip = (group: readonly AdsPlace[]) => {
    const ids = group.map((p) => p.id)
    setTicked(ids.every((id) => ticked.includes(id)) ? ticked.filter((id) => !ids.includes(id)) : [...new Set([...ticked, ...ids])])
  }
  const tick = (group: readonly AdsPlace[], name: string, label: ReactNode) => {
    const on = group.filter((p) => ticked.includes(p.id)).length
    return (
      <Checkbox label={label} aria-label={name} checked={on > 0 && on === group.length}
        ref={(el) => { if (el) el.indeterminate = on > 0 && on < group.length }} onChange={() => flip(group)} />
    )
  }
  const chosen = places.filter((p) => ticked.includes(p.id))
  const sum = costWords(costOf(chosen))
  const first = channels.length > 5 ? 14.5 : 22
  const rows = [
    ...(q.trim() ? [] : [{ id: 'all', cells: [tick(places, 'Every place', <b>All markets</b>), ...channels.map((c) => (
      <span key={c} className={styles.mark}>{tick(inColumn(c), `All of ${channelName(c, cards)}`, <span className={styles.mark}><ChannelMark channel={c} />All</span>)}</span>
    ))] }]),
    ...seen.map((m) => ({
      id: m,
      cells: [tick(inRow(m), `All of ${nameOf(m)}`, nameOf(m)), ...channels.map((c) => {
        const p = inRow(m).find((x) => x.channel.toLowerCase() === c)
        return p ? tick([p], p.name, costNote([p])) : <span className={styles.quiet} aria-label="No ads">–</span>
      })],
    })),
  ]

  return (
    <Modal open sheet onClose={onClose} size={channels.length > 5 ? 'xxl' : 'lg'} title="Pick single places"
      subtitle={`Mix as you like, for example Amazon Italy with eBay Germany. The number is what the ads cost in ${days} days.`}
      footer={(
        <>
          <span className={styles.foot} role="status"><b>{chosen.length} {chosen.length === 1 ? 'place' : 'places'}</b>{sum && `, ${sum} in ${days} days`}</span>
          <span className="grow" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" heldReason={chosen.length ? null : 'Pick one place first'} onClick={() => onPick(chosen.map((p) => p.id))}>Show these</Button>
        </>
      )}>
      <div className={styles.window}>
        {markets.length > 8 && <Input size="sm" type="search" placeholder="Search a market" aria-label="Search a market" value={q} onChange={(e) => setQ(e.target.value)} />}
        {seen.length === 0 ? <p className={styles.quiet}>No market with this name.</p> : phone ? seen.map((m) => (
          <div key={m} role="group" aria-label={nameOf(m)} className={styles.market}>
            <b>{nameOf(m)}</b>
            <div className={styles.ticks}>
              {inRow(m).map((p) => (
                <FilterChip key={p.id} size="md" checked={ticked.includes(p.id)} onClick={() => flip([p])}>
                  <span className={styles.mark}><ChannelMark channel={p.channel} size={14} />{channelName(p.channel, cards)} {costNote([p])}</span>
                </FilterChip>
              ))}
            </div>
          </div>
        )) : (
          <div className={styles.slide}>
            <div style={{ minWidth: MARKET_PX + channels.length * CHANNEL_PX }}>
              <SummaryTable label="Markets and channels" density={markets.length > 8 ? undefined : 'roomy'} columns={['Market', ...channels.map((c) => channelName(c, cards))]}
                widths={[`${first}%`, ...channels.map(() => `${(100 - first) / channels.length}%`)]} align={[undefined, ...channels.map(() => 'left' as const)]} rows={rows} />
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
