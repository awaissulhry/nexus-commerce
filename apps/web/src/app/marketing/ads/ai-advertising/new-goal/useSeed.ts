'use client'

/**
 * A new goal that begins with something: `copy=` the goal it is made after, `product=` a product somebody pressed "Give it a goal" on.
 * It fills the form once, and never over a draft or over what a person wrote.
 */
import { useEffect, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { getBackendUrl } from '@/lib/backend-url'
import type { MakerForm } from '../../create/_makers/useMaker'
import type { Markets } from '../../create/_makers/useMarkets'
import { plain, productOf, type RawProduct } from '../../create/_makers/products'
import { copyOf, MOST, type GoalForm, type WireDetail } from './goal'

const json = async <T,>(path: string): Promise<T | null> => { try { const r = await fetch(`${getBackendUrl()}/api${path}`, { cache: 'no-store' }); return r.ok ? ((await r.json()) as T) : null } catch { return null } }
/** The variations that Amazon can show in this market; a product without variations is its own one. */
async function productsOf(id: string, market: string): Promise<{ name: string; list: RawProduct[] } | null> {
  const [own, kids] = await Promise.all([json<RawProduct & { amazonAsin?: string | null; isParent?: boolean }>(`/products/${encodeURIComponent(id)}`), json<{ items?: RawProduct[] }>(`/products/search?advertisableOn=${encodeURIComponent(`AMAZON_${market}`)}&parentId=${encodeURIComponent(id)}&limit=500`)])
  if (!own) return null
  const list = kids?.items ?? []
  return { name: own.name, list: list.length ? list : own.isParent ? [] : [{ ...own, asin: own.amazonAsin ?? own.asin }] }
}

export function useSeed(m: MakerForm<GoalForm>, markets: Markets, say: (words: string) => void): void {
  const q = useSearchParams(), copy = q.get('copy'), product = q.get('product'), did = useRef(!!q.get('draft')), now = useRef({ m, markets, say }); now.current = { m, markets, say }
  const market = m.form.market, ready = m.ready && markets.state === 'ready' && !m.touched
  useEffect(() => {
    if (did.current || !copy || !ready) return
    did.current = true
    void json<WireDetail>(`/advertising/ai-goals/${encodeURIComponent(copy)}`).then((d) => {
      const { m: form, markets: known, say: tell } = now.current
      if (!d) { tell('The goal to copy could not be read. This is an empty form.'); return }
      form.set(copyOf(d, known.currency(d.goal.marketplace ?? ''))); tell(`A copy of “${d.goal.name}”. That goal stays as it is. Two goals with the same product can bid against each other.`)
    })
  }, [copy, ready])
  useEffect(() => {
    if (did.current || copy || !product || !market || !m.ready) return
    did.current = true
    void productsOf(product, market).then((got) => {
      const { m: form, markets: known, say: tell } = now.current, place = known.name(market)
      if (!got) { tell('The product could not be read. Add it here by hand.'); return }
      if (!got.list.length) { tell(`Amazon ${place} has no variation of “${got.name}” that an ad can show. Pick another market, or another product.`); return }
      form.set((f) => (f.products.length ? {} : { products: got.list.slice(0, MOST).map((p) => plain(productOf(p))), ...(f.group.trim() ? {} : { group: got.name.slice(0, 80) }) }))
      if (got.list.length > MOST) tell(`“${got.name}” has ${got.list.length} variations. The first ${MOST} are in: a goal holds ${MOST}. Change them as you like.`)
    })
  }, [product, copy, market, m.ready])
}
