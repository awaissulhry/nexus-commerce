'use client'

/** "Take the protection away and block…": what else the word keeps safe stands here first. Then Nexus does two steps, one after the other: the protection goes, and the block comes. */
import { useMemo, useState } from 'react'
import { Banner, Countdown, Modal, SummaryTable, Timeline, type TimelineStep } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { Swap } from '../../../_parts/Swap'
import { Wraps } from '../../../_parts/Wraps'
import { Later } from '../parts'
import { LookState, Moved, SentFoot, useLook, useSent } from '../windowParts'
import { holdFrom, holdOf, isOwn, nameOf, plural, searches, stopItem, type Row } from './rows'
import type { WasteTasks } from './useWasteTasks'
import { refusedSaid, stepsOf, type Sending } from './wasteCalls'
import type { PreviewStep } from './wasteTypes'

/** Why taking the protection away would not stop it, or null. */
export const thenHeld = (r: Row): string | null => { const t = r.w.protection?.then; return t ? holdFrom(t.reason)?.why ?? holdOf(t)!.why : null }
export function freeHeldOf(r: Row): string | null {
  if (r.w.followUp?.status === 'WAITING') return 'Its protection goes away already'
  if (r.w.state !== 'PROTECTED' || !r.w.protection?.terms.length) return 'No protected word keeps it safe'
  if (r.w.waiting) return 'It waits for your yes or no'
  const t = thenHeld(r)
  return t ? `Without the protection it stays too: ${t.replace(/^./, (x) => x.toLowerCase())}` : null
}
/** One removal for each protected word, however many rows it keeps safe; then the stop of each row. */
export function freeSending(rows: readonly Row[]): Sending[] {
  const gone = new Set<string>()
  return rows.map((r) => ({ id: r.id, items: [...r.w.protection!.terms.filter((x) => !gone.has(x.id) && gone.add(x.id)).map((x) => ({ rowId: r.id, action: 'UNPROTECT' as const, protectionId: x.id })), stopItem(r.w)] }))
}

