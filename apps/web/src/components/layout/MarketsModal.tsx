'use client'

/** All markets of one channel, opened from the menu. New build of 25 December 2026 with the design system's window: before, it stood white in dark mode and Tab ran out of it. */
import { useMemo, useState } from 'react'
import { EmptyState, Modal } from '@/design-system/components'
import { Button, Input, Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { marketsByRegion } from './marketsModel'
import styles from './marketsModal.module.css'

export default function MarketsModal({ open, onClose, channelLabel, channelPath, markets, countryNames, connectionStatus }: {
  open: boolean
  onClose: () => void
  channelLabel: string
  channelPath: string
  /** Each market of the channel with the number of its listings. */
  markets: Map<string, number>
  countryNames: Record<string, string>
  /** Only for a channel with one sign-in for all markets (eBay). */
  connectionStatus?: 'connected' | 'not-connected'
}) {
  const [search, setSearch] = useState(''), closed = connectionStatus === 'not-connected'
  const groups = useMemo(() => (open ? marketsByRegion(markets, countryNames, search) : []), [open, markets, countryNames, search]), shown = groups.reduce((n, one) => n + one.rows.length, 0)
  const close = () => { setSearch(''); onClose() }
  return (
    <Modal open={open} onClose={close} size="md" title={`All ${channelLabel} markets`} subtitle={search.trim() ? `${shown} of ${markets.size}` : `${markets.size} ${markets.size === 1 ? 'market' : 'markets'}`}
      footer={<>{closed && <><Button variant="link" asChild><Link href="/channels" onClick={close}>Connect {channelLabel}</Link></Button><span className="grow" /></>}<Button onClick={close}>Close</Button></>}>
      <Input type="search" size="sm" aria-label="Search a market" placeholder="Country or code" value={search} onChange={(event) => setSearch(event.target.value)} data-autofocus />
      {groups.length === 0 && <EmptyState title="No market with these words" />}
      {groups.map((region) => (
        <section key={region.name} className={styles.region} aria-label={region.name}>
          <h3>{region.name}</h3>
          <ul>{region.rows.map(([code, listings]) => (
            <li key={code}><Link className={styles.row} href={`${channelPath}/${code.toLowerCase()}`} onClick={close}>
              <span className={styles.code}>{code}</span><span className={styles.name}>{countryNames[code] ?? code}</span>
              {closed ? <Pill size="sm" dot tone="neutral">Not connected</Pill> : <span className={listings ? undefined : styles.none}>{listings ? `${listings.toLocaleString('en-GB')} ${listings === 1 ? 'listing' : 'listings'}` : 'No listing'}</span>}
            </Link></li>
          ))}</ul>
        </section>
      ))}
    </Modal>
  )
}
