'use client'

/**
 * Insights › Health of the products: texts and photos, sales and stock in one number from 0 to 100, the worst on top; and what ads leave
 * of the sales. New build of 25 December 2026 in the low band; every number, filter and column of the page before is here. A failed read is told.
 */
import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, MetricStrip, ProgressBar, Tabs, type TabLinkComponent } from '@/design-system/components'
import { Button, Pill, SegmentedControl, Skeleton, Tag } from '@/design-system/primitives'
import { fileUrl } from '@/lib/file-url'
import Link from '@/lib/workspaces/Link'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { productStudioPath } from '@/lib/products/studio-path'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { useRead } from '../../channels/_lib/api'
import { count, momentWords } from '../../channels/_lib/words'
import { adsShown, GOOD, healthShown, riskOf, scoreTone, todoWords, type Health, type HealthRow, type Need } from '../../insights/_lib/health'
import { Box } from '../../insights/_parts/parts'
import { TabsBand } from '../../products/_tabs/TabsBand'
import { TabsPage, WithToasts } from '../../products/_tabs/TabsPage'
import f from '../../insights/_parts/insights.module.css'
import c from '../../insights/_parts/reports.module.css'

const LIMIT = 200, euros = (n: number, digits = 0) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n), none = <span className={f.quiet}>—</span>
const COLUMNS: PlainColumn<HealthRow>[] = [
  { id: 'score', head: 'Health', width: 116, first: 'asc', help: 'Texts and photos, sales and stock together, from 0 to 100', by: (r) => r.healthScore, phone: 'aside', draw: (r) => <span className={c.score}><ProgressBar ariaLabel={`Health of ${r.name}`} value={r.healthScore} tone={scoreTone(r.healthScore)} /><b>{r.healthScore}</b></span> },
  { id: 'product', head: 'Product', grow: 2.2, min: 236, phone: 'title', by: (r) => r.name, draw: (r) => <span className={c.two}><Link className={c.link} href={productStudioPath(r.id)} title={r.name}>{r.name}</Link><small className={c.mono}>{r.sku}</small></span> },
  { id: 'quality', head: 'Texts and photos', width: 124, number: true, by: (r) => r.qualityScore, draw: (r) => (r.qualityScore === null ? none : <span className={r.qualityScore < GOOD ? c.bad : undefined}>{r.qualityScore} of 100</span>) },
  { id: 'pieces', head: 'Pieces sold', width: 96, number: true, help: 'Last 30 days', by: (r) => r.totalUnits30d, draw: (r) => count(r.totalUnits30d) },
  { id: 'sales', head: 'Sales', width: 90, number: true, help: 'Last 30 days', by: (r) => r.totalRevenue30d, draw: (r) => euros(r.totalRevenue30d) },
  { id: 'stock', head: 'Available', width: 86, number: true, by: (r) => r.totalAvailable, draw: (r) => count(r.totalAvailable) },
  { id: 'days', head: 'Lasts', width: 80, number: true, help: 'As long as it sells like in the last 30 days', by: (r) => r.daysOfInventory, draw: (r) => (r.daysOfInventory === null ? none : `${count(r.daysOfInventory)} days`) },
  { id: 'risk', head: 'Can run out', width: 112, by: (r) => ['HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'].indexOf(r.stockoutRisk), draw: (r) => <Pill size="sm" dot tone={riskOf(r).tone}>{riskOf(r).label}</Pill> },
  { id: 'todo', head: 'To do', grow: 1, min: 156, draw: (r) => (r.actionTags.length ? <span className={c.tags}>{r.actionTags.map((tag) => <Tag key={tag}>{todoWords(tag)}</Tag>)}</span> : none) },
]
type Ads = ReturnType<typeof adsShown>[number]
const ADS: PlainColumn<Ads>[] = [
  { id: 'sku', head: 'SKU', grow: 1, min: 180, phone: 'title', by: (r) => r.sku, draw: (r) => <span className={c.mono}>{r.sku}</span> },
  { id: 'sales', head: 'Sales', width: 130, number: true, by: (r) => r.revenue30d, draw: (r) => euros(r.revenue30d, 2) },
  { id: 'ads', head: 'Ads', width: 130, number: true, by: (r) => r.adSpend30d, draw: (r) => euros(r.adSpend30d, 2) },
  { id: 'roas', head: 'Sales for €1 of ads', width: 160, number: true, first: 'asc', by: (r) => r.roas, draw: (r) => (r.roas === null ? none : <span className={r.roas < 2 ? c.bad : undefined}>€{r.roas.toFixed(2)}</span>) },
  { id: 'left', head: 'Sales less ads', width: 130, number: true, by: (r) => r.left, draw: (r) => <span className={r.left < 0 ? c.bad : undefined}>{euros(r.left, 2)}</span> },
]
const NEEDS: ReadonlyArray<{ id: Need; label: string }> = [{ id: 'needs', label: 'Need you' }, { id: 'stock', label: 'Can run out' }, { id: 'quality', label: 'Weak texts and photos' }, { id: 'all', label: 'Products' }]
const FROM = [{ value: 'auto', label: 'The best there is' }, { value: 'official', label: 'Amazon’s report' }, { value: 'live', label: 'Our orders' }]

