'use client'

/**
 * What a level does, as one form: a % for each place, alone or together; the bid itself; the highest price of a click. It
 * stands under the brushes of the plan page and in the window "All levels". It changes nothing by itself: every change goes
 * up as a `LevelEdit`, and the caller lays it on the plan, on one campaign or on the level's standard.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button, Checkbox, Input, Select, Tag, Tooltip } from '@/design-system/primitives'
import { Bubble } from '../../../_frame/Bubble'
import { useBoxesHere } from '../../../_parts/boxes'
import { PercentStepper } from '../../../_parts/PercentStepper'
import { roomFor } from '../../../_parts/fieldRoom'
import { CHANGE_NEEDS_MONEY, NEEDS_MONEY } from '../../../_shared/whole'
import { usePermission } from '@/lib/auth/AuthProvider'
import { bidIn, editHeld, LIMITS, LOWEST_CENTS, ownWords, PLACES, priceWords, ticked, without, type Base, type Level, type LevelEdit, type LevelRow, type Own, type PriceKit, type Reach } from '../_model/levels'
import { amountTyped } from '../_model/amountTyped'
import { weekWords, type Week } from '../_model/week'
import { colour } from './bits'

/** An amount a person types ("0,45"): the page hears it as cents, when it is one. Left empty: null, where that is allowed. What is no amount stays as it is typed, says why, and holds the save. */
export function MoneyInput({ cents, onCents, symbol, label, min = LOWEST_CENTS, empty, held }: { cents: number | null; onCents: (v: number | null) => void; symbol: string; label: string; min?: number; empty?: string; held?: string | null }) {
  const id = useId(), tell = useBoxesHere()?.tell, box = useRef<HTMLInputElement>(null), shown = cents == null ? '' : (cents / 100).toFixed(2)
  const [text, setText] = useState(shown), [why, setWhy] = useState<string | null>(null), [says, setSays] = useState(false)
  const came = useRef(cents), fresh = useRef(false), base = useRef(cents)
  useLayoutEffect(() => {
    const outside = !fresh.current && cents !== base.current
    fresh.current = false; base.current = cents
    if (outside) { setText(shown); setWhy(null) }
  })
  useLayoutEffect(() => { tell?.(id, why); return () => tell?.(id, null) }, [tell, id, why])
  useEffect(() => { if (!why) { setSays(false); return } const t = setTimeout(() => setSays(true), 600); return () => clearTimeout(t) }, [text, why])
  const typed = (raw: string) => {
    const now = amountTyped(raw, { min, mayBeEmpty: empty !== undefined, came: came.current, say: (c) => `${symbol}${(c / 100).toFixed(2)}` })
    fresh.current = true; setText(raw); setWhy(now.why); if (now.cents !== cents) onCents(now.cents)
  }
  return (
    <span className="ads-val" style={roomFor(text)}>
      <Input ref={box} size="sm" prefix={symbol || undefined} inputMode="decimal" aria-label={label} value={text} placeholder={empty} aria-invalid={why ? true : undefined} aria-description={why ?? undefined} disabled={!!held}
        onFocus={() => { if (!why) came.current = cents }} onChange={(e) => typed(e.target.value)} onBlur={() => { if (why) setSays(true) }} />
      {says && why && box.current && <Bubble under words={[why]} at={box.current} />}
    </span>
  )
}

