'use client'

/**
 * Returns › Why they come back: which size is the problem, what the buyers say, what one return costs, and the button that repairs it.
 * Pieces and percent are those of Insights. Every number leads to its returns.
 */
import { useState, type ReactNode } from 'react'
import { Download, MessageSquare, RotateCw, Ruler, Siren, Truck } from 'lucide-react'
import type { WhyView } from '@nexus/shared/returns'
import { BarList } from '@/design-system/charts/bar-list'
import { Banner, EmptyState, Listbox, SummaryTable, Thumbnail, useNarrow } from '@/design-system/components'
import { LiveNote } from '@/design-system/patterns'
import { Button, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { AreaPage } from '../../_area/AreaShell'
import { useAnswer } from '../../../insights/_lib/useAnswer'
import { saveFile } from '../../../insights/_lib/api'
import { count, pct, shortTitle } from '../../../insights/_lib/words'
import { clock } from '../../../channels/_lib/words'
import { ChannelMark } from '../../../messages/_parts/ChannelMark'
import { useAddress } from '../_lib/address'
import { DESK } from '../_lib/api'
import { returnsHref } from '../_lib/returnsRoutes'
import { useTold } from '../_lib/useTold'
import { dayIn, eur, plural } from '../_lib/words'
import { Box } from '../_parts/Box'
import { useReturns } from '../_shell/ReturnsShell'
import { SizeMap } from './SizeMap'
import s from './why.module.css'

const KEYS = ['days', 'channel', 'type'] as const
const DAYS = [{ value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: '365', label: 'Last 12 months' }]
const CHANNELS = [{ value: 'ALL', label: 'All channels' }, { value: 'AMAZON', label: 'Amazon' }, { value: 'EBAY', label: 'eBay' }, { value: 'SHOPIFY', label: 'Shopify' }, { value: 'ETSY', label: 'Etsy' }]
const typeWords = (type: string) => { const words = type.replace(/_/g, ' ').toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1) }
type Finding = WhyView['findings'][number]
/** Where a repair of a finding is done. */
const doorOf = (finding: Finding, button: Finding['buttons'][number]): string => ({
  size_table: `/products/${encodeURIComponent(button.about ?? finding.productId)}/edit/studio`,
  ask_first: '/messages/automatic',
  delivery: `/fulfillment/stock/lots?product=${encodeURIComponent(button.about ?? finding.productId)}`,
  supplier: button.about ? `/fulfillment/replenishment/suppliers?view=all&id=${encodeURIComponent(button.about)}` : '/fulfillment/replenishment/suppliers?view=all',
})[button.id]
const ICONS = { size_table: Ruler, ask_first: MessageSquare, delivery: Siren, supplier: Truck } as const

