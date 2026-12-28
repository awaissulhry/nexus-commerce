'use client'

/**
 * The first thing on the page: which goals and plans work without asking, and the buttons that end it. "Off" and "Ask me" are saved at
 * once. Nothing at Amazon changes by them.
 */
import { useState } from 'react'
import { Bot, CheckCircle2, CircleStop } from 'lucide-react'
import type { AdsGoalsAnswer } from '@nexus/shared/ads-goals'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox, Tag } from '@/design-system/primitives'
import { IconTile } from '../../_insight/parts'
import { Card } from '../../_parts/Card'
import { Table } from '../../_parts/Table'
import { plural } from '../../_today/values'
import { count, whenCap } from '../../campaigns/_manager/format'
import { NewsLine } from '../../rules-automation/_searches/parts'
import { DidWindow } from './Did'
import { accountSays, doingOf, workingOf, type Working as Row } from './goalWords'
import type { GoalActs } from './useGoalActs'

export function Working({ a, t, held, heldBack, onOpen }: { a: AdsGoalsAnswer; t: GoalActs; held: string | null; /** Why nothing can be taken back by this person. */ heldBack: string | null; onOpen: (id: string, tab?: string) => void }) {
  const rows = workingOf(a), alone = rows.filter((r) => r.state === 'alone').length, wait = held ?? (t.busy ? 'One moment…' : null), [all, setAll] = useState(false), [did, setDid] = useState<Row | null>(null), says = accountSays(a.account)
  const off = (list: readonly Row[]) => void t.step(list.map(doingOf), () => 'OFF'), ask = (r: Row) => void t.step([doingOf(r)], () => 'ASK')
  return (
    <Card title={<span className="ads-row tight ads-nowrap"><IconTile tone={rows.length ? 'warning' : 'success'}>{rows.length ? <Bot size={16} aria-hidden /> : <CheckCircle2 size={16} aria-hidden />}</IconTile>{alone ? `${plural(alone, 'thing')} ${alone === 1 ? 'works' : 'work'} alone now` : rows.length ? 'A goal is off, and its rules go on' : 'No goal works alone now'}</span>}
      sub={rows.length ? 'It does not ask you first. It stays inside your limits. You can end each one here, at once.' : 'Each goal asks you before it changes a bid, a budget or a word.'}
      right={rows.length > 1 ? <Button variant="danger" heldReason={wait} onClick={() => setAll(true)}><CircleStop size={14} aria-hidden /> Switch off…</Button> : undefined}>
      <NewsLine t={t} />
      {alone > 0 && says && <Banner tone="info" title={says} />}
      {rows.length > 0 && <Table narrow label="What works without asking" columns={['What', 'It does this', '7 days', 'State', '']} widths={['24%', '30%', '10%', '12%', '24%']} align={[undefined, undefined, 'right', undefined, 'right']} rows={rows.map((r) => { const act = t.acts[r.id]; return { id: r.id, cells: [
        <span key="n" className="ads-two-line ads-i-long"><b>{r.goal ? <Button size="sm" variant="link" inline wrap onClick={() => onOpen(r.goal!.id)}>{r.name}</Button> : r.name}</b><em>{r.kind === 'plan' ? 'A plan without a goal' : r.kind === 'rule' ? (r.goal ? `A rule of “${r.goal.name}”` : 'A rule of a goal that is gone') : 'A goal'}{r.lastLookAt ? `, last look ${whenCap(r.lastLookAt)}` : ''}</em></span>,
        `It ${r.does}.`, <Button key="d" size="sm" variant="link" inline onClick={() => (r.kind === 'goal' ? onOpen(r.ref, 'did') : setDid(r))}>{r.changes7d === null ? 'What it did' : plural(r.changes7d, 'change')}</Button>,
        <Tag key="s" tone={act?.busy ? 'info' : 'warning'}>{act?.busy ? act.words : r.state === 'alone' ? 'Alone' : 'Still on'}</Tag>,
        <span key="b" className="ads-row tight ads-i-end"><Button size="sm" variant="danger-outline" heldReason={wait} onClick={() => off([r])}>Off</Button>{r.state === 'alone' && <Button size="sm" heldReason={wait} onClick={() => ask(r)}>Ask me</Button>}</span>] } })} />}
      {all && <SwitchOff rows={rows} onClose={() => setAll(false)} onOff={(list) => { setAll(false); off(list) }} />}
      {did && <DidWindow name={did.name} by={did.by} held={heldBack} onClose={() => setDid(null)} />}
    </Card>
  )
}
function SwitchOff({ rows, onOff, onClose }: { rows: readonly Row[]; onOff: (list: Row[]) => void; onClose: () => void }) {
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set()), list = rows.filter((r) => !keep.has(r.id))
  return (
    <Modal open size="md" initialFocus="dialog" onClose={onClose} title="Switch them off?" subtitle="They stop at once. Bids, budgets and words at Amazon stay as they are." footer={<><Button onClick={onClose}>Keep them on</Button><span className="ads-grow" /><Button variant="danger" heldReason={list.length ? null : 'Tick one first'} onClick={() => onOff(list)}><CircleStop size={13} aria-hidden /> Switch off {count(list.length)}</Button></>}>
      <div className="ads-col ads-gap">{rows.map((r) => <Checkbox key={r.id} checked={!keep.has(r.id)} onChange={(e) => setKeep((s) => { const n = new Set(s); if (e.target.checked) n.delete(r.id); else n.add(r.id); return n })} label={`${r.name}: ${r.does}`} />)}<p className="ads-sub">You can set each one on “Ask me” again at any time.</p></div>
    </Modal>
  )
}
