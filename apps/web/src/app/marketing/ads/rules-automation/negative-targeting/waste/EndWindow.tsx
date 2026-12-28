'use client'

/** Takes stops back: a keyword goes on again, a block opens, or a block that Amazon never had leaves Nexus. One row or many, one press, and the seconds to stop it. */
import { useMemo, useState } from 'react'
import { LockOpen, Play, Trash2 } from 'lucide-react'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { Swap } from '../../../_parts/Swap'
import { Wraps } from '../../../_parts/Wraps'
import { waitWords } from '../../../_parts/stopTime'
import type { RowSaid } from '../../_searches/useActs'
import { Later } from '../parts'
import { LookState, Moved, SentFoot, SentLine, useLook, useSent } from '../windowParts'
import { cash, plural } from './rows'
import { endHeld, endItem, endKind, howSaid, isBlock, stopName, stopperOf, stopState, type StoppedItem } from './stopped'
import type { WasteTasks } from './useWasteTasks'
import { MOST } from './wasteApi'
import { refusedSaid, stepsOf, type Sending } from './wasteCalls'

const VERB = { on: 'Switch on', unblock: 'Unblock', clean: 'Remove in Nexus' } as const, ICON = { on: Play, unblock: LockOpen, clean: Trash2 } as const, AFTER = { on: 'Runs again, with its old bid', unblock: 'Your ad can show again', clean: 'Gone from the list' } as const
export function EndWindow({ rows: given, t, onClose }: { rows: StoppedItem[]; t: WasteTasks; onClose: () => void }) {
  const rows = given.filter((r) => !endHeld(r.s)).slice(0, MOST), left = given.filter((r) => endHeld(r.s)), one = given.length === 1 ? given[0]! : null, s = one?.s, kinds = new Set(rows.map((r) => endKind(r.s))), k = kinds.size === 1 ? [...kinds][0]! : given[0] ? endKind(given[0].s) : 'unblock', saved = [...kinds].every((x) => x === 'clean')
  const sending = useMemo((): Sending[] => rows.map((r) => ({ id: r.id, items: [endItem(r.s)] })), [rows.map((r) => r.id).join()]), [done, setDone] = useState<{ rows: StoppedItem[]; said: Record<string, RowSaid> } | null>(null), [busy, setBusy] = useState(false), [moved, setMoved] = useState(false) // eslint-disable-line react-hooks/exhaustive-deps
  const seen = useLook(done ? [] : sending), refused = (r: StoppedItem) => { const x = sending.find((y) => y.id === r.id); return seen.look && x ? stepsOf(seen.look, x)[0]?.refusal ?? null : null }, go = rows.filter((r) => !refused(r)), sent = useSent(t, done?.rows.map((r) => r.id) ?? []), Icon = ICON[k]
  const send = async () => { if (!seen.look) return; setBusy(true); setMoved(false); const out = await t.sendSeen(k === 'clean' ? 'clean' : k, go, seen.look); setBusy(false); if (out.moved) { setMoved(true); seen.again() } else setDone({ rows: go, said: out.answer.rows }) }
  const name = one ? `“${stopName(one.s)}”` : '', went = done?.rows.filter((r) => done.said[r.id]?.ok) ?? [], no = one ? endHeld(one.s) ?? (refused(one) ? refusedSaid(refused(one)!) : null) : null
  const line = (r: StoppedItem) => { const f = refused(r), out = done?.said[r.id], x = endHeld(r.s) ?? (f ? refusedSaid(f) : null); return { id: r.id, ...(x ? { tone: 'muted' as const } : {}), cells: [<span key="q" className="ads-two-line ads-h-long"><b>{stopName(r.s)}</b><em>{r.s.campaign.name}</em></span>, stopState(r).word, <span key="a" className="ads-two-line ads-h-long">{x ? <><b>Left out</b><em>{x}</em></> : <><b>{AFTER[endKind(r.s)]}</b>{out && !out.ok && <em>Not sent: {out.words}</em>}</>}</span>] } }
  if (done) return (
    <Modal key="sent" open size="lg" initialFocus="dialog" onClose={onClose} title={<Wraps>{!went.length ? 'Nothing was sent' : one ? `${name} ${k === 'on' ? 'goes on again' : k === 'clean' ? 'is removed' : 'opens again'}` : `${went.length} ${k === 'on' ? 'go on again' : k === 'clean' ? 'are removed' : 'open again'}`}</Wraps>} subtitle={went.length ? <SentLine at={sent.at} saved={saved} /> : undefined} footer={<SentFoot sent={sent} onClose={onClose} />}>
      <SummaryTable label="What was sent" density="roomy" stackOnPhone columns={['What', 'Before', 'After']} widths={['42%', '22%', '36%']} align={[undefined, undefined, 'left']} rows={done.rows.map(line)} />
    </Modal>
  )
  return (
    <Modal open size="lg" initialFocus="dialog" onClose={busy ? () => {} : onClose} title={<Wraps>{one ? (k === 'on' ? `Switch ${name} on` : k === 'clean' ? `Remove ${name} in Nexus` : `Unblock ${name}`) : `${VERB[k]} ${rows.length}`}</Wraps>} subtitle={<Wraps>{one ? one.s.campaign.name : 'One press for all of them, and one stop.'}</Wraps>}
      footer={<><Button heldReason={busy ? 'One moment…' : null} onClick={onClose}>Cancel</Button>{!saved && <Later>You can stop it for {waitWords()}</Later>}<span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : no ?? (seen.error ? 'What this does could not be read' : seen.reading ? 'Nexus reads what this does…' : go.length ? null : 'None of these can go now')} onClick={() => void send()}><Swap icon={<Icon size={14} aria-hidden />} now={busy ? 'Sending…' : `${VERB[k]}${one ? '' : ` ${go.length}`}`} all={['Sending…', `${VERB[k]}${one ? '' : ` ${rows.length}`}`]} /></Button></>}>
      <div className="ads-col ads-gap">
        <Moved on={moved} />{seen.error && <LookState x={seen} />}
        {no && <Banner tone="warning" title="Not possible now">{no}.</Banner>}
        {s ? <SummaryTable label="Change" density="roomy" stackOnPhone columns={['What', 'Now', 'After']} widths={['34%', '30%', '36%']} align={[undefined, undefined, 'left']} rows={k === 'on' ? [{ id: 'a', cells: [<b key="b">The keyword</b>, stopState(one!).word, <b key="n">{AFTER.on}</b>] }, { id: 'b', cells: [<b key="b">Rules, plans, the Brain</b>, s.keptPaused ? 'May not switch it on' : 'May switch it on', 'May change it again'] }] : k === 'clean' ? [{ id: 'a', cells: [<b key="b">The block in Nexus</b>, 'In the list, stops nothing', <b key="n">{AFTER.clean}</b>] }, { id: 'b', cells: [<b key="b">Amazon</b>, 'Never had it', 'Nothing changes'] }] : [{ id: 'a', cells: [<b key="b">Your ad for this search</b>, s.state === 'NEGATED' ? 'Does not show' : 'Shows already', <b key="n">{AFTER.unblock}</b>] }, { id: 'b', cells: [<b key="b">The block</b>, `${howSaid(s).a}, ${howSaid(s).b}${stopperOf(s) === 'Not known' ? '' : `, by ${stopperOf(s).replace(/^(A rule|The Brain|You)$/, (w) => w.toLowerCase().replace('brain', 'Brain'))}`}`, 'Gone'] }]} />
          : <SummaryTable label="Changes" density="roomy" stackOnPhone columns={['What', 'Now', 'After']} widths={['42%', '22%', '36%']} align={[undefined, undefined, 'left']} rows={[...rows, ...left].map(line)} />}
        {k === 'on' ? <Banner tone="warning" title={typeof s?.spendBeforeCents === 'number' ? `Before the stop it cost ${cash(s, s.spendBeforeCents)} in 30 days` : 'They cost money again'}>If {one ? 'it wastes' : 'one wastes'} money again, it comes back on the list “Wasting”.</Banner>
          : k === 'clean' ? <Banner tone="info" title={`Your ad shows for ${one ? 'this search' : 'these searches'} now`}>If you still want to stop {one ? 'it' : 'them'}, block {one ? 'it' : 'them'} again on the list “Wasting”.</Banner>
            : <Banner tone="info" title="Amazon deletes a block for good">If you change your mind, Nexus makes a new one. That is one click.</Banner>}
        {given.length > MOST && <p className="ads-sub">At most {MOST} in one go. {plural(given.length - left.length - rows.length, 'more row')} can go after this.</p>}
        {!one && rows.some((r) => isBlock(r.s)) && kinds.size > 1 && <p className="ads-sub"><Tag>Mixed</Tag> The ones that Amazon never had only leave Nexus.</p>}
      </div>
    </Modal>
  )
}