export function Why() {
  const { authed, live, tick, refresh, has, now } = useReturns()
  const narrow = useNarrow()
  const router = useRouter()
  const told = useTold()
  const [at, go] = useAddress(KEYS)
  const days = DAYS.some((one) => one.value === at.days) ? at.days : '90'
  const query = new URLSearchParams({ days, ...(at.channel ? { channel: at.channel } : {}), ...(at.type ? { type: at.type } : {}) }).toString()
  const read = useAnswer<WhyView>(authed ? `${DESK}/why?${query}` : null, tick)
  const view = read.data
  const [saving, setSaving] = useState(false)
  const save = async () => { setSaving(true); const wrong = await saveFile(`${DESK}/why/export.csv?${query}`, 'why-they-come-back.csv'); setSaving(false); if (wrong) told.fail(`The file was not made. ${wrong}`); else told.done('The numbers are in the file.') }
  const exportButton = <Button size={narrow ? 'md' : 'sm'} touch={narrow} heldReason={!has('fulfillment.export') ? 'You do not have the right to export. Ask the owner.' : saving ? 'Making the file…' : view ? null : 'The numbers are read…'} onClick={() => void save()}><Download size={13} aria-hidden /> Export</Button>
  const all = (words: Record<string, string | undefined>) => returnsHref('all', { ...(at.channel ? { channel: at.channel } : {}), ...words })
  const width = narrow ? 142 : 150
  const t = view?.totals
  return (
    <AreaPage title="Why they come back" actions={<>{exportButton}<LiveNote updatedAt={read.at} live={live} pollSeconds={60} failed={!!read.error && !!view} reading={read.reading} onRefresh={refresh} /></>}>
      <div className={s.page} data-returns-grow="" data-old={read.old || undefined}>
        <div className={s.top}>
          <Listbox size="sm" width={width} value={days} onChange={(v) => go({ days: v === '90' ? null : String(v) })} options={DAYS} ariaLabel="Period" searchable={false} />
          <Listbox size="sm" width={width} value={at.channel || 'ALL'} onChange={(v) => go({ channel: v === 'ALL' ? null : String(v) })} options={CHANNELS} ariaLabel="Channel" searchable={false} />
          <Listbox size="sm" width={width} value={at.type || 'ALL'} onChange={(v) => go({ type: v === 'ALL' ? null : String(v) })} options={[{ value: 'ALL', label: 'All products' }, ...(view?.types ?? (at.type ? [at.type] : [])).map((type) => ({ value: type, label: typeWords(type) }))]} ariaLabel="Products" searchable={false} />
          {narrow && exportButton}
          {t && <span className={s.sums}><span><b>{count(t.back)}</b> of {plural(t.sold, 'piece')} came back</span>{t.percent !== null && <span><b>{pct(t.percent)}</b> of what we sold</span>}{t.costEur !== undefined && <><span><b>{eur(t.costEur)}</b> cost</span><span><b>{eur(t.eachEur)}</b> for one return</span></>}{view!.daysToMoney !== null && <span><b>{plural(view!.daysToMoney, 'day')}</b> to the money</span>}</span>}
        </div>
        {read.error && view && <Banner tone="warning" title={`Could not refresh. Last read ${read.at ? clock(new Date(read.at)) : 'at the start'}`} action={<Button size="sm" onClick={read.again}>Try again</Button>}>{read.error}</Banner>}
        {!view ? read.error ? <EmptyState title={read.noRight ? 'You cannot see returns' : 'The numbers could not be read'} description={read.noRight ? 'Ask an owner for the right to see returns.' : read.error} action={read.noRight ? undefined : <Button variant="primary" onClick={read.again}><RotateCw size={14} aria-hidden />Try again</Button>} />
          : <><div className={s.finds} aria-busy="true">{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={210} radius={14} />)}</div><div className={s.two}><Skeleton height={560} radius={14} /><Skeleton height={560} radius={14} /></div></>
          : t!.back === 0 ? <EmptyState title="Nothing came back" description={`No piece in ${DAYS.find((one) => one.value === days)!.label.toLowerCase()}${at.channel || at.type ? ' with this choice' : ''}.`} action={at.channel || at.type ? <Button onClick={() => go({ channel: null, type: null })}>Show all</Button> : undefined} /> : (
            <>
              {view.findings.length > 0 && <div className={s.finds}>{view.findings.map((one) => <Find key={one.id} one={one} touch={narrow} />)}</div>}
              <div className={s.two}>
                <Box title="Which size" sub={`share of the sold pieces that came back${view.hidden ? ` · ${plural(view.hidden, 'product')} with 1 or 2 returns ${view.hidden === 1 ? 'is' : 'are'} hidden` : ''}`} flush>
                  {view.scales.length ? <SizeMap scales={view.scales} touch={narrow} onList={(cell) => router.push(all({ product: cell.productId }))} /> : <EmptyState title="No size stands out" description="No product came back three times or more in this time." />}
                </Box>
                <div className={s.stack}>
                  <Box title="What the buyers say" sub={`${plural(view.reasons.reduce((n, r) => n + r.pieces, 0), 'piece')}, the words of all channels in one list`}>
                    <BarList label="Reasons" format={(n) => String(n)} onPick={(id) => router.push(all({ reason: id }))} items={view.reasons.map((r) => ({ id: r.id, label: r.label, value: r.pieces, valueText: `${r.pieces} · ${r.percent} %`, tone: r.id === 'small' || r.id === 'large' || r.id === 'fit' ? 'warning' as const : undefined }))} />
                    {view.mix.length > 0 && <p className={s.mix}>{view.mix.map((one) => `${one.name}: ${one.returns}`).join(' · ')}</p>}
                  </Box>
                  {view.costs ? (
                    <Box title="What one return costs us" sub={t!.costKnown ? `average of ${plural(t!.costKnown, 'return')}${t!.costNotKnown ? `; ${t!.costNotKnown} are not known yet` : ''}` : 'not known yet'}>
                      {view.costs.length ? <BarList
                        label="Cost of one return" format={(n) => eur(n)} keys={[{ id: 'there', label: 'way there', tone: 'cat-1' }, { id: 'back', label: 'way back', tone: 'cat-1' }, { id: 'fees', label: 'fees that stay', tone: 'neutral' }, { id: 'lost', label: 'lost value', tone: 'danger' }]}
                        items={view.costs.map((c) => ({ id: c.id, label: c.name, sub: `${plural(c.returns, 'return')}${c.feesNotKnown ? `, fees of ${c.feesNotKnown} not known` : ''}`, value: c.each, parts: { there: c.there, back: c.back, fees: c.fees, lost: c.lost } }))}
                      /> : <p className={s.sub}>The cost of the label and of the product is missing for these returns.</p>}
                    </Box>
                  ) : <Box title="What one return costs us"><p className={s.sub}>Hidden for you. Ask an owner for the right to see money.</p></Box>}
                </div>
              </div>
              <div className={s.three}>
                <Box title="Did it help?" sub="returns before and after a change" flush>
                  {view.helped.length ? view.helped.map((one) => <div className={`${s.line} ${s.change}`} key={one.id}><Thumbnail src={one.image} alt="" /><span className={s.grow}><span className={s.nm}>{one.words}</span><span className={s.sub}>{shortTitle(one.name)} · {dayIn(one.at, now)}</span></span><span className={s.num}>{one.before === null ? 'Not known' : `${one.before} %`} → <span className={one.after !== null && one.before !== null && one.after < one.before ? s.good : s.sub}>{one.after === null ? 'too early' : `${one.after} %`}</span></span></div>) : <p className={s.note}>No size table and no question before we ship was changed in this time.</p>}
                </Box>
                <Box title="Countries" flush>
                  <SummaryTable label="Countries" align={['left', 'right', 'right']} columns={['Country', 'Returns', ...(view.costs ? ['One costs'] : [])]} rows={view.countries.map((c) => ({ id: c.id, cells: [<Link key="l" href={all({ country: c.id })}>{c.name}</Link>, String(c.returns), ...(view.costs ? [eur(c.eachEur ?? null)] : [])] }))} />
                </Box>
                <Box title="Buyers who return a lot" sub="eBay and our shop, only to know" flush>
                  {view.buyersHeld ? <p className={s.note}>{view.buyersHeld}</p> : <>
                    {view.buyers.length === 0 && <p className={s.note}>Nobody sent back three times or more.</p>}
                    {view.buyers.map((one) => <div className={`${s.line} ${s.buyer}`} key={one.id}><span className={s.grow}><Link className={s.nm} href={`/orders/buyers?buyer=${encodeURIComponent(one.id)}`}>{one.name}</Link><span className={s.sub}>{one.words}</span></span><ChannelMark channel={one.channel} /><span className={s.num}><b>{one.back} of {one.of}</b>{one.boughtEur !== undefined && <span className={s.sub}>{eur(one.boughtEur)} bought</span>}</span></div>)}
                    <p className={s.note}>The 14 days are a right. Amazon allows no such list.</p>
                  </>}
                </Box>
              </div>
            </>
          )}
      </div>
    </AreaPage>
  )
}

