'use client'

/** The numbers by e-mail, each morning, week or month, and the same page as a PDF now. Shared by the whole business. */
import { useCallback, useEffect, useState } from 'react'
import { Download, Send, Trash2 } from 'lucide-react'
import { Banner, Field, Modal, useNarrow, useToast } from '@/design-system/components'
import { Button, Input, Select, Skeleton, Toggle } from '@/design-system/primitives'
import { useToastOverWindow } from '@/lib/toast-over-window'
import { UndoWords } from '../insights/_parts/UndoWords'
import { get, send } from '../messages/_lib/api'
import { saveOrdersFile } from '../orders/_lib/file'
import s from './reports.module.css'

type Often = 'daily' | 'weekly' | 'monthly'
interface Report { id: string; email: string; frequency: Often; hourLocal: number; isActive: boolean; lastSentAt: string | null }
const OFTEN: ReadonlyArray<{ id: Often; label: string; pdf: string }> = [{ id: 'daily', label: 'Every day', pdf: 'Yesterday' }, { id: 'weekly', label: 'Every week', pdf: 'The last 7 days' }, { id: 'monthly', label: 'Every month', pdf: 'The last 30 days' }]
const HOURS = Array.from({ length: 24 }, (_, h) => h)
const clock = (h: number) => `${String(h).padStart(2, '0')}:00`

export function ReportsWindow({ onClose }: { onClose: () => void }) {
  useToastOverWindow()
  const narrow = useNarrow()
  const { toast } = useToast()
  const size = narrow ? 'md' as const : 'sm' as const
  const [rows, setRows] = useState<Report[] | null>(null)
  const [email, setEmail] = useState('')
  const [often, setOften] = useState<Often>('daily')
  const [hour, setHour] = useState(8)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const read = useCallback(async () => { const answer = await get<{ rows: Report[] }>('/dashboard/reports'); if (answer.data) setRows(answer.data.rows); else { setRows([]); setProblem(answer.error) } }, [])
  useEffect(() => { void read() }, [read])
  const run = async (what: string, work: () => Promise<{ error: string | null }>, done?: string) => {
    if (busy) return
    setBusy(what); setProblem(null)
    const { error } = await work()
    setBusy(null)
    if (error) setProblem(error); else if (done) toast(done, 'success')
    await read()
  }
  const add = () => { if (/^\S+@\S+\.\S+$/.test(email.trim())) void run('add', async () => { const answer = await send('POST', '/dashboard/reports', { email: email.trim(), frequency: often, hourLocal: hour }); if (!answer.error) setEmail(''); return answer }, 'The report is on its way at its next time.') }
  const change = (row: Report, body: Partial<Report>) => { setRows((all) => all!.map((one) => (one.id === row.id ? { ...one, ...body } : one))); void run(row.id, () => send('PUT', `/dashboard/reports/${encodeURIComponent(row.id)}`, body)) }
  const remove = (row: Report) => run(row.id, async () => {
    const answer = await send('DELETE', `/dashboard/reports/${encodeURIComponent(row.id)}`)
    if (!answer.error) toast(<UndoWords words={`${row.email} gets no report any more.`} undo={async () => { const back = await send('POST', '/dashboard/reports', { email: row.email, frequency: row.frequency, hourLocal: row.hourLocal, isActive: row.isActive }); await read(); return back.error }} />, 'success', { duration: 10_000 })
    return answer
  })
  const test = (row: Report) => run(`${row.id}:test`, async () => {
    const answer = await send<{ ok: boolean; send?: { dryRun?: boolean; error?: string } }>('POST', '/dashboard/digest/preview', { to: row.email, frequency: row.frequency })
    if (answer.data) { const gone = answer.data.ok && !answer.data.send?.dryRun; toast(gone ? `A test goes to ${row.email}.` : answer.data.send?.dryRun ? 'Not sent: e-mails are switched off here.' : `The test did not go out. ${answer.data.send?.error ?? ''}`, gone ? 'success' : 'warning', { duration: 7_000 }) }
    return answer
  })
  const pdf = async (one: Often) => { setBusy(`pdf:${one}`); const file = await saveOrdersFile(`/dashboard/export/pdf?frequency=${one}`, `nexus-${one}.pdf`); setBusy(null); if (file.problem) setProblem(`The PDF was not made. ${file.problem}`) }
  const working = (what: string) => (busy ? busy === what ? 'One moment…' : 'Something runs already' : null)
  const pick = (value: Often, on: (next: Often) => void, label: string) => <Select size={size} aria-label={label} value={value} onChange={(e) => on(e.target.value as Often)}>{OFTEN.map((one) => <option key={one.id} value={one.id}>{one.label}</option>)}</Select>
  const at = (value: number, on: (next: number) => void, label: string) => <Select size={size} aria-label={label} value={String(value)} onChange={(e) => on(Number(e.target.value))}>{HOURS.map((h) => <option key={h} value={h}>{clock(h)}</option>)}</Select>

  return (
    <Modal open onClose={onClose} size="lg" sheet title="The numbers by e-mail or as a PDF" subtitle="Sales, orders, what waits. The whole business shares this list." footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
      <div className={s.window}>
        {problem && <Banner tone="danger" title="That did not work">{problem}</Banner>}
        {!rows ? <Skeleton height={88} /> : (
          <ul className={s.rows}>
            {rows.map((row) => (
              <li key={row.id}>
                <Toggle checked={row.isActive} aria-label={`Send to ${row.email}`} disabled={!!busy} onChange={(on) => change(row, { isActive: on })} />
                <b title={row.email}>{row.email}</b>
                {pick(row.frequency, (frequency) => change(row, { frequency }), `How often ${row.email} gets it`)}
                {at(row.hourLocal, (hourLocal) => change(row, { hourLocal }), `When ${row.email} gets it`)}
                <Button size={size} touch={narrow} heldReason={working(`${row.id}:test`)} onClick={() => void test(row)}><Send size={13} aria-hidden />Send a test</Button>
                <Button size={size} touch={narrow} variant="quiet" className="icon" aria-label={`Take ${row.email} off`} title="Take it off" onClick={() => void remove(row)}><Trash2 size={14} aria-hidden /></Button>
              </li>
            ))}
            {rows.length === 0 && <li className={s.none}>Nobody gets a report yet.</li>}
          </ul>
        )}
        <div className={s.add}>
          <Field label="Send it to"><Input size={size} type="email" value={email} placeholder="name@company.com" onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} /></Field>
          <Field label="How often">{pick(often, setOften, 'How often')}</Field>
          <Field label="At">{at(hour, setHour, 'At')}</Field>
          <Button size={size} touch={narrow} variant="primary" heldReason={working('add') ?? (/^\S+@\S+\.\S+$/.test(email.trim()) ? null : 'Type an e-mail address first')} onClick={add}>Add</Button>
        </div>
        <div className={s.pdf}><span>As a PDF, now:</span>{OFTEN.map((one) => <Button key={one.id} size={size} touch={narrow} heldReason={working(`pdf:${one.id}`)} onClick={() => void pdf(one.id)}><Download size={13} aria-hidden />{one.pdf}</Button>)}</div>
      </div>
    </Modal>
  )
}
