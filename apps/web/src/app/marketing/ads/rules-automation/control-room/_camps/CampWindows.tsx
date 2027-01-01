'use client'

/** The windows of the tab Campaigns: all limits of one campaign · lock parts · choose budget rules · one number for many · a new status. They fill the draft; "Look and save" sends it. */
import { useState, type ReactNode } from 'react'
import { CheckCircle2, LockKeyhole, Plus, Search } from 'lucide-react'
import { Banner, Disclosure, EmptyState, Field, KeyValue, Modal } from '@/design-system/components'
import { Button, Input, RadioCard, SegmentedControl, Tag, Toggle } from '@/design-system/primitives'
import { AdsLink } from '../../../_frame'
import { NotRead } from '../../../_parts/states'
import { Wraps } from '../../../_parts/Wraps'
import { listOf, plural } from '../../../_today/values'
import { dayWords, money, unitsOf } from '../../../campaigns/_manager/format'
import { SHOP_WORDS } from '../../../campaigns/_manager/levels'
import { CHANGE_NEEDS_MONEY } from '../../../_shared/whole'
import { onoffWords, unitsWord, type OnOff } from './words'
import { modeWords } from '../../../campaigns/_manager/rules'
import type { BudgetRules } from '../../../campaigns/_manager/windows/RulesPart'
import { Line } from '../_room/HelperWindow'
import { faultOf, locksOf, lockWords, mayOf, PARTS, statusHeld, valueOf, type Camp, type CampDraft, type Edit, type NumField, type Part } from './camps'

const namesOf = (cs: readonly Camp[]) => (cs.length === 1 ? `“${cs[0]!.line.name}”` : plural(cs.length, 'campaign'))
const Keep = ({ why, onKeep, onClose, children }: { why: string | null; onKeep: () => void; onClose: () => void; children?: ReactNode }) => <>{children}<span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={why} onClick={onKeep}>Keep, then look and save</Button></>

/** Only the parts a person moved are changed: for many campaigns "As it is" stays the normal choice. */
export function LockWindow({ camps, draft, onKeep, onClose }: { camps: readonly Camp[]; draft: CampDraft; onKeep: (e: Edit) => void; onClose: () => void }) {
  const one = camps.length === 1 ? camps[0]! : null, now = one ? locksOf(one, draft) : null, [v, setV] = useState<Partial<Record<Part, boolean>>>({}), first = one ? draft[one.id]?.note ?? one.lock?.note ?? '' : '', [note, setNote] = useState(first)
  const moved = PARTS.filter((p) => v[p.key] !== undefined && (!now || v[p.key] !== now[p.key])), noted = note.trim() !== first.trim(), locked = one ? PARTS.some((p) => v[p.key] ?? now![p.key]) : moved.some((p) => v[p.key])
  return (
    <Modal open sheet onClose={onClose} size="md" title={<Wraps>{`Lock parts of ${namesOf(camps)}`}</Wraps>} subtitle="A locked part is yours alone." footer={<Keep why={moved.length || (noted && locked) ? null : noted ? 'A note goes with a lock' : 'Nothing is changed yet'} onKeep={() => onKeep({ locks: Object.fromEntries(moved.map((p) => [p.key, v[p.key]])), ...(noted && locked ? { note } : {}) })} onClose={onClose} />}>
      <div className="ads-col ads-gap">
        <div>{PARTS.map((p) => { const n = camps.filter((c) => c.locks[p.key]).length; return <Line key={p.key} title={p.name} sub={one ? p.says : n ? `${n} of ${camps.length} locked now` : 'None is locked now'}>{now ? <span className="ads-row tight"><Toggle checked={v[p.key] ?? now[p.key]} onChange={(on) => setV({ ...v, [p.key]: on })} aria-label={`Lock ${p.name.toLowerCase()}`} /><span className="ads-sub">{v[p.key] ?? now[p.key] ? 'Locked' : 'Open'}</span></span>
          : <SegmentedControl size="sm" ariaLabel={p.name} value={v[p.key] === undefined ? 'as' : v[p.key] ? 'lock' : 'open'} onChange={(x) => setV(({ [p.key]: _was, ...rest }) => (x === 'as' ? rest : { ...rest, [p.key]: x === 'lock' }))} options={[{ value: 'as', label: 'As it is' }, { value: 'lock', label: 'Lock' }, { value: 'open', label: 'Open' }]} />}</Line> })}</div>
        {one?.lock && lockWords(one.locks) && <p className="ads-check"><LockKeyhole size={14} aria-hidden /><span>{lockWords(one.locks)} locked by {one.lock.by ?? 'a person'}{one.lock.at ? `, ${dayWords(one.lock.at.slice(0, 10))}` : ''}{one.lock.note ? `: “${one.lock.note}”` : ''}</span></p>}
        <Field label="Note for later"><Input value={note} maxLength={280} onChange={(e) => setNote(e.target.value)} placeholder="Why did I lock it?" /></Field>
        <p className="ads-check ok"><CheckCircle2 size={14} aria-hidden /><span><b>“Min bid” hours and a stop still work.</b> They put locked bids very low and then give your old bid back. A stop also puts locked places at 0 %, and then gives your % back.</span></p>
      </div>
    </Modal>
  )
}

