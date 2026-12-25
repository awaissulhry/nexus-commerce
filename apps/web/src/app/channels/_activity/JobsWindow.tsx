'use client'

/** All jobs that Nexus runs by itself: when each ran last, how it went, and "Run now", also for one that never ran. */
import { useMemo, useState } from 'react'
import { Play, Search } from 'lucide-react'
import { Banner, Modal } from '@/design-system/components'
import { Button, Input, Pill, Skeleton } from '@/design-system/primitives'
import { seg, send, useRead } from '../_lib/api'
import type { JobRun } from '../_lib/types'
import { agoWords, plural } from '../_lib/words'
import { jobEffect, jobName as plain } from './jobWords'
import s from '../activity/activity.module.css'

interface Runs { latest: JobRun[]; staleRunning: Array<{ jobName: string }> }
const HANGS = 2 * 3_600_000

export function JobsWindow({ open, may, onClose, onDone }: { open: boolean; may: boolean; onClose: () => void; onDone: (words: string) => void }) {
  const names = useRead<{ jobs: string[] }>(open ? '/sync-logs/cron/registry' : null)
  const runs = useRead<Runs>(open ? '/dashboard/cron-runs' : null, 15_000)
  const [q, setQ] = useState(''), [busy, setBusy] = useState<string | null>(null), [ask, setAsk] = useState<string | null>(null)
  /** A no stands under its own job: the window lies over the small message on a phone. */
  const [refused, setRefused] = useState<{ name: string; words: string } | null>(null)
  const now = new Date()
  const last = useMemo(() => new Map((runs.data?.latest ?? []).map((r) => [r.jobName, r])), [runs.data])
  const all = useMemo(() => [...new Set([...(names.data?.jobs ?? []), ...last.keys()])].map((name) => ({ name, words: plain(name), run: last.get(name), known: names.data?.jobs.includes(name) ?? false })), [names.data, last])
  const word = (r: JobRun | undefined): { words: string; tone: 'success' | 'danger' | 'info' | 'warning' | 'neutral'; rank: number } => {
    if (!r) return { words: 'Not in 30 days', tone: 'neutral', rank: 3 }
    if (r.status === 'RUNNING') return now.getTime() - Date.parse(r.startedAt) > HANGS ? { words: 'Hangs', tone: 'danger', rank: 0 } : { words: 'Running', tone: 'info', rank: 1 }
    if (r.status === 'FAILED') return { words: 'Failed', tone: 'danger', rank: 0 }
    if (r.status === 'PARTIAL') return { words: 'Partly', tone: 'warning', rank: 0 }
    if (r.status === 'NOT_CONFIGURED') return { words: 'Not in use', tone: 'neutral', rank: 3 }
    return { words: 'Done', tone: 'success', rank: 2 }
  }
  const shown = all.filter((j) => `${j.words} ${j.name}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => word(a.run).rank - word(b.run).rank || a.words.localeCompare(b.words))
  const run = async (name: string) => {
    setBusy(name); setAsk(null); setRefused(null)
    const { error } = await send('POST', `/sync-logs/cron/${seg(name)}/trigger`)
    setBusy(null); void runs.reload()
    if (error) setRefused({ name, words: error }); else onDone(`“${plain(name)}” starts now.`)
  }
  const error = names.error ?? runs.error
  return (
    <Modal open={open} onClose={onClose} size="lg" title="All jobs" subtitle={all.length ? `${plural(all.length, 'job')}. Nexus starts them by itself.` : undefined} footer={<Button onClick={onClose}>Close</Button>}>
      <Input type="search" aria-label="Find a job" placeholder="Find a job" leadingIcon={<Search size={14} aria-hidden />} value={q} onChange={(e) => setQ(e.target.value)} />
      {error && <Banner tone="danger" title="The jobs could not be read">{error}</Banner>}
      {!names.data && !error && <Skeleton height={300} />}
      <div className={s.jobs}>
        {shown.map((j) => { const w = word(j.run); return (
          <div key={j.name} className={s.job}>
            <span className={s.two}><b>{j.words}</b><small title={j.run?.errorMessage ?? j.run?.outputSummary ?? undefined}>{j.run ? [agoWords(new Date(j.run.startedAt), now), j.run.durationMs === null ? null : `took ${(j.run.durationMs / 1000).toFixed(1)} s`, j.run.errorMessage ?? j.run.outputSummary].filter(Boolean).join(' · ') : 'It did not run in the last 30 days'}</small></span>
            <Pill tone={w.tone} dot size="sm">{w.words}</Pill>
            <Button size="sm" aria-label={`Run now: ${j.words}`} heldReason={!may ? 'You do not have the right for this. Ask the owner.' : !j.known ? 'This server has no button for this job' : busy === j.name ? 'It starts…' : null} onClick={() => (jobEffect(j.name) ? setAsk(j.name) : void run(j.name))}><Play size={12} aria-hidden /> Run now</Button>
            {refused?.name === j.name && <p className={s.jobNo} role="alert">{refused.words}</p>}
            {ask === j.name && <div className={s.jobAsk} role="group" aria-label={`Run ${j.words} now?`}><span>{jobEffect(j.name)} Nexus does this by itself at its time. Do it now?</span><Button size="sm" autoFocus onClick={() => setAsk(null)}>Not now</Button><Button size="sm" variant="primary" onClick={() => void run(j.name)}>Run it now</Button></div>}
          </div>
        ) })}
        {names.data && shown.length === 0 && <p className={s.empty}>No job has this name.</p>}
      </div>
    </Modal>
  )
}
