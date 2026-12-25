'use client'

/** What a level does with the budget: always in view under the levels, and the window of all levels. A level belongs to this schedule; the hours that hold it follow when it changes. */
import { useEffect, useState, type CSSProperties } from 'react'
import { ArrowRight, Plus, RotateCcw, SlidersHorizontal, Trash2 } from 'lucide-react'
import { Banner, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Checkbox, ColorSwatchPicker, Input, RadioCard, SegmentedControl } from '@/design-system/primitives'
import { Table } from '../../../_parts/money/Fit'
import { euro, many, signOf } from '../../../_parts/money/format'
import { Planned } from '../../../_parts/money/parts'
import { colour, moveIn, pressed } from '../../../_parts/week/bits'
import { ACTS, autoName, budgetAt, COLOURS, dayLimitWords, numberFault, numberOf, overDay, PLANNED_ACTS, READY, sumAt, unitOf, type Act, type DayLimit, type MoneyLevel } from '../_model/levels'

/** "12345.67": no budget and no percent is longer, so nothing longer is taken. */
const MOST_LETTERS = 8

export interface Example { id: string; name: string; own: number; currency: string | null }
export interface LevelKit { campaigns: readonly Example[]; currency: string | null; limit: DayLimit }
const textOf = (v: number) => String(v)
export const overCount = (l: MoneyLevel, kit: LevelKit) => (l.dead ? 0 : kit.campaigns.filter((c) => overDay(l, c.own, kit.limit)).length)
/** A level nobody gave a name keeps the name of what it does. */
export const changed = (l: MoneyLevel, next: Partial<Pick<MoneyLevel, 'act' | 'val' | 'whole'>>, sign: string): MoneyLevel => { const x = { ...l, ...next }; return { ...x, name: l.name === autoName(l, sign) || l.name === autoName(l) ? autoName(x, sign) : l.name } }

export function LevelBox({ level: l, onChange, onNew, onAll, kit, readOnly }: { level: MoneyLevel; onChange: (l: MoneyLevel) => void; onNew: () => void; onAll: () => void; kit: LevelKit; readOnly: boolean }) {
  const [t, setT] = useState(textOf(l.val)), sign = signOf(kit.currency), unit = unitOf(l.act), bad = l.dead ? 'Nobody can read this number, so these hours change nothing. Paint them with another level' : numberFault(l.act, t), over = overCount(l, kit), owns = kit.campaigns.map((c) => c.own), base = owns.reduce((a, b) => a + b, 0)
  useEffect(() => { setT((now) => (numberOf(now) === l.val ? now : textOf(l.val))) }, [l.key, l.val])
  const [all, setAll] = useState(false)
  return (
    <div className="ads-m-lbox" style={colour(l)}>
      <div className="ads-row"><b className="ads-lv"><i />What “{l.name}” does</b><span className="ads-grow" /><span className="ads-sub">Change it for</span><SegmentedControl size="sm" ariaLabel="Change where" value={all ? 'all' : 'here'} onChange={(v) => setAll(v === 'all')} options={[{ value: 'here', label: 'this schedule' }, { value: 'all', label: 'all schedules' }]} />{all && <Planned why="A level belongs to one schedule today" />}
        <Button size="sm" heldReason={readOnly ? 'You may look, not change' : null} onClick={onNew}><Plus size={13} aria-hidden /> New level</Button><Button size="sm" onClick={onAll}><SlidersHorizontal size={13} aria-hidden /> All levels</Button></div>
      <div className="ads-m-lset">
        <div className="c"><span className="t">The budget of each campaign</span><span className="ads-row tight ads-m-act"><Listbox size="sm" width="100%" ariaLabel="What it does" disabled={readOnly || l.dead} value={l.act} onChange={(v) => onChange(changed(l, { act: v as Act }, sign))} options={[...ACTS.map((a) => ({ value: a.act, label: a.label })), ...PLANNED_ACTS.map((a) => ({ value: a.label, label: a.label, disabled: true }))]} />
          <span className="ads-val" style={{ '--w': `${t.length * 8 + 62}px` } as CSSProperties}><Input size="sm" inputMode="decimal" aria-label="How much" disabled={readOnly || l.dead} aria-invalid={!!bad || undefined} value={t} onChange={(e) => { if (e.target.value.length > MOST_LETTERS) return; setT(e.target.value); const v = numberOf(e.target.value); if (v != null && !numberFault(l.act, e.target.value)) onChange(changed(l, { val: v }, sign)) }} prefix={unit === '€' ? sign : undefined} suffix={unit === '€' ? undefined : unit} /></span></span><em data-warn={!!bad || undefined}>{bad ?? ACTS.find((a) => a.act === l.act)!.says}</em></div>
        <div className="c"><span className="t">For</span><SegmentedControl size="sm" ariaLabel="Hours or whole days" value={l.whole ? 'day' : 'hour'} onChange={(v) => { if (!readOnly) onChange(changed(l, { whole: v === 'day' }, sign)) }} options={[{ value: 'hour', label: 'Hours' }, { value: 'day', label: 'Whole days' }]} /><em>{l.whole ? 'one click paints the day, 00:00 to 24:00' : 'one click paints one hour'}</em></div>
        <div className="c wide"><span className="t">In money</span><span className="ads-m-eur">{kit.campaigns.length ? kit.campaigns.slice(0, 3).map((c) => <span key={c.id}><em>{c.name}</em><span className="ads-keep">{euro(c.own, c.currency)} <ArrowRight size={11} aria-label="to" /> <b>{euro(budgetAt(l, c.own), c.currency)}</b></span></span>) : <em>pick campaigns first</em>}</span>
          <em data-warn={over > 0 || undefined}>{over ? `Not possible for ${over} of ${kit.campaigns.length}: more than ${dayLimitWords(kit.limit)} in one day. Nexus would send nothing, and the old budget stays` : kit.campaigns.length && kit.currency ? `${kit.campaigns.length === 1 ? 'It goes' : `All ${kit.campaigns.length} together`}: ${euro(base, kit.currency)} → ${euro(sumAt(l, owns), kit.currency)} a day` : ' '}</em></div>
      </div>
      {all && <span className="ads-small ads-sub">Planned. What you change here stays in this schedule.</span>}
    </div>
  )
}