const NUM = {
  target: { title: 'Target ACoS', says: 'Helpers move bids towards it.', fields: [['target', 'Target ACoS', '25']] }, bids: { title: 'Bid limits', says: 'No helper goes outside. The % for a place can still make a click dearer.', fields: [['lo', 'Lowest bid', '0.05'], ['hi', 'Highest bid', '1.50']] },
  budgets: { title: 'Budget limits', says: 'No helper gives less or more a day.', fields: [['bmin', 'Lowest budget a day', '5'], ['bmax', 'Highest budget a day', '40']] }, own: { title: 'Limit for your own bids', says: 'For you and Claude only, not for the helpers. As a part of the usual price of a click.', fields: [['own', 'At most', '2']] },
} as const satisfies Record<string, { title: string; says: string; fields: ReadonlyArray<readonly [NumField, string, string]> }>
export type NumKind = keyof typeof NUM
/** "1,50" → 150 cents, of yen 1 → 1; "25" → 25; null: nothing typed; NaN: no number. Pure. */
export function typed(text: string, k: NumField, currency: string | null): number | null {
  const t = text.trim().replace(',', '.'); if (!t) return null
  const n = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN
  return k === 'target' || k === 'own' ? n : Math.round(n * unitsOf(currency ?? 'EUR'))
}
const shown = (v: number | null, k: NumField, currency: string | null): string => { const u = unitsOf(currency ?? 'EUR'); return v === null || Number.isNaN(v) ? '' : k === 'target' || k === 'own' || u === 1 ? String(v) : (v / u).toFixed(2) }
const fix = (k: NumField, currency: string | null) => (k === 'target' ? { suffix: '%' } : k === 'own' ? { suffix: '×' } : { prefix: unitsWord(currency) })
export function NumberWindow({ kind, camps, onKeep, onClose }: { kind: NumKind; camps: readonly Camp[]; onKeep: (e: Edit) => void; onClose: () => void }) {
  const d = NUM[kind], one = camps.length === 1 ? camps[0]! : null, [t, setT] = useState<Record<string, string>>(() => (one ? Object.fromEntries(d.fields.map(([k]) => [k, shown(one[k], k, one.line.currency)])) : {})), currencies = [...new Set(camps.map((c) => c.line.currency))], two = currencies.length > 1 && (kind === 'bids' || kind === 'budgets')
  const read = d.fields.map(([k]) => [k, typed(t[k] ?? '', k, currencies[0] ?? null)] as const), set = read.filter(([, v]) => v !== null), test: CampDraft = { x: Object.fromEntries(set) }, probe = { ...(one ?? camps[0]!), id: 'x', ...(one ? {} : { lo: null, hi: null, bmin: null, bmax: null }) } as Camp, bad = set.map(([k]) => faultOf(probe, k, test)).find(Boolean) ?? null
  return (
    <Modal open sheet onClose={onClose} size="sm" title={<Wraps>{`${d.title} of ${namesOf(camps)}`}</Wraps>} subtitle={d.says} footer={<><Button variant="link" onClick={() => onKeep(Object.fromEntries(d.fields.map(([k]) => [k, null])))}>Take away</Button><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={two ? 'These campaigns have different money. Pick those of one country' : bad ?? (set.length ? null : 'Type a number first')} onClick={() => onKeep(Object.fromEntries(one ? read : set))}>Keep</Button></>}>
      <div className="ads-col ads-gap">
        {two && <Banner tone="warning" title="Different money">These campaigns pay in {listOf(currencies.map((m) => m ?? 'money that is not known'))}. One number cannot mean the same in all of them.</Banner>}
        <div className={d.fields.length > 1 ? 'ads-cr-two' : undefined}>{d.fields.map(([k, label, ph], i) => <Field key={k} label={label} hint={!one && d.fields.length > 1 ? 'Empty: as it is' : undefined}><Input inputMode="decimal" data-autofocus={i === 0 || undefined} {...fix(k, currencies[0] ?? null)} placeholder={ph} value={t[k] ?? ''} aria-invalid={!!bad || undefined} onChange={(e) => setT({ ...t, [k]: e.target.value })} /></Field>)}</div>
      </div>
    </Modal>
  )
}

