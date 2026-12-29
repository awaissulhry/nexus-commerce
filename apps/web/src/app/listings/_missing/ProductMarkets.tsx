'use client'

/**
 * One product in ALL its markets (it took the place of the old datasheet): "Ready per market", one row for each place, one column
 * for each thing a channel asks. Only what needs a person has a colour, and the row has its button.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, Download, ExternalLink, Printer } from 'lucide-react'
import { EmptyState, useNarrow } from '@/design-system/components'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { DetailModal } from '@/design-system/patterns'
import { Button, Pill, Skeleton, Tag } from '@/design-system/primitives'
import { ProductsPublishDialog } from '@/app/products/_publication/dialog/ProductsPublishDialog'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { saveFile } from '../../insights/_lib/api'
import { openPrintSheets } from '../../products/_print/printSheets'
import { read, send } from '../../products/_tabs/api'
import { ChannelMark } from '../../products/_tabs/ChannelMark'
import { placeWord, plural, studio } from '../../products/_tabs/places'
import { useSay } from '../../products/_tabs/useUndoBar'
import { publishStartKey } from '../_readiness/listingDialogModel'
import { MakeReady } from './MakeReady'
import { Papers } from './Papers'
import { CELLS, studioAt, type Cell, type MarketRow, type MarketsView } from './model'
import s from './listings.module.css'

/** The key of a place in the publish window. */
export const startKeys = (spots: ReadonlyArray<{ spot: string; accountId: string }>) => spots.map((x) => publishStartKey({ channel: x.spot.split(':')[0], marketplace: x.spot.split(':')[1], accountId: x.accountId, aliasKey: '' })).filter((k): k is string => !!k)

const Fact = ({ f }: { f: Cell }) => <span role="cell" data-tone={f.tone}>{f.tone === 'ok' ? <span className={s.tick}><Check size={13} aria-hidden /> {f.t}</span> : f.t}{f.sub && <small className={f.tone === 'ok' ? s.under : undefined} title={f.sub}>{f.sub}</small>}</span>