export function AllLevels({ levels, first, used, kit, onSave, onClose }: { levels: readonly MoneyLevel[]; /** The key it opens on; 'new': a new one. */ first: string; /** Hours each level holds now. */ used: ReadonlyMap<string, number>; kit: LevelKit; onSave: (next: MoneyLevel[]) => void; onClose: () => void }) {
  const fresh = (n: number): MoneyLevel => ({ key: `new-${n}`, name: '+20%', color: COLOURS[(levels.length + n) % COLOURS.length]!, act: 'incPct', val: 20, whole: false }), sign = signOf(kit.currency)
  const [list, setList] = useState<MoneyLevel[]>(() => (first === 'new' ? [...levels, fresh(1)] : [...levels])), [key, setKey] = useState(first === 'new' ? 'new-1' : levels.some((l) => l.key === first) ? first : levels[0]?.key ?? ''), [text, setText] = useState<Record<string, string>>({}), l = list.find((x) => x.key === key) ?? list[0]!
  const set = (next: MoneyLevel) => setList((all) => all.map((x) => (x.key === next.key ? next : x))), t = text[l.key] ?? textOf(l.val), owns = kit.campaigns.map((c) => c.own), base = owns.reduce((a, b) => a + b, 0), faults = list.filter((x) => !x.dead && (!x.name.trim() || numberFault(x.act, text[x.key] ?? textOf(x.val)))), bad = l.dead ? null : numberFault(l.act, t), over = overCount(l, kit), unit = unitOf(l.act)
  const add = () => { const n = fresh(list.length + 1); setList([...list, n]); setKey(n.key) }, held = used.get(l.key) ?? 0, ready = READY.some((r) => r.key === l.key)
  return (
    <Modal open className="ads-m-top" onClose={onClose} size="xl" title="Levels" subtitle="What each colour does with the budget, in the hours you paint with it." footer={<><Button variant="quiet" onClick={() => { setList([...READY, ...list.filter((x) => !READY.some((r) => r.key === x.key) && (used.get(x.key) ?? 0) > 0)]); setText({}); setKey(READY[0]!.key) }}><RotateCcw size={13} aria-hidden /> Back to the ready levels</Button><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={faults.length ? `“${faults[0]!.name || 'A level'}” needs ${faults[0]!.name.trim() ? 'a number' : 'a name'}` : null} onClick={() => { onSave(list); onClose() }}>Use these levels</Button></>}>
      <div className="ads-lved">
        <div className="side" role="listbox" aria-label="Levels">{list.map((x, i) => <div role="option" tabIndex={x.key === l.key ? 0 : -1} aria-selected={x.key === l.key} key={x.key} onClick={() => setKey(x.key)} style={colour(x)} onKeyDown={(e) => { const to = moveIn(e, i, list.length); if (to !== null) { setKey(list[to]!.key); (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus() } else pressed(() => setKey(x.key))(e) }}><i /><span><b>{x.name || 'No name'}</b><em>{x.dead ? 'Changes nothing' : base && kit.currency ? `${euro(base, kit.currency)} → ${euro(sumAt(x, owns), kit.currency)} a day` : autoName(x, sign)}</em></span></div>)}<Button size="sm" block onClick={add}><Plus size={13} aria-hidden /> New level</Button></div>
        <div className="main">
          {l.dead ? <Banner tone="warning" title="These hours change nothing">Their number cannot be read. Paint them with another level, or with the rubber.</Banner> : <>
            <div className="ads-two"><Field label="Name" error={l.name.trim() ? undefined : 'Give it a name'}><Input value={l.name} maxLength={40} onChange={(e) => set({ ...l, name: e.target.value })} /></Field><Field label="Colour"><ColorSwatchPicker value={l.color} onChange={(color) => set({ ...l, color })} ariaLabel="Colour" /></Field></div>
            <div className="ads-h">What it does</div>
            <div className="ads-m-acts" role="radiogroup" aria-label="What it does">{ACTS.map((a) => <RadioCard key={a.act} name="level-act" checked={l.act === a.act} selected={l.act === a.act} onChange={() => { const next = changed(l, { act: a.act, val: numberFault(a.act, t) ? (a.act === 'mult' ? 1.5 : a.act === 'set' ? 10 : 30) : l.val }, sign); setText((x) => ({ ...x, [l.key]: textOf(next.val) })); set(next) }} title={a.label} description={a.says} />)}{PLANNED_ACTS.map((a) => <RadioCard key={a.label} name="level-act" checked={false} disabled title={a.label} description={a.says} onChange={() => {}} />)}</div>
            <div className="ads-two"><Field label="How much" error={bad ?? undefined} hint={bad ? undefined : l.act === 'decPct' ? '0 to 100' : l.act === 'set' ? 'At least €1' : undefined}><Input inputMode="decimal" value={t} onChange={(e) => { if (e.target.value.length > MOST_LETTERS) return; setText({ ...text, [l.key]: e.target.value }); const v = numberOf(e.target.value); if (v != null && !numberFault(l.act, e.target.value)) set(changed(l, { val: v }, sign)) }} prefix={unit === '€' ? sign : undefined} suffix={unit === '€' ? undefined : unit} /></Field><Field label="Painting"><Checkbox checked={l.whole} onChange={(e) => set(changed(l, { whole: e.target.checked }, sign))} label="One click paints the whole day" /></Field></div>
            {kit.campaigns.length > 0 ? <Table label="Example" density="roomy" stackOnPhone columns={['Example', 'Own budget', 'In these hours']} align={[undefined, 'right', 'right']} rows={[...kit.campaigns.slice(0, 3).map((c) => ({ id: c.id, cells: [c.name, euro(c.own, c.currency), <b key="b">{euro(budgetAt(l, c.own), c.currency)}</b>] })), ...(kit.currency ? [{ id: 'sum', tone: 'total' as const, cells: [many(kit.campaigns.length, 'campaign'), euro(base, kit.currency), <b key="b">{euro(sumAt(l, owns), kit.currency)}</b>] }] : [])]} /> : <p className="ads-sub">Pick campaigns to see it in money.</p>}
            {over > 0 && <Banner tone="warning" title={`Too much for one day on ${many(over, 'campaign')}`}>In one day a budget may move by at most {dayLimitWords(kit.limit)}, all rules and schedules together. Over that Nexus sends nothing: the old budget stays. You can keep the level, but not a schedule that uses it for {over === 1 ? 'this campaign' : 'these campaigns'}.</Banner>}
            <div className="ads-row"><span className="ads-sub">{held ? `It holds ${many(held, 'hour')} of the week. They follow what you change here.` : 'No hour holds it now.'}</span><span className="ads-grow" /><Button size="sm" heldReason={held ? 'Some hours hold it: paint them with another level first' : ready ? 'A ready level always stands there' : null} onClick={() => { const rest = list.filter((x) => x.key !== l.key); setList(rest); setKey(rest[0]?.key ?? '') }}><Trash2 size={13} aria-hidden /> Take it away</Button></div>
          </>}
        </div>
      </div>
    </Modal>
  )
}