function Find({ one, touch }: { one: Finding; touch: boolean }) {
  const most = Math.max(...one.bars.map((bar) => bar.percent), 1)
  const [first, ...rest] = one.words.split(/(?<=\d+ of \d+)(?!\d)/)
  return (
    <article className={s.find}>
      <div className={s.findTop}><Thumbnail src={one.image} alt="" size="lg" /><div className={s.grow}><h3>{one.title}</h3><span className={s.sub} title={one.name}>{[shortTitle(one.name), one.colour?.toLowerCase()].filter(Boolean).join(', ')}</span></div></div>
      <div className={s.cmp}>{one.bars.map((bar, i): ReactNode => [<span key={bar.label}>{bar.label}</span>, <span key={`${bar.label}b`} className={s.bar} data-tone={i === 0 ? 'bad' : undefined}><i style={{ inlineSize: `${Math.max(4, (bar.percent / most) * 78)}%` }} /><b>{bar.percent} %</b></span>])}</div>
      <span className={s.sub}>{rest.length ? <><b>{first}</b>{rest.join('')}</> : one.words}</span>
      <div className={s.btns}>{one.buttons.map((button, i) => { const Icon = ICONS[button.id]; return button.held ? <Button key={button.id} size={touch ? 'md' : 'sm'} touch={touch} heldReason={button.held}><Icon size={13} aria-hidden /> {button.label}</Button> : <Button key={button.id} size={touch ? 'md' : 'sm'} touch={touch} variant={i === 0 ? 'primary' : 'secondary'} asChild><Link href={doorOf(one, button)}><Icon size={13} aria-hidden /> {button.label}</Link></Button> })}</div>
    </article>
  )
}
