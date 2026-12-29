'use client'

/** All campaigns as tiles: big = more money, colour = does it earn (said in words too). A press picks it. */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { LockKeyhole, Moon } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import { euro, euro0, pct } from '../../_parts/money/format'
import { widthIn } from '../../_parts/money/room'
import { EARN, earnBand, shortName, tiles, type Camp } from '../_model/camps'

interface Tile { id: string; name: string; camps: Camp[]; size: number; cash: number }
export function MoneyMap({ camps, group, size, cash = size, noun = 'campaigns', picked, onPick }: { /** What a tile is. An ad group has no budget and nobody who sets it. */ noun?: 'campaigns' | 'ad groups'; camps: readonly Camp[]; group: (c: Camp) => string; size: (c: Camp) => number; /** The money that is written, when a tile is drawn bigger than its own. */ cash?: (c: Camp) => number; picked: readonly string[]; onPick: (ids: string[]) => void }) {
  const box = useRef<HTMLDivElement>(null), [s, setS] = useState({ w: 0, h: 0 })
  useEffect(() => { const el = box.current!, on = () => setS({ w: el.clientWidth, h: el.clientHeight }); on(); const o = new ResizeObserver(on); o.observe(el); return () => o.disconnect() }, [])
  // A phone has no room for hundreds of names: there one tile is all campaigns of one product or market together.
  const small = s.w > 0 && s.w < 480
  const groups = useMemo(() => {
    const by = new Map<string, Camp[]>()
    for (const c of camps) by.set(group(c), [...(by.get(group(c)) ?? []), c])
    return [...by].map(([name, cs]) => {
      const each = new Map<string, Camp[]>(), key = (c: Camp) => (small ? shortName(c.line.name, name).split(' · ')[0]! : c.id)
      for (const c of cs) each.set(key(c), [...(each.get(key(c)) ?? []), c])
      const list = [...each].map(([id, all]): Tile => ({ id, name: small ? id : all[0]!.line.name, camps: all, size: all.reduce((a, c) => a + size(c), 0), cash: all.reduce((a, c) => a + cash(c), 0) })).sort((a, b) => b.size - a.size)
      return { name, list, sum: list.reduce((a, t) => a + t.size, 0), cash: list.reduce((a, t) => a + t.cash, 0), currency: new Set(cs.map((c) => c.line.currency)).size === 1 ? cs[0]!.line.currency : null }
    }).sort((a, b) => b.sum - a.sum)
  }, [camps, group, size, cash, small])
  const outer = s.w ? tiles(groups.map((g) => g.sum), { x: 0, y: 0, ...s }) : []
  const words = (t: Tile) => { const c = t.camps[0]!, one = t.camps.length === 1; return one ? `${c.line.name}: ${noun === 'ad groups' ? `${euro0(c.line.numbers.spendCents, c.line.currency)} spent in 30 days` : `${euro(c.budget, c.line.currency)} a day`}, ${c.line.numbers.acos == null ? 'no sale' : `ACoS ${pct(c.line.numbers.acos)}`}, ${EARN[earnBand(c)].w.toLowerCase()}${noun === 'ad groups' ? '' : `, set by ${c.who.word === 'You' ? 'you' : c.who.name ? `“${c.who.name}”` : c.who.word}`}${c.sleeps ? ', very low bids now' : ''}` : `${t.name}: ${t.camps.length} ${noun}` }
  return (
    <div className="ads-m-map" ref={box} role="group" aria-label={`All ${noun} by money`}>
      {outer.map((r, i) => { const g = groups[i]!, inner = tiles(g.list.map((t) => t.size), { x: 0, y: 0, w: Math.max(0, r.w - 4), h: Math.max(0, r.h - 28) }); return (
        <div className="g" key={g.name} style={{ left: r.x, top: r.y, width: r.w, height: r.h }}>
          <div className="h">{r.w > 60 && <><b title={g.name}>{r.w > 150 ? g.name : g.name.split(', ')[0]}</b>{r.w <= 150 && g.name.endsWith(', only read') && <LockKeyhole size={11} role="img" aria-label="Only read" style={{ flex: 'none' }} />}{r.w > 130 && r.w - 12 >= (widthIn(r.w > 150 ? g.name : g.name.split(', ')[0]!) + widthIn(euro0(g.cash, g.currency))) * 13 && <span>{euro0(g.cash, g.currency)}</span>}</>}</div>
          <div className="in">{inner.map((t, j) => { const m = g.list[j]!, worst = m.camps.reduce((a, c) => (size(c) > size(a) ? c : a), m.camps[0]!), band = EARN[earnBand(worst)], on = m.camps.every((c) => picked.includes(c.id)), say = words(m); return t.w < 2 || t.h < 2 ? null : (
            <div className="t" data-low={m.camps.some((c) => c.sleeps) || undefined} key={m.id} style={{ left: t.x, top: t.y, width: t.w, height: t.h }}>
              <Button variant="ghost" className="tile" aria-pressed={on} aria-label={say} title={say} onClick={() => onPick(m.camps.map((c) => c.id))} style={{ '--c': band.c, '--m': band.m } as CSSProperties}>{t.w > 44 && t.h > 20 && <><b>{shortName(m.name, g.name)}</b>{t.h > 38 && t.w - 14 >= widthIn(euro0(m.cash, worst.line.currency)) * 11.5 && <span>{euro0(m.cash, worst.line.currency)}</span>}</>}</Button>
              {m.camps.some((c) => c.sleeps) && t.w > 26 && t.h > 22 && <Moon className="moon" size={12} aria-hidden />}
            </div>) })}</div>
        </div>) })}
    </div>
  )
}
export const MapKey = () => <div className="ads-m-map-key">{EARN.map((e) => <span key={e.w}><i style={{ '--c': e.c, '--m': e.m } as CSSProperties} />{e.w}</span>)}<span><Moon size={12} aria-hidden /> Very low bids now</span><span>Bigger = more money. Press a tile to pick it.</span></div>