const STATUS: ReadonlyArray<readonly [OnOff, string, string]> = [['sleep', 'Stop with low bids', 'Best for a short stop: the ads keep what they learned'], ['pause', 'Pause', 'The ads stop. After a start they learn again for some days'], ['on', 'Start', 'The ads show again. “Nexus may change it” stays as it is'], ['archive', 'Archive', 'For good. Amazon cannot bring it back']]
export function StatusWindow({ camps, onKeep, onClose }: { camps: readonly Camp[]; onKeep: (e: Edit) => void; onClose: () => void }) {
  const ebay = camps.every((c) => c.ebay), [v, setV] = useState<OnOff>(ebay ? 'pause' : 'sleep'), mixed = !ebay && camps.some((c) => c.ebay)
  return (
    <Modal open sheet onClose={onClose} size="md" title={<Wraps>{`Stop, pause or start ${namesOf(camps)}`}</Wraps>} footer={<Keep why={statusHeld(camps)} onKeep={() => onKeep({ status: v })} onClose={onClose} />}>
      <div className="ads-col">{STATUS.filter(([k]) => !(ebay && k === 'sleep')).map(([k, title, says]) => <RadioCard key={k} name="camp-status" checked={v === k} selected={v === k} onChange={() => setV(k)} title={ebay && k === 'archive' ? 'End' : title} description={ebay && k === 'archive' ? 'For good. eBay cannot bring it back' : says} />)}
        {(ebay || (mixed && v === 'sleep')) && <p className="ads-sub">{ebay ? 'eBay has no very low bids that come back, so a short stop is a pause here.' : 'Campaigns of eBay stay as they are: they have no very low bids that come back.'}</p>}</div>
    </Modal>
  )
}

