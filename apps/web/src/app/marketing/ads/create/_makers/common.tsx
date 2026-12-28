'use client'

/** The first cards of the makers of Sponsored Products, and what is checked in all of them. */
import type { ReactNode } from 'react'
import { plainWords } from '../../_shared/serverWords'
import type { Checks } from './launch'
import { Card, MarketField, NameField, type CheckLine } from './parts'
import type { Product, Stop } from './plans'
import { PortfolioField } from './PortfolioField'
import { ProductPicker, type ProductPickerProps } from './ProductPicker'
import type { Markets } from './useMarkets'

export interface PlaceFormPart { market: string; group: string; portfolio: string; products: Product[] }
export function NameCard({ step, form, set, markets, used, changeMarket, title = 'Name and place', sub = 'The name comes first in every campaign name.', label = 'Name' }: { step: number; form: PlaceFormPart; set: (p: Partial<PlaceFormPart>) => void; markets: Markets; used?: string | null; changeMarket: (m: string) => void; title?: string; sub?: string; label?: string }) {
  return (
    <Card step={step} done={!!form.group.trim() && !!form.market && !used} title={title} sub={sub}>
      <div className="ads-three">
        <NameField label={label} value={form.group} onChange={(group) => set({ group })} used={used} />
        <MarketField shop="Amazon" what="products" value={form.market} options={markets.options} state={markets.state === 'ready' ? undefined : markets.state} onChange={changeMarket} />
        <PortfolioField market={form.market} value={form.portfolio} onChange={(portfolio) => set({ portfolio })} idea={form.group} />
      </div>
    </Card>
  )
}
export const ProductsCard = ({ step, sub, ...p }: { step: number; sub?: ReactNode } & ProductPickerProps) => (
  <Card step={step} done={p.value.length > 0} title="Products" sub={sub ?? 'Add the whole family. What Amazon refuses now is left out, and you see it. It does not come later by itself.'}><ProductPicker {...p} /></Card>
)

/** What a change of market takes away, in one sentence; null when nothing was there. */
export function marketNote(from: string, to: string, gone: Array<string | false>): string | null {
  const parts = gone.filter((x): x is string => !!x)
  return parts.length ? `${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`} of ${from} went away, because the campaigns are for ${to} now. Pick them again.` : null
}
export const placeStops = (f: PlaceFormPart, step: string, nameWords = 'Give it a name'): Stop[] => [
  ...(f.group.trim() ? [] : [{ id: 'group', step, words: nameWords }]), ...(f.market ? [] : [{ id: 'market', step, words: 'Pick a market' }]), ...(f.products.length ? [] : [{ id: 'products', step, words: 'No products yet. Add at least one' }]),
]
/** The words of the server: what Amazon would refuse stops the start, a limit of the person's own only warns. */
export const refusals = (c: Checks | null): Stop[] => (c?.refusals ?? []).map((words, i) => ({ id: `refused-${i}`, words }))
export const warnings = (c: Checks | null): CheckLine[] => (c?.warnings ?? []).map((said, i) => ({ id: `warn-${i}`, ok: false, words: plainWords(said).replace(/([^.!?])$/, '$1.') }))
/** Said only when the shop's rules were really asked. */
export const goodLines = (c: Checks | null, ...lines: ReactNode[]): CheckLine[] => (c && !c.refusals.length ? lines.map((words, i) => ({ id: `ok-${i}`, ok: true, words })) : [])