export interface LevelFormProps {
  /** The level's standard, or the plan's value of it when one campaign is changed. */
  under: LevelRow
  own: Own | null
  level: Level
  reach: Reach
  prices: PriceKit
  symbol: string
  onEdit: (edit: LevelEdit) => void
  readOnly?: boolean
}
export function LevelForm({ under, own, level: l, reach, prices, symbol, onEdit, readOnly }: LevelFormProps) {
  const low = l.low, on = ticked(l).length, amount = (c: number) => (prices.money ? prices.money(c) : (c / 100).toFixed(2))
  // Several places are saved together, each with a limit that this person may not have got.
  const sees = usePermission('financials.adspend.view'), lanes = !sees && l.blend
  const held = (edit: LevelEdit) => (readOnly ? 'You may look, not change' : lanes && 'place' in edit ? CHANGE_NEEDS_MONEY : editHeld(under, own, edit, reach))
  const capHeld = l.capCents != null ? held({ capCents: null }) : null
  return (
    <div className="ads-lset" style={colour(l)}>
      {PLACES.map((p) => {
        const v = l.places[p.id], not = without(l, p.id), price = priceWords(l, prices, p.id)
        const other = low && on > 0 && v == null ? 'A low level has one place. Take the other one away first.' : null
        const why = other ?? held({ place: p.id, pct: v == null ? p.start : null })
        // Held, not dead: it keeps its look and says why when a person points at it or comes to it by keyboard.
        const box = <Checkbox checked={v != null} aria-disabled={!!why || undefined} onChange={(e) => !why && onEdit({ place: p.id, pct: e.target.checked ? (low ? 0 : p.start) : null })} label={<b>{p.name}</b>} />
        return (
          <div className="c" key={p.id} data-on={v != null}>
            {why ? <Tooltip label={why} portal>{box}</Tooltip> : box}
            {v != null ? <PercentStepper size="sm" value={v} min={LIMITS.place[0]} max={LIMITS.place[1]} step={5} suffix="%" onChange={(n) => onEdit({ place: p.id, pct: n })} aria-label={`${p.name}, plus percent`} disabled={readOnly || lanes} /> : <span className="off">{not[0]}</span>}
            <em>{v == null ? not[1] : price.startsWith('×') ? <>a click about <b>{price}</b> my bid</> : price ? <>a click about <b>{price}</b></> : 'over the bid itself'}</em>
          </div>
        )
      })}
      {!sees ? <div className="c wide"><span className="t">The bid itself, and the most a click may cost</span><em>{NEEDS_MONEY}</em></div> : <><div className="c wide">
        <span className="t">The bid itself</span>
        <span className="ads-row tight ads-nowrap">
          {low ? <b className="ads-lowword">As low as possible</b> : (
            <Select size="sm" aria-label="The bid itself" value={l.base} disabled={readOnly} onChange={(e) => onEdit({ base: e.target.value as Base })}>
              <option value="keep">Keep my bids</option><option value="pct">My bids, plus or minus %</option><option value="set">One fixed bid</option><option value="floor">As low as possible, {amount(LOWEST_CENTS)}</option>
            </Select>
          )}
          {l.base === 'pct' && <PercentStepper size="sm" value={l.pct} min={LIMITS.pct[0]} max={LIMITS.pct[1]} step={5} suffix="%" onChange={(pct) => onEdit({ pct })} aria-label="Bids plus or minus percent" disabled={readOnly} />}
          {l.base === 'set' && <MoneyInput cents={l.fixedCents} symbol={symbol} label="Fixed bid" onCents={(c) => c != null && onEdit({ fixedCents: c })} held={readOnly ? 'look' : null} />}
          {low && <MoneyInput cents={l.floorCents} symbol={symbol} label="Lowest bid" onCents={(c) => c != null && onEdit({ floorCents: c })} held={readOnly ? 'look' : null} />}
        </span>
        <em>{l.base === 'keep' ? 'each keyword keeps its own bid'
          : l.base === 'floor' ? `the ads stay on; Amazon’s lowest is ${amount(LOWEST_CENTS)}`
          : l.base === 'set' ? 'only the standard bid of each ad group; keywords with a bid of their own keep it. It goes back after these hours.'
          : prices.normal != null && prices.money ? <>a bid of {prices.money(prices.normal)} becomes <b>{prices.money(bidIn(l, prices.normal))}</b>, then goes back</> : 'every bid moves by this, then goes back'}</em>
      </div>
      <div className="c">
        <span className="t">Never pay more than</span>
        {l.base === 'floor' ? <><span className="off">not needed</span><em>the low bid is the limit</em></> : (
          <>
            <MoneyInput cents={l.capCents} symbol={symbol} label="Highest click price" empty={capHeld ? undefined : 'no limit'} onCents={(c) => onEdit({ capCents: c })} held={readOnly ? 'look' : null} />
            <em>{capHeld && !readOnly ? 'the standard has a limit: here you can only choose another one' : 'for one click; the % goes down when needed'}</em>
          </>
        )}
      </div></>}
    </div>
  )
}

/** What happens to the bids around a low hour: kept, lowered, given back. `examples`: real normal bids of the plan. */
export function GoesBack({ level, week, examples, prices }: { level: Level; week: Week; examples: readonly number[]; prices: PriceKit }) {
  if (level.base !== 'floor') return null
  const part = weekWords(week).flatMap((g) => g.parts).find((p) => p.key === level.key), hour = (h: number) => `${String(h).padStart(2, '0')}:00`
  const from = part ? hour(part.from) : null, to = part ? hour(part.to) : null, money = prices.money
  const mine = money && examples.length ? examples.map((c) => money(c)).join(' · ') : 'Your own bids', low = money ? (examples.length ? examples : [0]).map(() => money(level.floorCents)).join(' · ') : 'The lowest bid'
  return (
    <ol className="ads-back" style={colour(level)} aria-label="What happens to your bids">
      <li><span className="ads-sub">{from ? `Before ${from}` : 'Before these hours'}</span><b>{mine}</b><em>Your bids. Nexus keeps each one.</em></li>
      <li data-low="true"><span className="ads-sub">{from ? `${from} to ${to}` : 'In these hours'}</span><b>{low}</b><em>Every bid goes down. Nothing is paused.</em></li>
      <li><span className="ads-sub">{to ? `At ${to}` : 'After them'}</span><b>{mine}</b><em>Each bid goes back to its own value. A bid you change in a low hour is the one that comes back.</em></li>
    </ol>
  )
}

/** "This plan has its own value", with one click back. */
export function OwnLine({ under, own, prices, of, onBack }: { under: LevelRow; own: Own | null | undefined; prices: PriceKit; of: 'plan' | 'campaign'; onBack: () => void }) {
  if (!own) return null
  const words = ownWords(under, own, prices.money ?? ((c) => (c / 100).toFixed(2)))
  return (
    <div className="ads-row tight ads-ownv">
      <Tag tone="info">{of === 'plan' ? 'Own value here' : 'Own value of this campaign'}</Tag><span className="ads-grow">{words || 'Other settings of this level'}</span>
      <Button size="sm" variant="quiet" onClick={onBack}><RotateCcw size={13} aria-hidden /> {of === 'plan' ? 'Use the standard again' : 'Use the plan’s value again'}</Button>
    </div>
  )
}