export function RulesWindow({ camps, draft, read, newHref, onKeep, onClose }: { camps: readonly Camp[]; draft: CampDraft; read: BudgetRules; newHref: string; onKeep: (e: Edit) => void; onClose: () => void }) {
  const [on, setOn] = useState<Record<string, boolean>>({}), [find, setFind] = useState(''), [seg, setSeg] = useState('all'), amazon = camps.filter((c) => !c.ebay), rules = read.rules ?? []
  const here = (c: Camp, id: string) => draft[c.id]?.rules?.[id] ?? !!c.rules?.includes(id), has = (id: string) => amazon.filter((c) => here(c, id)).length, state = (id: string) => on[id] ?? (amazon.length > 0 && has(id) === amazon.length), live = rules.filter((r) => state(r.id)).length
  const list = rules.filter((r) => `${r.name} ${r.conditionsText ?? ''}`.toLowerCase().includes(find.trim().toLowerCase()) && (seg === 'all' || (seg === 'on' ? state(r.id) || has(r.id) > 0 : r.level === seg))), moved = Object.entries(on).filter(([id, v]) => v !== (has(id) === amazon.length))
  const others = amazon.length === 1 ? amazon[0]!.helpers.filter((n) => !rules.some((r) => r.name === n)) : []
  return (
    <Modal open sheet onClose={onClose} size="lg" title={<Wraps>{`Budget rules of ${namesOf(camps)}`}</Wraps>} subtitle="A budget rule does nothing until it has a campaign." footer={<Keep why={!amazon.length ? 'Campaigns of eBay have no budget rules' : moved.length ? null : 'Nothing is changed yet'} onKeep={() => onKeep({ rules: Object.fromEntries(moved) })} onClose={onClose}><span className="ads-sub">{camps.length > 1 ? `${live} on in all of them` : `${live} of ${rules.length} on`}</span>{live > 0 && <Button variant="link" onClick={() => setOn(Object.fromEntries(rules.map((r) => [r.id, false])))}>Take all off</Button>}</Keep>}>
      <div className="ads-col ads-gap">
        <div className="ads-row"><span className="ads-grow"><Input size="sm" type="search" value={find} onChange={(e) => setFind(e.target.value)} leadingIcon={<Search size={14} />} placeholder="Search a rule or a number" aria-label="Search rules" /></span><SegmentedControl size="sm" ariaLabel="Which rules" value={seg} onChange={setSeg} options={[{ value: 'all', label: 'All' }, { value: 'on', label: 'On here' }, { value: 'AUTO', label: 'Auto' }, { value: 'PROPOSE', label: 'Ask me' }]} /></div>
        {read.error && !read.rules ? <NotRead what="The budget rules" onRetry={read.again}>{read.error}</NotRead> : !read.rules ? <p className="ads-sub" role="status">Reading the rules…</p> : <div>
          {list.map((r) => { const k = has(r.id), some = on[r.id] === undefined && k > 0 && k < amazon.length; return <Line key={r.id} title={r.name} sub={r.conditionsText ?? r.description ?? undefined}><span className="ads-row tight">{some && <span className="ads-muted">on in {k} of {amazon.length}</span>}<Tag tone={r.level === 'AUTO' ? 'positive' : r.level === 'OFF' ? 'neutral' : 'info'}>{modeWords(r.level)}</Tag><Toggle checked={state(r.id)} onChange={(x) => setOn({ ...on, [r.id]: x })} aria-label={r.name} /></span></Line> })}
          {!list.length && <EmptyState title={rules.length ? 'No rule fits' : 'No budget rule yet'} description={rules.length ? 'Search another word, or make a new rule.' : 'Make the first one: it is born Off.'} />}</div>}
        <span><Button size="sm" asChild><AdsLink href={newHref}><Plus size={13} aria-hidden /> New budget rule</AdsLink></Button></span>
        {others.length > 0 && <Disclosure summary={`${plural(others.length, 'more helper')} ${others.length === 1 ? 'works' : 'work'} in this campaign`}><p className="ads-sub">Bid, place and word rules choose their campaigns in their own window: {others.join(', ')}.</p></Disclosure>}
      </div>
    </Modal>
  )
}

