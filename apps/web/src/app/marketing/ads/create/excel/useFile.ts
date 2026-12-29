'use client'

/**
 * A changed file of Amazon, from the upload to the way back. The file is a job of the server: its number stands in the address,
 * so a page opened again goes on where it was, and an answer that was lost is asked for, never sent twice.
 *
 *   start → reading → look → sending → done      a file of before is opened with `job=<id>` and begins where the job is
 *   look      what each line does; the plan has a token, and a send with an old one is refused and looked at again
 *   sending   "Send now" is one press (`_parts/press.ts`): all lines wait 20 seconds and are stopped together. "Wait 5 minutes"
 *             is the longer time of the server, stopped by its lines
 *   done      the server says for each line if it waits, arrived, was refused, was stopped or went back
 */
import { askedBack } from '../../_shared/askedBack'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { newPress, sendPress, stopPress, stopRefused, STOPPED_WORDS, type PressStop } from '../../_parts/press'
import { backSaid, fileSays, MOST_LINES, tooMuch, type Breach, type JobStatus, type Moved, type SentRow, type WireJob, type WireLook, type Yes } from './look'
import { plainWords } from '../../_shared/serverWords'

export type When = '20' | '5'
export interface Held { rowIndex: number; label: string; message: string }
/** What one send answered, kept while the page is open: which lines stayed here, and why. */
export interface Sent { /** `currency`: the money of the line, known from the look. */ stayed: Array<Held & { currency?: string }>; needsYes: Held[]; skipped: number }
export interface Done { job: WireJob; money: Record<number, string>; rows: SentRow[]; failed: SentRow[]; waiting: Array<{ outboundQueueId: string; stopUntil: string }> }
export interface SendAsk { moved: Moved; yes: Yes; when: When; /** The person said yes to "This is a lot". */ lot?: boolean; /** Only these lines, past limits of one's own. */ anyway?: readonly number[]; /** How many changes it is, for the second question. */ n?: number }
export type Phase =
  | { at: 'start'; words?: string }
  | { at: 'opening'; id: string }
  | { at: 'reading'; id: string | null; name: string; since: number; lines: number }
  | { at: 'look'; id: string; name: string; look: WireLook; note: string | null; words?: string }
  | { at: 'sending'; id: string; name: string; pressId: string | null; since: number }
  | { at: 'done'; id: string; done: Done; sent: Sent | null; words?: string }
  | { at: 'lost'; id: string; words: string }

const at = (path: string) => `${getBackendUrl()}/api/advertising/${path}`
type Json = Record<string, unknown>
async function ask<T = Json>(path: string, body?: unknown): Promise<{ ok: boolean; status: number; body: T | null }> {
  const r = await fetch(at(path), body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { ok: r.ok, status: r.status, body: (await r.json().catch(() => null)) as T | null }
}
const wordsOf = (b: unknown, status: number): string => { const j = b as { message?: unknown; error?: unknown } | null, w = typeof j?.message === 'string' ? j.message : typeof j?.error === 'string' ? j.error : ''; return w || `The server answered ${status}` }
const NOT_THERE = 'Your press did not arrive at Nexus, so nothing was sent. Look, and press again.'
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms))
type JobAnswer = { job: WireJob; counts: Record<string, number>; rows: SentRow[]; waiting: Done['waiting']; money: Record<number, string> }
const job = (id: string, q: string) => ask<JobAnswer>(`bulk/import/${encodeURIComponent(id)}?${q}`)

