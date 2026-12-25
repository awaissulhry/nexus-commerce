'use client'

/** AI › Agents: helpers that look at something by a plan and make proposals. They change nothing by themselves; a person says Yes on Approvals. */
import { useMemo, useState } from 'react'
import { Play } from 'lucide-react'
import { EmptyState } from '@/design-system/components'
import { Button, Pill, Skeleton, Toggle } from '@/design-system/primitives'
import { ApprovalsWaiting } from '@/app/fleet/_shared/ApprovalsWaiting'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { seg, send, useRead } from '../../channels/_lib/api'
import { agoWords, plural } from '../../channels/_lib/words'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { Line, Lines, partStyles as p } from '../_parts/Lines'
import { runState, startWords, usd, type AgentRow, type RunRow } from './aiModel'
import { NotRead } from './parts'
import c from './ai.module.css'

export function Agents() {
  const list = useRead<{ agents: AgentRow[] }>('/agent/agents', 60_000), runs = useRead<{ rows: RunRow[] }>('/agent/runs?limit=15', 60_000), { done, failed } = useUndo(false), [busy, setBusy] = useState<string | null>(null), now = new Date()
  const agents = list.data?.agents ?? null, nameOf = useMemo(() => new Map((agents ?? []).map((one) => [one.key, one.name])), [agents])
  const flip = async (one: AgentRow) => {
    list.set((old) => ({ agents: old.agents.map((x) => (x.key === one.key ? { ...x, enabled: !one.enabled } : x)) }))
    const { data, error } = await send<{ agents?: AgentRow[] }>('PUT', `/agent/agents/${seg(one.key)}`, { enabled: !one.enabled })
    if (data?.agents) { const all = data.agents; list.set(() => ({ agents: all })) } else void list.reload()
    if (error) failed(error); else done(one.enabled ? `${one.name} works no more by its plan.` : `${one.name} works by its plan.`)
  }
  const run = async (one: AgentRow) => {
    setBusy(one.key)
    const { data, error } = await send<{ ok?: boolean; error?: string }>('POST', `/agent/agents/${seg(one.key)}/run`, { maxItems: 5 })
    setBusy(null); void list.reload(); void runs.reload()
    if (error || !data?.ok) failed(error ?? data?.error ?? 'It did not work. Try again.'); else done(`${one.name} is done. Its proposals stand on Approvals.`)
  }
  const columns = useMemo<PlainColumn<RunRow>[]>(() => [
    { id: 'agent', head: 'Agent', grow: 1.2, min: 180, phone: 'title', by: (r) => nameOf.get(r.agentKey) ?? r.agentKey, draw: (r) => <b>{nameOf.get(r.agentKey) ?? r.agentKey}</b> },
    { id: 'when', head: 'When', width: 140, first: 'desc', by: (r) => r.createdAt, draw: (r) => agoWords(new Date(r.createdAt), new Date()) },
    { id: 'how', head: 'Started', width: 130, by: (r) => startWords(r.trigger), draw: (r) => startWords(r.trigger) },
    { id: 'state', head: 'Result', width: 140, phone: 'aside', by: (r) => runState(r.status, r.ok).label, draw: (r) => { const state = runState(r.status, r.ok); return <Pill size="sm" dot tone={state.tone}>{state.label}</Pill> } },
    { id: 'why', head: 'What it said', grow: 1.4, min: 160, by: (r) => r.errorMessage, draw: (r) => (r.errorMessage ? <span className={p.bad} title={r.errorMessage}>{r.errorMessage}</span> : <span className={p.quiet}>—</span>) },
    { id: 'cost', head: 'Cost', width: 110, number: true, by: (r) => Number(r.costUSD ?? 0), draw: (r) => usd(Number(r.costUSD ?? 0)) },
  ], [nameOf])
  return (
    <div id="set-agents" className={c.stack}>
      <ApprovalsWaiting id="agent-approvals" heading="Agent approvals" />
      <section className={c.part} aria-label="Agents"><h3>Agents <small className={p.count}>They only propose. A person says Yes.</small></h3>
        <NotRead what="The agents" read={list} />
        {!agents && !list.error && <Skeleton height={120} />}
        {agents?.length === 0 && <EmptyState title="No agent here" />}
        {!!agents?.length && <Lines label="Agents">{agents.map((one) => { const state = one.lastRun && runState(one.lastRun.status, one.lastRun.ok); return (
          <Line key={one.key} name={one.name} sub={one.description} facts={<>
            <span>{one.schedule ?? 'Without a plan'}</span>
            {one.lastRun && state ? <><Pill size="sm" dot tone={state.tone}>{state.label}</Pill><span>{agoWords(new Date(one.lastRun.at), now)}{one.lastRun.summary ? `: ${one.lastRun.summary}` : ''}</span></> : <span>Never worked yet</span>}
            {one.pendingCount > 0 && <a className={c.link} href="#agent-approvals">{plural(one.pendingCount, 'proposal')} for you</a>}
          </>}>
            <Button size="sm" heldReason={busy ? (busy === one.key ? 'It works now.' : 'One at a time.') : null} onClick={() => void run(one)}><Play size={13} aria-hidden /> <SteadyWords now={busy === one.key ? 'Works…' : 'Start now'} all={['Works…', 'Start now']} /></Button>
            <Toggle size="sm" checked={one.enabled} aria-label={`${one.name} works by its plan`} onChange={() => void flip(one)} />
          </Line>
        ) })}</Lines>}
      </section>
      <section className={c.part} aria-label="What they did"><h3>What they did</h3>
        <PlainList label="What the agents did" noun={['time', 'times']} rows={runs.error && !runs.data ? [] : runs.data?.rows ?? null} rowId={(r) => r.id} columns={columns} oneLine empty={runs.error ? <EmptyState title="This could not be read" description={runs.error} /> : <EmptyState title="No agent worked yet" />} />
      </section>
    </div>
  )
}