/** All limits of one campaign: a press on the row, and the way to change numbers on a phone. */
export function CampaignWindow({ c, draft, held, onEdit, onLook, onOpen, onClose }: { c: Camp; draft: CampDraft; held: string | null; onEdit: (e: Edit) => void; onLook: () => void; onOpen: (w: 'lock' | 'rules' | 'status') => void; onClose: () => void }) {
  const [t, setT] = useState<Record<string, string>>({}), may = mayOf(c, draft), locks = locksOf(c, draft), why = held ?? c.held, l = c.line, changed = !!draft[c.id], bad = (['target', 'lo', 'hi', 'bmin', 'bmax', 'own'] as const).map((k) => faultOf(c, k, draft)).find(Boolean) ?? null
  const box = (k: NumField, label: string, hint?: string) => { const v = valueOf(c, k, draft), fault = faultOf(c, k, draft); return <Field key={k} label={label} hint={hint} error={fault ?? undefined}><Input size="sm" inputMode="decimal" disabled={!!why || (c.hidden && k !== 'own')} {...fix(k, l.currency)} placeholder={k === 'own' ? 'Off' : c.hidden ? '–' : 'None'} value={t[k] ?? shown(v, k, l.currency)} aria-invalid={!!fault || undefined} onChange={(e) => { setT({ ...t, [k]: e.target.value }); onEdit({ [k]: typed(e.target.value, k, l.currency) }) }} /></Field> }
  return (
    <Modal open sheet onClose={onClose} size="xl" title={<Wraps>{l.name}</Wraps>} subtitle="How far Nexus may go in this campaign." footer={<><Button variant="link" asChild><AdsLink href={c.ebay ? `/marketing/ads/ebay/campaigns/${encodeURIComponent(l.id)}` : `/marketing/ads/campaigns/${encodeURIComponent(l.id)}`}>Open the campaign</AdsLink></Button><span className="ads-grow" />{changed && <span className="ads-sub">Not saved</span>}<Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={why ?? bad ?? (changed ? null : 'Nothing is changed yet')} onClick={onLook}>Look and save…</Button></>}>
      <div className="ads-col ads-gap">
        {c.held && <Banner tone="info" title={c.held}>Your limits are kept, but nothing is changed at the shop.</Banner>}
        <div className="ads-cr-two">
          <div className="ads-cr-box">
            <section><Line title="Nexus may change it" sub={c.held ? 'Nexus only reads here' : may ? 'Helpers may work here, inside the limits' : c.low && c.may ? 'The bids are very low now. Nexus gives the old bids back first, then nothing changes any more' : 'No helper and no plan changes anything here'}><span className="ads-row tight"><span className="ads-sub">{may ? 'Yes' : 'No'}</span><Toggle checked={may} disabled={!!why} onChange={(on) => onEdit({ may: on })} aria-label="Nexus may change it" /></span></Line></section>
            {!c.ebay && <section><h4>Limits</h4>{c.hidden && <p className="say ads-muted">{CHANGE_NEEDS_MONEY}.</p>}<div className="ads-cr-two">{box('target', 'Target ACoS')}{box('own', 'Limit for your own bids', 'Times the usual price of a click. Not for helpers')}{box('lo', 'Lowest bid')}{box('hi', 'Highest bid')}{box('bmin', 'Lowest budget a day')}{box('bmax', 'Highest budget a day')}</div></section>}
            {c.ebay && <section><p className="say">Limits of eBay stand in its rules: the lowest and the highest rate.</p></section>}
          </div>
          <div className="ads-cr-box">
            {!c.ebay && <section><h4>Locked parts</h4><div>{PARTS.map((p) => <Line key={p.key} title={p.name}><span className="ads-row tight"><Toggle checked={locks[p.key]} disabled={!!why} onChange={(on) => onEdit({ locks: { [p.key]: on } })} aria-label={`Lock ${p.name.toLowerCase()}`} /><span className="ads-sub">{locks[p.key] ? 'Locked' : 'Open'}</span></span></Line>)}</div>{c.lock && lockWords(c.locks) && <p className="say ads-muted">Locked by {c.lock.by ?? 'a person'}{c.lock.at ? `, ${dayWords(c.lock.at.slice(0, 10))}` : ''}{c.lock.note ? `: “${c.lock.note}”` : ''}</p>}<span><Button size="sm" heldReason={why} onClick={() => onOpen('lock')}>Lock with a note…</Button></span></section>}
            <section><h4>Who works here</h4><p className="say">{c.helpers.length ? `${plural(c.helpers.length, 'helper')}: ${c.helpers.slice(0, 4).join(', ')}${c.helpers.length > 4 ? ` and ${c.helpers.length - 4} more` : ''}.` : 'Nobody. No helper reaches this campaign.'}</p>{!c.ebay && <span><Button size="sm" heldReason={why} onClick={() => onOpen('rules')}>Choose budget rules…</Button></span>}</section>
            <section><KeyValue columns={2} phoneColumns={2} labelCase="sentence" items={[{ label: 'Status', value: onoffWords(l) }, { label: 'At the shop', value: l.delivery ? SHOP_WORDS[l.delivery.shop] : 'Not known' }, { label: 'Budget a day', value: l.settings?.budgetCents === undefined ? '–' : l.settings.budgetCents === null ? 'None' : money(l.settings.budgetCents, l.currency) }, { label: 'Bids held low', value: c.low ? `Since ${dayWords(c.low.since.slice(0, 10))}` : 'No', ...(c.low ? { hint: `By ${c.low.by}` } : {}) }]} /><span><Button size="sm" heldReason={held ?? statusHeld([c])} onClick={() => onOpen('status')}>Stop, pause or start…</Button></span></section>
          </div>
        </div>
      </div>
    </Modal>
  )
}
