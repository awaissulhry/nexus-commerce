'use client'

/** Performance of one channel, market and account: what the orders, the stock and the listings say, for a family with its
 * variants (`workspace-observations.ts`). The sentence under Sales is the server's: it knows what an order can tell. */
import { useCallback, useEffect, useMemo, useState } from 'react'

import { Card, MetricStrip } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { MAIN_LISTING_LABEL } from '@/app/products/_publication/dialog/model'

import { useStudioProduct, useStudioScope } from '../contracts'
import { useListingChoices } from '../useListingChoices'
import { aliasMarkText } from '../listingScope'
import { MASTER_SCOPE } from '../types'
import { useWorkspaceRead } from '../useWorkspaceRead'
import { moneyText, priceRangeText, readAvailable, stockSplit } from './analytics/readAnalytics'
import type { VariantFigures } from './analytics/types'
import { PerformancePage, PerformanceSkeleton, ReadFailed, VariantsCard, WITH_VAT } from './performanceParts'
import styles from './analytics.module.css'

interface Performance {
  days: number
  variantCount: number
  inventoryAvailable: number | null
  amazonAvailable: number | null
  sales: { currency: string | null; units: number; revenue: number; orders: number }[] | null
  prices: { id: string; aliasKey: string; price: number | null; priceTo?: number; currency: string }[]
  variants: VariantFigures[]
  salesNote: string
  observationNote: string
}

export function ScopedPerformance() {
  const [days, setDays] = useState('30')
  const [nonce, setNonce] = useState(0)
  const retry = useCallback(() => setNonce((n) => n + 1), [])
  const { listingId, setListing, scope, market, accountId, locale } = useStudioScope()
  const product = useStudioProduct()
  const read = useWorkspaceRead<Performance>('performance', `days=${days}`, nonce)
  /* The numbers on screen stay until the next ones are here: a change of days never empties the page. */
  const [shown, setShown] = useState<Performance | null>(null)
  useEffect(() => { if (read.data) setShown(read.data) }, [read.data])
  const data = read.data ?? shown

  // Aliases in the sheet (Owner 2026-10-05): a listing price is named as the sheet band names its listing (★ / ① label).
  const choices = useListingChoices(product.id, product.parentId ?? product.id, { channel: scope === MASTER_SCOPE ? null : scope, marketplace: market, accountId }).choices
  const priceLabel = (aliasKey: string) => {
    if (!aliasKey) return MAIN_LISTING_LABEL
    const alias = choices?.aliases.find(a => a.id === aliasKey)
    return alias ? aliasMarkText(alias.position, alias.label) : 'Another listing'
  }
  const variantHref = useCallback((id: string) => {
    const query = new URLSearchParams({ scope, tab: 'analytics' })
    if (market) query.set('market', market)
    if (accountId) query.set('account', accountId)
    if (locale) query.set('locale', locale)
    return `/products/${encodeURIComponent(id)}/edit/studio?${query}`
  }, [scope, market, accountId, locale])

  const available = readAvailable(data?.inventoryAvailable)
  const split = data ? stockSplit(data.inventoryAvailable === null || data.amazonAvailable === null ? null : data.inventoryAvailable - data.amazonAvailable, data.amazonAvailable) : null
  const variants = useMemo(() => data?.variants ?? [], [data])

  return (
    <PerformancePage title="Performance" days={days} onDays={setDays} reading={read.loading && data !== null}>
      {!data && read.loading && <PerformanceSkeleton />}
      {read.error && <ReadFailed what="The performance could not be read" reason={read.error} onRetry={retry} />}
      {data && !read.error && <>
        <Card header="Sales" headingLevel={3} description={data.salesNote}
          headerAction={listingId ? <Button size="sm" onClick={() => setListing()}>Show all listings</Button> : undefined}>
          {data.sales === null
            ? <p className={styles.text}>The sales of one listing alone are not known.</p>
            : data.sales.length === 0
              ? <p className={styles.text}>No order in the last {data.days} days.</p>
              : <div className={styles.stack}>{data.sales.map(row => <MetricStrip key={row.currency ?? 'unknown'} metrics={[
                { label: 'Units sold', value: row.units.toLocaleString('en-GB'), hint: `${(row.units / data.days).toFixed(1)} a day` },
                { label: 'Revenue', value: moneyText(row.revenue, row.currency), hint: WITH_VAT },
                { label: 'Orders', value: row.orders.toLocaleString('en-GB') },
              ]} />)}</div>}
        </Card>
        <div className={styles.row}>
          <Card header="Stock" headingLevel={3} description="The same stock is offered on every channel.">
            <MetricStrip size="sm" metrics={[{ label: 'Available', value: available.text, hint: available.known ? split ?? undefined : 'Nexus has no stock count for it' }]} />
          </Card>
          <Card header="Prices here" headingLevel={3} description={data.variantCount > 0 ? 'From the lowest to the highest variant.' : undefined}>
            {data.prices.length === 0
              ? <p className={styles.text}>It is not listed here yet, so there is no price.</p>
              : <MetricStrip size="sm" minTileWidth={180} metrics={data.prices.map(price => ({ label: priceLabel(price.aliasKey), value: priceRangeText(price.price, price.priceTo, price.currency) }))} />}
          </Card>
        </div>
        {data.sales !== null && data.sales.length > 0 && <VariantsCard rows={variants} hrefOf={variantHref} days={String(data.days)} showStock={false} />}
        <p className={styles.note}>{data.observationNote}</p>
      </>}
    </PerformancePage>
  )
}