export function HealthPage() { return <WithToasts><Inside /></WithToasts> }
function Inside() {
  const params = useSearchParams(), router = useRouter(), path = usePathname(), asked = params?.get('source'), source = asked === 'live' || asked === 'official' ? asked : 'auto'
  const read = useRead<Health>(`/analytics/portfolio?limit=${LIMIT}&source=${source}`, 120_000), data = read.data, [need, setNeed] = useState<Need>('needs')
  const rows = useMemo(() => data && healthShown(data.products, need), [data, need]), ads = useMemo(() => data && adsShown(data.roasTable), [data]), fresh = data?.dataFreshness
  const file = <Button size="sm" asChild><a href={fileUrl('/api/analytics/portfolio?format=csv&limit=500')} download="health-of-products.csv"><Download size={13} aria-hidden /> Export</a></Button>
  const tabs = <Tabs ariaLabel="Insights" linkAs={Link as unknown as TabLinkComponent} active="health" tabs={[{ id: 'insights', label: 'Insights', href: '/insights' }, { id: 'health', label: 'Health of the products', href: '/analytics/products' }]} />
  return (
    <TabsPage band={<TabsBand title="Health" tabs={tabs} actions={file} phoneActions={file} />}>
      <div className={f.page}>
        <div className={c.head}><p>Texts and photos, sales and stock in one number from 0 to 100. Below {GOOD} a product needs you.</p>
          <SegmentedControl size="sm" ariaLabel="Where the sales come from" options={FROM} value={source} onChange={(next) => router.replace(next === 'auto' ? path : `${path}?source=${next}`, { scroll: false })} /></div>
        {read.error && data && <Banner tone="warning" title="Could not read again" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error} You see what was read before.</Banner>}
        {!data && (read.error ? <EmptyState title="The health of the products could not be read" description={read.error} action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>} /> : <><Skeleton height={76} /><Skeleton height={360} /></>)}
        {data && <>
          <MetricStrip size="sm" metrics={NEEDS.map((one) => ({ label: one.label, value: count(one.id === 'all' ? data.total : healthShown(data.products, one.id).length), hint: one.id === 'needs' ? `below ${GOOD}` : one.id === 'stock' ? 'the risk is high' : one.id === 'quality' ? `below ${GOOD} of 100` : 'on sale', active: need === one.id, onClick: () => setNeed(one.id) }))} />
          <PlainList label="Health of the products" noun={['product', 'products']} tools={<span className={f.small}>{fresh && <>{fresh.source === 'live' ? 'Sales from our orders' : 'Sales from Amazon’s report'}{fresh.lastDataAt && `, up to ${momentWords(new Date(fresh.lastDataAt), new Date())}`}. </>}{data.total > data.products.length && `Only the ${count(data.products.length)} worst of ${count(data.total)} products stand here; the file holds 500.`}</span>} rows={rows} rowId={(r) => r.id} columns={COLUMNS} empty={<EmptyState title={need === 'needs' ? 'No product needs you' : 'No product here'} action={need === 'all' ? undefined : <Button size="sm" onClick={() => setNeed('all')}>Show all products</Button>} />} />
          {!!ads?.length && <Box title="Sales and ads" sub="Last 30 days" pad={false}><PlainList inCard label="Sales and ads" noun={['SKU', 'SKUs']} rows={ads} rowId={(r) => r.sku} columns={ADS} oneLine size={25} empty={null} /></Box>}
        </>}
      </div>
    </TabsPage>
  )
}