/** `wanted`: the job of the address. `onJob` writes it there (null: none). */
export function useFile(wanted: string | null, onJob: (id: string | null) => void, onChanged: () => void) {
  const [phase, setPhase] = useState<Phase>(wanted ? { at: 'opening', id: wanted } : { at: 'start' }), [lot, setLot] = useState<{ why: string[]; ask: SendAsk } | null>(null), [busy, setBusy] = useState<null | 'back' | 'stop' | 'look'>(null)
  // The round of now: when another file is opened, an older answer is dropped.
  const turn = useRef(0), now = useRef(phase); now.current = phase
  const changed = useRef(onChanged); changed.current = onChanged

  const look = useCallback(async (id: string, words?: string, mine = turn.current) => {
    const [head, plan] = await Promise.all([job(id, 'limit=1'), ask<WireLook>(`bulk/import/${encodeURIComponent(id)}/preview?limit=${MOST_LINES}`, {})])
    if (mine !== turn.current) return
    if (!plan.ok || !plan.body) { setPhase({ at: 'start', words: wordsOf(plan.body, plan.status) }); return }
    setPhase({ at: 'look', id, name: head.body?.job.filename ?? 'The file', look: plan.body, note: head.body?.job.errorSummary ?? null, ...(words ? { words } : {}) })
  }, [])

  const readDone = useCallback(async (id: string): Promise<Done | null> => {
    const [went, bad] = await Promise.all([job(id, `status=SUCCESS&limit=${MOST_LINES}`), job(id, 'status=FAILED&limit=500')])
    return went.ok && went.body ? { job: went.body.job, rows: went.body.rows, waiting: went.body.waiting, money: { ...bad.body?.money, ...went.body.money }, failed: bad.body?.rows ?? [] } : null
  }, [])

  /** Goes on where the job of the server is; while it is read or sent, it is asked again each second. */
  const follow = useCallback(async (id: string, sent: Sent | null = null, mine = turn.current, /** Said when the file is still not sent. */ notSent?: string) => {
    // Read to its end, and looked at: the list of the files says so too, with how many changes it has.
    const wasRead = () => { if (reading) changed.current() }
    let reading = false
    for (let i = 0, lost = 0; mine === turn.current; i++) {
      reading ||= now.current.at === 'reading'
      const a = await job(id, 'limit=1').catch(() => null)
      if (mine !== turn.current) return
      if (!a || a.status >= 500) { if (++lost > 5) { setPhase({ at: 'lost', id, words: 'Nexus does not answer' }); return } await nap(1500); continue }
      if (!a.ok || !a.body) { setPhase({ at: 'start', words: a.status === 404 ? 'This file is not there any more, or it belongs to another business' : wordsOf(a.body, a.status) }); return }
      lost = 0
      const j = a.body.job, status = j.status as JobStatus, name = j.filename ?? 'The file', lines = Object.values(a.body.counts).reduce((x, y) => x + y, 0)
      if (status === 'PROCESSING') setPhase((p) => ({ at: 'reading', id, name, since: p.at === 'reading' ? p.since : Date.parse(j.createdAt), lines }))
      else if (status === 'APPLYING') setPhase((p) => (p.at === 'sending' ? p : { at: 'sending', id, name, pressId: null, since: Date.now() }))
      else if (status === 'FAILED' && !j.totalRows) { wasRead(); setPhase({ at: 'start', words: fileSays(j.errorSummary ?? 'cannot read this file') }); return }
      else if (status === 'PENDING_PREVIEW' || status === 'FAILED') { await look(id, notSent, mine).catch(() => { if (mine === turn.current) setPhase({ at: 'lost', id, words: 'The look did not arrive' }) }); wasRead(); return }
      else {
        const done = await readDone(id).catch(() => null)
        if (mine !== turn.current) return
        setPhase(done ? { at: 'done', id, done, sent } : { at: 'lost', id, words: 'What was sent could not be read' }); changed.current(); return
      }
      await nap(i < 120 ? 1000 : 4000)
    }
  }, [look, readDone])

  const open = useCallback((id: string, sent: Sent | null = null) => { const mine = ++turn.current; setLot(null); setPhase({ at: 'opening', id }); void follow(id, sent, mine) }, [follow])
  // The address names a job this page does not show yet: a link, "Look" in the list, back and forward of the browser.
  const shown = 'id' in phase ? phase.id : null
  useEffect(() => { if (wanted && wanted !== shown) open(wanted); else if (!wanted && shown && now.current.at !== 'reading') { turn.current++; setPhase({ at: 'start' }) } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])
  useEffect(() => { if (wanted) void follow(wanted); const t = turn; return () => { t.current++ } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const upload = useCallback(async (file: File) => {
    const mine = ++turn.current
    setLot(null); setPhase({ at: 'reading', id: null, name: file.name, since: Date.now(), lines: 0 })
    try {
      const form = new FormData(); form.append('file', file)
      const r = await fetch(at('bulk/upload'), { method: 'POST', body: form }), j = (await r.json().catch(() => null)) as { importJobId?: string } | null
      if (mine !== turn.current) return
      if (!r.ok || !j?.importJobId) { setPhase({ at: 'start', words: r.status === 413 && !j ? fileSays('over 50 MB') : fileSays(wordsOf(j, r.status)) }); return }
      setPhase({ at: 'reading', id: j.importJobId, name: file.name, since: Date.now(), lines: 0 }); onJob(j.importJobId); changed.current(); void follow(j.importJobId, null, mine)
    } catch { if (mine === turn.current) setPhase({ at: 'start', words: 'The file did not arrive. Nothing was changed: try again' }) }
  }, [follow, onJob])

  const send = useCallback(async (a: SendAsk) => {
    const p = now.current
    if (p.at !== 'look' && !(a.anyway && p.at === 'done')) return
    const id = p.id, name = p.at === 'look' ? p.name : p.done.job.filename ?? 'The file', before = p.at === 'done' ? p.sent : null, mine = ++turn.current, press = newPress()
    setLot(null); setPhase({ at: 'sending', id, name, pressId: a.when === '20' ? press.pressId : null, since: Date.now() })
    const path = `bulk/import/${encodeURIComponent(id)}`
    try {
      // "Send anyway" comes after a send: the file is looked at once more, and only those lines go.
      const token = p.at === 'look' ? p.look.planToken : (await ask<WireLook>(`${path}/preview?limit=1`, {})).body?.planToken
      const body = { planToken: token, conflicts: a.moved, confirmBiddingRows: [...a.yes], ...(a.lot ? { acknowledgeBlastRadius: true } : {}), ...(a.anyway ? { confirmOwnLimitsRows: a.anyway, onlyRows: a.anyway } : {}) }
      const out = a.when === '20' ? await sendPress(`/api/advertising/${path}/apply`, body, press) : { ...(await ask(`${path}/apply`, body)), known: null }
      if (mine !== turn.current) return
      const b = out.body as (Json & { breaches?: Breach[]; needsConfirmationRows?: Held[]; needsBiddingYes?: Held[]; skipped?: number }) | null
      if (out.known) { void follow(id, before, mine, out.known.ok ? NOT_THERE : `${out.known.words}.`); return }
      if (out.status === 412 && b?.breaches) { setLot({ why: tooMuch(b.breaches), ask: a }); setPhase(p); return }
      if (out.status === 409 && b?.error === 'plan_changed') { await look(id, 'Something changed since you looked, so nothing was sent. This is the file as it is now: look again.', mine); return }
      if (out.status === 409 && b?.error === 'apply_in_progress' && b.status === 'APPLYING') { void follow(id, before, mine); return }
      if (out.status >= 200 && out.status < 300 && b) {
        const anyway = new Set(a.anyway ?? [])
        void follow(id, { stayed: [...(before?.stayed ?? []).filter((x) => !anyway.has(x.rowIndex)), ...(b.needsConfirmationRows ?? []).map((x) => ({ ...x, currency: (p.at === 'look' ? p.look.money[x.rowIndex] : undefined) ?? before?.stayed.find((y) => y.rowIndex === x.rowIndex)?.currency }))], needsYes: a.anyway ? before?.needsYes ?? [] : b.needsBiddingYes ?? [], skipped: before?.skipped ?? Number(b.skipped ?? 0) }, mine); return
      }
      // The server broke off: how far it came is not known. The job says it.
      if (out.status >= 500) { void follow(id, before, mine, b ? `Nothing was sent: ${wordsOf(b, out.status)}` : NOT_THERE); return }
      if (p.at === 'look') setPhase({ ...p, words: `Nothing was sent: ${wordsOf(b, out.status)}` }); else setPhase({ ...p, words: `Not sent: ${wordsOf(b, out.status)}` })
    } catch { if (mine === turn.current) void follow(id, before, mine, NOT_THERE) }
  }, [follow, look])

  /** While it is being sent it is stopped by its press; after that as one file, so also after the page was opened again, and however many lines it has. */
  const stop = useCallback(async (): Promise<string> => {
    const p = now.current
    if (p.at === 'sending' && p.pressId) { setBusy('stop'); const out = await stopPress(p.pressId); setBusy(null); return out.ok ? 'Stopped. Nothing that could wait was sent' : out.words }
    if (p.at !== 'done' || !p.done.waiting.length) return 'Nothing of it waits any more.'
    setBusy('stop')
    let out: PressStop | null = null
    try { const r = await ask('mutations/stop', { importJobId: p.id }); out = r.ok && (r.body as { ok?: boolean } | null)?.ok !== false ? null : stopRefused(r.status, r.body) } catch { out = { ok: false, sent: false, again: true, words: 'Not stopped: no answer from the server. Try again.', lines: {} } }
    const done = await readDone(p.id).catch(() => null)
    if (now.current.at === 'done' && now.current.id === p.id && done) setPhase({ ...now.current, done })
    setBusy(null); changed.current()
    const w = done?.job.way, went = w ? w.arrived + w.made + w.refused + w.waits : 0
    return out ? out.words : went ? `Stopped. ${went} that could not wait went to Amazon` : STOPPED_WORDS
  }, [readDone])

  const back = useCallback(async (id: string): Promise<{ ok: boolean; words: string }> => {
    setBusy('back')
    try {
      const r = await askedBack((yes) => ask<{ reversed?: number; failed?: number; changedSince?: number; expired?: boolean; reason?: string }>(`bulk/import/${encodeURIComponent(id)}/rollback`, { reason: 'taken back by a person on the page of the files', ...yes })), b = r.body && { ...r.body, summary: backSaid({ ...r.body, reason: undefined }) }
      if (!r.ok || !b) return { ok: false, words: plainWords(b?.reason) || wordsOf(b, r.status) }
      const p = now.current, done = p.at === 'done' && p.id === id ? await readDone(id).catch(() => null) : null
      if (done && now.current.at === 'done' && now.current.id === id) setPhase({ ...now.current, done })
      return { ok: !b.expired && (b.reversed ?? 0) > 0 && !b.failed && !b.changedSince, words: b.expired ? b.reason ?? 'It is too late: only for 24 hours' : [b.summary, b.reason].filter(Boolean).join('. ') }
    } catch { return { ok: false, words: 'No answer from the server. Look at the list: it says what went back' } } finally { setBusy(null); changed.current() }
  }, [readDone])

  // What waits arrives by itself: the page looks again until nothing waits, longer and longer.
  const waits = phase.at === 'done' ? phase.done.job.way?.waits ?? 0 : 0
  useEffect(() => {
    if (!waits) return
    let alive = true, k = 0, t: ReturnType<typeof setTimeout>
    const again = () => { t = setTimeout(async () => { const p = now.current; if (p.at !== 'done') return; const done = await readDone(p.id).catch(() => null); if (!alive) return; if (done && now.current.at === 'done' && now.current.id === p.id) { setPhase({ ...now.current, done }); if (!done.job.way?.waits) { changed.current(); return } } again() }, ++k < 20 ? 5000 : 20_000) }
    again()
    return () => { alive = false; clearTimeout(t) }
  }, [waits > 0, readDone]) // eslint-disable-line react-hooks/exhaustive-deps

  return {
    phase, lot, busy, upload, send, stop, back,
    /** "This is a lot": the person does not want it. */
    noLot: useCallback(() => setLot(null), []),
    other: useCallback(() => { turn.current++; setLot(null); setPhase({ at: 'start' }); onJob(null) }, [onJob]),
    /** The same file once more, against what is there now: what was left out, or stopped, can go. */
    lookAgain: useCallback(() => { const p = now.current; if (p.at !== 'done') return; const mine = ++turn.current; setPhase({ at: 'opening', id: p.id }); look(p.id, undefined, mine).catch(() => { if (mine === turn.current) setPhase({ at: 'lost', id: p.id, words: 'The look did not arrive' }) }) }, [look]),
    retry: useCallback(() => { const p = now.current; if ('id' in p && p.id) open(p.id) }, [open]),
  }
}
export type FileRun = ReturnType<typeof useFile>
