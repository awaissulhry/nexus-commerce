'use client'

/** "Follow the place": puts searches on a list of Rank & share, where each week shows how much of them we get. Nothing goes to Amazon. */
import { useState } from 'react'
import { Radar } from 'lucide-react'
import type { AdsSearchRow } from '@nexus/shared/ads-insight'
import { Field, Listbox, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { NotRead } from '../_parts/states'
import { Wraps } from '../_parts/Wraps'
import { useRead } from '../campaigns/_manager/read'
import { ProductCell, ReadingRows } from '../rules-automation/_searches/parts'
import { plural, searches } from '../rules-automation/_searches/words'
import { Planned } from '../_parts/Planned'
import type { ProductOf } from './MakeKeywords'
import type { SearchActs } from './useSearchActs'

const OWN = 'My searches', MAKE = 'make'
interface List { id: string; name: string; isDefault: boolean; terms?: number }
export const rankHref = (market: string): string => `/marketing/ads/rules-automation/keyword-tracker?mks=${market}&chs=amazon`

export function FollowPlace({ rows, productOf, t, held, onClose }: { rows: readonly AdsSearchRow[]; productOf: ProductOf; t: SearchActs; held: string | null; onClose: () => void }) {
  const market = rows[0]!.market, mine = rows.filter((r) => r.market === market), one = mine.length === 1 ? mine[0]! : null, read = useRead<{ items: List[] }>(`/advertising/keyword-watchlists?market=${market}`, { strict: true }), lists = read.data?.items ?? null, [pick, setPick] = useState<string | null>(null), at = pick ?? lists?.find((l) => l.isDefault)?.id ?? lists?.[0]?.id ?? MAKE
  const go = () => { onClose(); void t.follow(mine, at === MAKE ? { make: OWN } : { id: at }) }, p = one ? productOf(one) : null
  return (
    <Modal open size="md" initialFocus="dialog" onClose={onClose} title={<Wraps>{one ? `Follow “${one.word}”` : `Follow ${searches(mine.length)}`}</Wraps>} subtitle="You see each week how much of it you get. Nothing goes to Amazon."
      footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={held ?? (read.error ? 'Your lists could not be read' : !lists ? 'Nexus reads your lists…' : null)} onClick={go}><Radar size={14} aria-hidden /> Follow {mine.length === 1 ? 'it' : 'them'}</Button></>}>
      <div className="ads-col ads-gap">
        {p && <ProductCell name={p.name ?? p.sku ?? p.asin} src={p.image} under={p.sku ?? p.asin} />}
        {mine.length < rows.length && <p className="ads-sub">A list belongs to one market. These are the {mine.length} of {marketName(market)}; follow the others after them.</p>}
        {read.error ? <NotRead what="Your lists" onRetry={() => read.again()}>{read.error}</NotRead> : !lists ? <ReadingRows label="your lists" n={1} />
          : <Field label="On which list" hint={`A list of Rank & share, ${marketName(market)}`}><Listbox width="100%" ariaLabel="List" value={at} onChange={setPick} options={[...lists.map((l) => ({ value: l.id, label: l.name, ...(l.terms != null ? { note: plural(l.terms, 'word') } : {}) })), ...(lists.some((l) => l.name === OWN) ? [] : [{ value: MAKE, label: `New list “${OWN}”` }])]} /></Field>}
        <p className="ads-sub">You find {mine.length === 1 ? 'it' : 'them'} later in <AdsLink className="ads-link" href={rankHref(market)}>Rank & share</AdsLink>.</p>
        <Planned>A word when it falls under a place: Amazon does not tell the place, only your part of the views.</Planned>
      </div>
    </Modal>
  )
}