export function FreeWindow({ rows: given, t, onClose }: { rows: Row[]; t: WasteTasks; onClose: () => void }) {
  const rows = given.filter((r) => !freeHeldOf(r)), left = given.filter(freeHeldOf), one = given.length === 1 ? given[0]! : null, sending = useMemo(() => freeSending(rows), [rows.map((r) => r.id).join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const [done, setDone] = useState<{ no: Record<string, string>; rows: Row[] } | null>(null), [busy, setBusy] = useState(false), [moved, setMoved] = useState(false), seen = useLook(done ? [] : sending), steps = seen.look?.plan.steps ?? [], terms = [...new Map(given.flatMap((r) => r.w.protection?.terms ?? []).map((x) => [x.id, x])).values()], names = terms.map((x) => `“${x.term}”`)
  const removals = steps.filter((s): s is PreviewStep & { protection: NonNullable<PreviewStep['protection']> } => s.action === 'UNPROTECT' && !!s.protection), keeps = [...new Map(removals.flatMap((s) => s.protection.alsoKeeps?.terms ?? []).map((x) => [x.text, x])).values()], many = removals.reduce((n, s) => n + (s.protection.alsoKeeps?.count ?? 0), 0)
  const goes = rows.filter((r) => { const x = sending.find((s) => s.id === r.id)!; return seen.look && stepsOf(seen.look, x).some((s) => s.action !== 'UNPROTECT' && !s.refusal) }), refused = rows.filter((r) => seen.look && !goes.includes(r)), whyNot = (r: Row) => { const no = stepsOf(seen.look!, sending.find((s) => s.id === r.id)!).find((s) => s.refusal)?.refusal; return no ? refusedSaid(no) : 'Nexus may not stop it' }
  const verb = rows.every((r) => isOwn(r.w)) && rows.length ? 'pause' : 'block', stay = one ? thenHeld(one) : null, sent = useSent(t, done?.rows.map((r) => r.id) ?? [])
  const send = async () => { if (!seen.look) return; setBusy(true); setMoved(false); const out = await t.sendSeen('free', goes, seen.look); setBusy(false); if (out.moved) { setMoved(true); seen.again() } else setDone({ rows: goes, no: Object.fromEntries(Object.entries(out.answer.rows).filter(([, v]) => !v.ok).map(([k, v]) => [k, v.words])) }) }
  if (done) {
    const act = done.rows.map((r) => t.acts[r.id]).find(Boolean), second = act?.kind === 'stop', bad = Object.values(done.no), at = act?.stopAt, what = done.rows.length === 1 ? `“${nameOf(done.rows[0]!.w)}”` : searches(done.rows.length)
    const line: TimelineStep[] = [
      { key: '1', tone: second ? 'success' : 'info', label: `The protection of ${names.join(' and ')} ${second ? 'is gone' : 'goes away'}`, detail: second || !at ? undefined : <Countdown to={at} label={(x) => `in ${x}`} doneLabel="now" /> },
      { key: '2', tone: 'info', label: `Nexus ${verb}s ${what}`, detail: second ? (at ? <Countdown to={at} label={(x) => `in ${x}`} doneLabel="on its way to Amazon" /> : 'On its way to Amazon') : 'When the first step is done, in about a minute' },
    ]
    return <Modal key="sent" open size="lg" initialFocus="dialog" onClose={onClose} title={bad.length ? 'Nothing was sent' : 'Two steps, one after the other'} subtitle={bad.length ? undefined : 'You can stop it until the second step is done. Nexus goes on when you close this.'} footer={<SentFoot sent={sent} onClose={onClose} />}>{bad.length ? <Banner tone="danger" title="Nothing was changed">{[...new Set(bad)].join('. ')}</Banner> : <Timeline label="Steps" steps={line} />}</Modal>
  }
  return (
    <Modal open size={one ? 'lg' : 'xl'} initialFocus="dialog" onClose={busy ? () => {} : onClose} title={<Wraps>{names.length ? `Take the protection of ${names.length > 2 ? plural(names.length, 'word') : names.join(' and ')} away` : 'Nothing here is protected'}</Wraps>} subtitle={<Wraps>{one ? `Then Nexus ${verb}s “${nameOf(one.w)}”.` : `Then Nexus stops ${plural(rows.length, 'row')}.`}</Wraps>}
      footer={<><Button heldReason={busy ? 'One moment…' : null} onClick={onClose}>{one ? 'Keep it safe' : 'Keep them safe'}</Button><Later>First the protection goes, then the {verb}. You can stop both.</Later><span className="ads-grow" /><Button variant="danger" heldReason={busy ? 'One moment…' : stay ?? (!rows.length ? 'Nothing here can be stopped' : seen.error ? 'What this does could not be read' : seen.reading ? 'Nexus reads what this does…' : goes.length ? null : one ? whyNot(one) : 'Nothing here can be stopped')} onClick={() => void send()}><Swap now={busy ? 'Sending…' : `Take away and ${verb}`} all={['Sending…', `Take away and ${verb}`]} /></Button></>}>
      <div className="ads-col ads-gap">
        <Moved on={moved} />
        {stay && <Banner tone="info" title="This would not stop it">{stay}. Keep the word safe, and look again later.</Banner>}
        {one && !stay && left.length > 0 && <Banner tone="info" title="It cannot be stopped now">{freeHeldOf(one)}.</Banner>}
        {rows.length > 0 && (seen.error || seen.reading ? <LookState x={seen} /> : <>
          <Banner tone={many ? 'warning' : 'info'} title={many ? `${names.length === 1 ? `${names[0]} also keeps` : 'These words also keep'} ${plural(many, 'other search', 'other searches')} safe` : `${names.length === 1 ? `${names[0]} keeps` : 'These words keep'} nothing else safe`}>{many ? 'Without it, a rule may ask you to block them too.' : 'So nothing else changes when it goes.'}</Banner>
          {keeps.length > 0 && <SummaryTable label="Also safe now" density="roomy" stackOnPhone columns={['Search', 'Where', 'Without the protection']} widths={['46%', '20%', '34%']} align={[undefined, undefined, 'left']} rows={keeps.slice(0, 12).map((x) => ({ id: x.text, cells: [<b key="q" className="ads-h-wrap">{x.text}</b>, plural(x.places, 'ad group'), x.wasting ? <Tag key="t" tone="warning">Would be waste</Tag> : 'It is no waste now'] }))} />}
          {many > Math.min(12, keeps.length) && keeps.length > 0 && <p className="ads-sub">and {many - Math.min(12, keeps.length)} more</p>}
        </>)}
        {!one && <SummaryTable label="What stops" density="roomy" stackOnPhone columns={['What', 'Safe by', 'After']} widths={['40%', '26%', '34%']} align={[undefined, undefined, 'left']} rows={[...given.map((r) => { const no = freeHeldOf(r) ?? (refused.includes(r) ? whyNot(r) : null); return { id: r.id, ...(no ? { tone: 'muted' as const } : {}), cells: [<span key="q" className="ads-two-line ads-h-long"><b>{nameOf(r.w)}</b><em>{r.w.campaign.name}</em></span>, <span key="s" className="ads-h-wrap">{r.w.protection?.terms.map((x) => `“${x.term}”`).join(', ') || '–'}</span>, no ? <span key="w" className="ads-two-line ads-h-long"><b>Left out</b><em>{no}</em></span> : <b key="w">{isOwn(r.w) ? 'Paused, always' : 'Blocked'}</b>] } })]} />}
        <p className="ads-sub">A protected word holds for every rule, the Brain and Claude. If you are not sure, keep it.</p>
      </div>
    </Modal>
  )
}
