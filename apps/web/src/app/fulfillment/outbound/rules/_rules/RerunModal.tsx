'use client'

/**
 * Outbound › Shipping rules › Re-run on open shipments (`?rerun=1`), a centred modal:
 *
 *   Reads     what the rules of today would change on the open shipments: how many were looked at, how many stay, how many are left alone
 *   List      one row per shipment that would change: tick · order · from → to · why. An order that a person must look at first says why and
 *             starts without its tick; the box over the list leaves it out as well (`_lib/askFirst.ts`)
 *   Foot      Cancel · Change n shipments. It writes only the ticked ones, each only while it is what the window shows. One that moved
 *             meanwhile stays as it is and is named with the reason.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Banner, EmptyState, Modal } from '@/design-system/components'
import { Button, Checkbox, Skeleton } from '@/design-system/primitives'
import { ListChecks } from 'lucide-react'
import { AskWords } from '../../_ui/AskLine'
import { ticksAfterPress } from '../../_lib/askFirst'
import { applyRerun, readRerun } from './rulesApi'
import {
  RERUN_WORDS, firstTicks, rerunBody, rerunButton, rerunChanges, rerunDone, rerunKey, rerunLeft, rerunProblem, rerunSummary, rerunWhere, rerunWhy,
  type RerunPreview, type RerunRow,
} from './rerunModel'
import type { Notice } from './rulesModel'
import s from './rules.module.css'

export function RerunRows({ rows, ticked, onTick, held }: { rows: readonly RerunRow[]; ticked: ReadonlySet<string>; onTick: (next: Set<string>) => void; held: boolean }) {
  const all = rows.length > 0 && rows.every((r) => ticked.has(r.shipmentId))
  const press = (id: string, on: boolean) => { if (held) return; const next = new Set(ticked); if (on) next.add(id); else next.delete(id); onTick(next) }
  const head = () => {
    if (held) return
    const every = new Set(rows.map((r) => r.shipmentId))
    onTick(all ? new Set() : ticksAfterPress(rows.map((r) => ({ id: r.shipmentId, askFirst: r.askFirst })), ticked, every, true) ?? every)
  }
  return (
    <div className={s.rerun}>
      <div className={s.rerunHead}><Checkbox label={`${ticked.size} of ${rows.length} ticked`} checked={all} ref={(el) => { if (el) el.indeterminate = !all && ticked.size > 0 }} onChange={head} /></div>
      <ul className={s.rerunList}>
        {rows.map((r) => (
          <li key={r.shipmentId}>
            <Checkbox label={<b>{r.orderRef}</b>} checked={ticked.has(r.shipmentId)} onChange={(e) => press(r.shipmentId, e.target.checked)} />
            <span className={s.rerunWhere}>{rerunWhere(r)}</span>
            <dl className={s.rerunWhat}>
              {rerunChanges(r).map((c) => <div key={c.label}><dt>{c.label}</dt><dd>{c.from} <span aria-hidden>→</span><span className="nds-vh"> becomes </span> <b>{c.to}</b></dd></div>)}
            </dl>
            <p className={s.p}>{rerunWhy(r)}</p>
            {r.askFirst && <AskWords why={r.askFirst} />}
          </li>
        ))}
      </ul>
    </div>
  )
}

type Read = { data: RerunPreview } | { error: string } | null

export function RerunModal({ onClose, onDone }: { onClose: () => void; onDone: (notice: Notice) => void }) {
  const [read, setRead] = useState<Read>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState<{ title: string; words: string } | null>(null)
  const [left, setLeft] = useState<{ changed: number; rows: ReturnType<typeof rerunLeft> } | null>(null)

  const inflight = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    inflight.current?.abort()
    const c = inflight.current = new AbortController()
    setRead(null); setProblem(null); setLeft(null)
    try {
      const a = await readRerun(c.signal)
      if (c.signal.aborted) return
      if (!a.ok || !a.body) { setRead({ error: rerunProblem(a.status, a.body) }); return }
      setTicked(firstTicks(a.body.rows))
      setRead({ data: a.body })
    } catch { /* The window closed, or a newer read runs. */ }
  }, [])
  useEffect(() => { void load(); return () => inflight.current?.abort() }, [load])

  const data = read && 'data' in read ? read.data : null
  const change = async () => {
    if (!data || working || ticked.size === 0) return
    setWorking(true); setProblem(null)
    try {
      const a = await applyRerun(rerunKey(data.rows, ticked), rerunBody(data.rows, ticked))
      if (a.status === null || a.status >= 500) { await load(); setProblem({ title: RERUN_WORDS.unsure.title, words: RERUN_WORDS.unsure.description }); return }
      if (!a.ok || !a.body) { setProblem({ title: 'Nothing was changed', words: rerunProblem(a.status, a.body) }); return }
      if (a.body.skipped.length === 0) onDone(rerunDone(a.body.changed.length))
      else setLeft({ changed: a.body.changed.length, rows: rerunLeft(data.rows, a.body) })
    } finally { setWorking(false) }
  }

  const rows = data?.rows ?? []
  return (
    <Modal
      open size="lg" sheet onClose={onClose} title={RERUN_WORDS.title} subtitle={left ? undefined : RERUN_WORDS.subtitle} busy={working}
      closeHeld={working ? 'This window can close once Nexus answers.' : null}
      footer={left ? (
        <>
          <Button onClick={() => void load()}>Look again</Button>
          <Button variant="primary" onClick={() => onDone(rerunDone(left.changed))}>Done</Button>
        </>
      ) : (
        <>
          <Button onClick={onClose} heldReason={working ? 'Working…' : null}>Cancel</Button>
          <Button variant="primary" onClick={() => void change()} heldReason={working ? 'Working…' : !data ? 'The open shipments are not read yet.' : rows.length === 0 ? 'Nothing would change.' : ticked.size === 0 ? 'Tick a shipment first.' : null}>{rerunButton(ticked.size)}</Button>
        </>
      )}
    >
      <div className={s.form} data-rules-rerun="">
        {problem && <Banner tone="danger" title={problem.title}>{problem.words}</Banner>}
        {read && 'error' in read && <Banner tone="danger" title={RERUN_WORDS.readFailed} action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{read.error}</Banner>}
        {!read && <div role="status" aria-label="Reading the open shipments"><Skeleton height={36} /><div className={s.line}><Skeleton height={180} radius={12} /></div></div>}
        {left ? (
          <Banner tone="warning" title={`${left.changed} changed, ${left.rows.length} left as ${left.rows.length === 1 ? 'it is' : 'they are'}`}>
            <ul className={s.trace}>{left.rows.map((x) => <li key={x.id}><b>{x.ref}</b><span>{x.reason}</span></li>)}</ul>
          </Banner>
        ) : data && (
          <>
            <div>{[...rerunSummary(data), RERUN_WORDS.never].map((words) => <p key={words} className={s.p}>{words}</p>)}</div>
            {rows.length === 0
              ? <EmptyState icon={<ListChecks size={20} aria-hidden />} title="Every open shipment fits the rules" description="Change a rule first, or wait for new shipments." />
              : <RerunRows rows={rows} ticked={ticked} onTick={setTicked} held={working} />}
          </>
        )}
      </div>
    </Modal>
  )
}
