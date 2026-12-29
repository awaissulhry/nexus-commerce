'use client'

/**
 * "4 live · 1 missing", and on hover or Enter the places behind it: every channel and market, how the product stands there,
 * why, and the way to that place in the product studio. The words stay a count (they never grow with the number of
 * channels); the card is read only when somebody asks, from the Listings page's own answer.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import NextLink from 'next/link'
import { AlertTriangle, ArrowRight } from 'lucide-react'
import type { ReadinessFamiliesPage, ReadinessMembersPage } from '@nexus/shared/listing-readiness'
import type { ProductRow } from '../../_types'
import { DetailPopover, type CoverageChannel } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { channelPlaces, type ChannelPlace } from '../channelPlaces'
import styles from './cells.module.css'

const count = (channels: readonly CoverageChannel[], state: CoverageChannel['state']) => channels.filter((c) => c.state === state).length

export function ChannelsCell({ row, channels }: { row: ProductRow; channels: readonly CoverageChannel[] }) {
  if (channels.length === 0) return <span className={styles.muted}>No channels</span>
  const live = count(channels, 'live'), issues = count(channels, 'issues'), draft = count(channels, 'draft'), missing = count(channels, 'missing')
  const words = [live && `${live} live`, issues && `${issues} with errors`, draft && `${draft} draft`, missing && `${missing} missing`].filter(Boolean).join(', ')
  return (
    <DetailPopover
      triggerClassName={styles.channels}
      triggerLabel={`${row.sku} on the channels: ${words}. Open the places`}
      label={`Where ${row.sku} sells`}
      hoverDelay={250}
      panelClassName="nds-detailpop-scroll"
      trigger={<>
        {live > 0 && <span className={styles.live}><i aria-hidden />{live} live</span>}
        {issues > 0 && <span className={styles.issue}><AlertTriangle size={12} aria-hidden />{issues} {issues === 1 ? 'error' : 'errors'}</span>}
        {draft > 0 && <span className={styles.muted}>{draft} draft</span>}
        {missing > 0 && <span className={styles.muted}>{live + issues + draft > 0 ? `${missing} missing` : 'Not listed'}</span>}
      </>}
    >
      {() => <ChannelPlacesCard row={row} />}
    </DetailPopover>
  )
}

/** The answers of this visit: the same product opened again shows its places at once and reads them again behind. */
const known = new Map<string, ChannelPlace[]>()

function ChannelPlacesCard({ row }: { row: ProductRow }) {
  const [places, setPlaces] = useState<ChannelPlace[] | null>(() => known.get(row.id) ?? null)
  const [failed, setFailed] = useState<string | null>(null)
  const read = useCallback(async (signal?: AbortSignal) => {
    setFailed(null)
    try {
      const ask = async <T,>(path: string): Promise<T> => {
        const res = await fetch(`${getBackendUrl()}/api/catalog-transfer/readiness/families${path}`, { cache: 'no-store', signal })
        if (!res.ok) throw new Error(res.status === 403 ? 'you may not see the listings.' : `HTTP ${res.status}`)
        return (await res.json()) as T
      }
      const family = row.parentId === null && (row.childCount ?? 0) > 0
      const [page, members] = await Promise.all([
        ask<ReadinessFamiliesPage>(`?${new URLSearchParams({ productIds: row.id, pageSize: '50' })}`),
        // Most channels hang a listing on each variation: without them a main product would look unlisted.
        family ? ask<ReadinessMembersPage>(`/${encodeURIComponent(row.id)}/members?pageSize=200`) : null,
      ])
      const next = channelPlaces(page, row.id, members)
      known.set(row.id, next)
      setPlaces(next)
    } catch (error) {
      if (!signal?.aborted) setFailed(error instanceof Error ? error.message : String(error))
    }
  }, [row.id, row.parentId, row.childCount])
  useEffect(() => { const c = new AbortController(); void read(c.signal); return () => c.abort() }, [read])

  // The card grew with its places: the DS popover finds its place again on a scroll, so the whole list has room.
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => { if (places) card.current?.dispatchEvent(new Event('scroll')) }, [places])
  const inBusiness = (href: string) => workspaceHref(browserWorkspaceId(), href)
  return (
    <div ref={card} className={styles.places}>
      <div className="nds-detailpop-h">Where {row.sku} sells</div>
      {places === null && !failed && <div className={styles.placeList} role="status" aria-label="Reading the places">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} height={18} />)}</div>}
      {failed && (
        <p className={styles.placeFail} role="alert">Could not read the places: {failed} <Button size="xs" onClick={() => void read()}>Try again</Button></p>
      )}
      {places?.length === 0 && <p className={styles.placeNone}>No channel is connected for this product yet.</p>}
      {!!places?.length && (
        <ul className={styles.placeList}>
          {places.map((place) => (
            <li key={place.key}>
              <NextLink href={inBusiness(place.href)} className={styles.place} data-tone={place.tone}>
                <i aria-hidden />
                <span className={styles.placeWhat}><b>{place.label}</b>{place.why && <span>{place.why}</span>}</span>
                <span className={styles.placeState}>{place.state}</span>
                <ArrowRight size={13} aria-hidden />
              </NextLink>
            </li>
          ))}
        </ul>
      )}
      <NextLink className={styles.placeFoot} href={inBusiness(`/listings?${new URLSearchParams({ productIds: row.id })}`)}>See it on the Listings page</NextLink>
    </div>
  )
}