export function ProductMarkets({ id, ids, from, startTab = 'markets', onGo, onClose }: { id: string; ids: readonly string[]; from: string; startTab?: 'markets' | 'papers'; onGo: (id: string) => void; onClose: () => void }) {
  const narrow = useNarrow(), router = useRouter(), say = useSay(), { status, has } = useAuth(), held = status === 'authed' && !has('products.edit') ? 'You do not have the right to change products. Ask an owner.' : null
  const [view, setView] = useState<MarketsView | null>(null), [problem, setProblem] = useState<string | null>(null), [tab, setTab] = useState<string>(startTab), [ready, setReady] = useState<MarketRow | null>(null), [publishing, setPublishing] = useState<{ ids: string[]; keys: string[] } | null>(null)
  const load = useCallback(async () => { const a = await read<MarketsView>(`/products-tabs/markets/${id}`); if (a.data) { setView(a.data); setProblem(null) } else setProblem(a.error) }, [id])
  useEffect(() => { setView(null); void load() }, [load])
  const act = async (m: MarketRow) => {
    if (!view) return
    // Shopify and Etsy are published in the studio, one by one.
    if (m.act.kind === 'publish' && !['AMAZON', 'EBAY'].includes(m.channel)) router.push(studioAt(view.id, m))
    else if (m.act.kind === 'publish') setPublishing({ ids: view.productIds, keys: startKeys([m]) })
    else if (m.act.kind === 'ready') setReady(m)
    else if (m.act.kind === 'here') { const a = await send('/products-tabs/missing/never', { productIds: [view.id], place: m.spot, undo: true }); if (a.error !== null) say.failed(a.error); else say.done(`${view.name} can be listed on ${placeWord(m.channel, m.market)} again.`, async () => { const b = await send('/products-tabs/missing/never', { productIds: [view.id], place: m.spot }); void load(); return b.error }); void load() }
    else router.push(studioAt(view.id, m))
  }
  const row = (m: MarketRow) => <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant={m.act.primary ? 'primary' : 'secondary'} heldReason={m.act.kind === 'here' || m.act.kind === 'ready' ? held : null} aria-label={`${m.act.label}: ${placeWord(m.channel, m.market)}`} onClick={() => void act(m)}>{m.act.label}</Button>
  const c = view?.counts
  return (
    <>
      <DetailModal
        open onClose={onClose} fixedHeight title={<span className={s.windowTitle}>{view?.name ?? 'One moment…'}</span>} subtitle={view ? [view.sku, view.colours ? plural(view.colours, 'colour') : '', plural(view.sizes, 'size'), view.brand].filter(Boolean).join(' · ') : undefined}
        meta={c && <>{c.live > 0 && <Pill tone="success" dot size="sm">{c.live} live</Pill>}{c.stuck > 0 && <Pill tone="danger" dot size="sm">{c.stuck} cannot go out</Pill>}{c.notListed > 0 && <Pill tone="neutral" dot size="sm">{c.notListed} not listed</Pill>}<Tag tone="neutral">Read now</Tag></>}
        actions={<><Button size={narrow ? 'md' : 'sm'} touch={narrow} onClick={() => openPrintSheets([id], 'SHEET')}><Printer size={13} aria-hidden /> Print sheet</Button><Button size={narrow ? 'md' : 'sm'} touch={narrow} title="Everything of this window as a file (JSON)" onClick={() => void saveFile(`/products-tabs/markets/${id}`, `${view?.sku ?? 'product'}.json`).then((no) => { if (no) say.failed(no) })}><Download size={13} aria-hidden /> Download</Button><Button asChild size={narrow ? 'md' : 'sm'} touch={narrow} variant="primary"><Link href={studio(id)}>Open in the studio <ExternalLink size={12} aria-hidden /></Link></Button></>}
        nav={ids.length > 1 ? { ids: [...ids], current: id, onGo, noun: 'product', listLabel: from } : undefined}
        tabs={[{ id: 'markets', label: 'Ready per market' }, { id: 'papers', label: 'Papers', count: view?.papers || undefined }]} activeTab={tab} onTabChange={setTab} tabsLabel="Product in all markets"
        lead={view?.paper && tab === 'markets' ? <NextStepHero tone={view.paper.tone} title={view.paper.words} description={view.paper.more} action={<Button variant="primary" touch={narrow} onClick={() => setTab('papers')}>{/missing|has no/.test(view.paper.words) ? 'Put in the paper' : 'Put in the new paper'}</Button>} /> : undefined}
      >
        {tab === 'papers' ? <Papers id={id} held={held} onGo={onGo} onChanged={() => void load()} /> : !view ? (problem ? <EmptyState title="Nexus could not read this product" description={problem} action={<Button size="sm" onClick={() => void load()}>Try again</Button>} /> : <div className={s.col} aria-busy="true">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} height={40} />)}</div>)
          : !view.rows.length ? <EmptyState title="No place is connected yet" description="Connect a channel in Channels first." />
            : narrow ? (
              <div className={s.col}>
                {view.rows.map((m) => { const need = CELLS.filter(([, k]) => m[k].tone === 'warn' || m[k].tone === 'bad'); return (
                  <section className={s.mCard} key={m.spot} aria-label={m.name}>
                    <header><ChannelMark channel={m.channel} market={m.market} /><Pill tone={m.state.tone} dot size="sm">{m.state.word}</Pill><b>{m.price.tone === 'ok' ? m.price.t : ''}</b></header>
                    {need.map(([label, k]) => <p key={k} data-tone={m[k].tone}><b>{label}</b><span>{m[k].t}{m[k].sub ? `, ${m[k].sub}` : ''}</span></p>)}
                    {!need.length && <p><span>{m.state.sub}</span></p>}
                    {row(m)}
                  </section>
                ) })}
              </div>
            ) : (
              <div className={s.tableBox}>
                <div role="table" aria-label="Ready per market" className={s.table}>
                  <div role="row">{['Place', 'State', ...CELLS.map(([label]) => label)].map((h) => <span role="columnheader" key={h}>{h}</span>)}<span role="columnheader"><span className={s.hidden}>What to do</span></span></div>
                  {view.rows.map((m) => (
                    <div role="row" key={m.spot}>
                      <span role="cell"><span className={s.place}><ChannelMark channel={m.channel} market={m.market} /><small>{m.name}</small></span></span>
                      <span role="cell"><Pill tone={m.state.tone} dot size="sm">{m.state.word}</Pill><small>{m.state.sub}</small></span>
                      {CELLS.map(([, k]) => <Fact key={k} f={m[k]} />)}
                      <span role="cell">{row(m)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
      </DetailModal>
      {ready && view && <MakeReady id={view.id} spot={ready.spot} name={view.name} held={held} onClose={() => setReady(null)} onChanged={() => void load()} onPublish={(productIds, spots) => { const at = ready; setReady(null); if (!['AMAZON', 'EBAY'].includes(at.channel)) router.push(studioAt(view.id, at)); else setPublishing({ ids: productIds, keys: startKeys(spots) }) }} />}
      {publishing && <ProductsPublishDialog exact forSale productIds={publishing.ids} familyCount={1} initialKeys={publishing.keys} onClose={() => { setPublishing(null); void load() }} />}
    </>
  )
}
