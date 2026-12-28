'use client'

/**
 * Health › Forecast quality — which method forecasts which kind of SKU.
 *
 *   The list   the three kinds (how a SKU sells), their SKUs in the last forecast, the method now and who chose it, and how far
 *              that method was off in the last 30 days
 *   Test…      one method of Nexus's closed list against the one of now, on 30 days that both did not see (GET …/forecast-methods/test).
 *              It saves nothing
 *   Pin…       a method for this ONE kind, asked first (PUT …/forecast-methods/:kind { to, from }). The next forecast run uses it.
 *              A pin that somebody changed meanwhile is refused
 */
import { useRef, useState } from 'react'
import { FlaskConical, Pin } from 'lucide-react'
import { Banner, Card, Field, Modal, SummaryTable, useToast } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, Select, Skeleton } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { getBackendUrl } from '@/lib/backend-url'
import { answerError } from '../_plan/planWords'
import {
  KINDS, KIND_WORDS, METHODS, methodWords, percent, pinText, pinnedWords, testView,
  type KindRow, type MethodTest, type MethodsAnswer, type PinMethod, type SkuKind,
} from './healthModel'
import s from './health.module.css'

const API = '/api/fulfillment/replenishment/forecast-methods'

export function MethodsCard({ narrow, methods, writeHeld, onChanged }: {
  narrow: boolean
  methods: { data: MethodsAnswer | null; error: string | null }
  writeHeld: string | null
  onChanged: () => void
}) {
  const [testing, setTesting] = useState<{ kind: SkuKind; method: PinMethod } | null>(null)
  const [pinning, setPinning] = useState<{ row: KindRow; to: PinMethod | null } | null>(null)
  const rows = methods.data?.kinds ?? []
  /** The first method that is not the one of now: what a test starts with. */
  const other = (k: KindRow) => METHODS.find(m => m !== k.method)!
  const columns: Column<KindRow>[] = [
    { key: 'kind', label: 'Kind of SKU', width: 270, render: k => <span className={s.cellStack}><b>{KIND_WORDS[k.kind].name}</b><span className={s.cellSub}>{KIND_WORDS[k.kind].means}</span></span> },
    { key: 'skus', label: 'SKUs', numeric: true, width: 80, render: k => k.skus.toLocaleString('en-GB') },
    { key: 'method', label: 'Method now', width: 230, render: k => <span className={s.cellStack}><span>{methodWords(k.method)}</span><span className={s.cellSub}>{pinnedWords(k)}</span></span> },
    { key: 'error', label: 'Off by · 30 days', numeric: true, width: 130, render: k => (k.errorPercent == null ? <span className={s.cellSub}>Not measured</span> : <span title={`${k.samples.toLocaleString('en-GB')} days of all SKUs with this method`}>{percent(k.errorPercent)}</span>) },
    {
      key: 'act', label: '', width: 250, render: k => (
        <span className={s.row}>
          <Button size="sm" touch={narrow} aria-label={`Test a method for: ${KIND_WORDS[k.kind].name}`} onClick={() => setTesting({ kind: k.kind, method: other(k) })}>Test…</Button>
          <Button size="sm" touch={narrow} heldReason={writeHeld} aria-label={`Pin a method for: ${KIND_WORDS[k.kind].name}`} onClick={() => setPinning({ row: k, to: k.pin ? k.method : other(k) })}>Pin…</Button>
          {k.pin && <Button size="sm" variant="ghost" touch={narrow} heldReason={writeHeld} aria-label={`Take the pin away: ${KIND_WORDS[k.kind].name}`} onClick={() => setPinning({ row: k, to: null })}>Unpin</Button>}
        </span>
      ),
    },
  ]
  return (
    <Card
      padded
      header="Method of each kind of SKU"
      description="Nexus looks how a SKU sells and takes the method for that kind. Pin another one when a test shows that it is closer."
      headerAction={<Button size="sm" touch={narrow} heldReason={rows.length ? null : 'Reading…'} onClick={() => rows[0] && setTesting({ kind: rows[0].kind, method: other(rows[0]) })}><FlaskConical size={13} aria-hidden /> Test a method…</Button>}
    >
      {!methods.data
        ? methods.error
          ? <p className={s.muted}>Could not read the forecast methods: {methods.error}</p>
          : <div className={s.skeleton} aria-busy="true" aria-label="Reading the forecast methods">{[0, 1, 2].map(i => <Skeleton key={i} height={34} />)}</div>
        : <DataGrid<KindRow> ariaLabel="Method of each kind of SKU" size="md" columns={columns} rows={rows} rowKey={k => k.kind} />}
      {testing && (
        <TestDialog
          start={testing}
          rows={rows}
          narrow={narrow}
          writeHeld={writeHeld}
          onClose={() => setTesting(null)}
          onPin={(kind, to) => { const row = rows.find(r => r.kind === kind); setTesting(null); if (row) setPinning({ row, to }) }}
        />
      )}
      {pinning && <PinDialog key={pinning.row.kind} row={pinning.row} start={pinning.to} narrow={narrow} writeHeld={writeHeld} onClose={changed => { setPinning(null); if (changed) onChanged() }} />}
    </Card>
  )
}

function MethodField({ value, now, touch, onChange }: { value: PinMethod; now: PinMethod; touch: boolean; onChange: (m: PinMethod) => void }) {
  return (
    <Field label="Method">
      <Select touch={touch} aria-label="Method" value={value} onChange={e => onChange(e.target.value as PinMethod)}>
        {METHODS.map(m => <option key={m} value={m}>{methodWords(m)}{m === now ? ' · now' : ''}</option>)}
      </Select>
    </Field>
  )
}

function TestDialog({ start, rows, narrow, writeHeld, onClose, onPin }: {
  start: { kind: SkuKind; method: PinMethod }
  rows: readonly KindRow[]
  narrow: boolean
  writeHeld: string | null
  onClose: () => void
  onPin: (kind: SkuKind, to: PinMethod) => void
}) {
  const [pick, setPick] = useState(start)
  const [run, setRun] = useState<{ busy: boolean; answer: MethodTest | null; error: string | null }>({ busy: false, answer: null, error: null })
  // Another pick while a test runs: its answer is not the answer to this pick.
  const turn = useRef(0)
  const now = rows.find(r => r.kind === pick.kind)?.method ?? pick.method
  const change = (next: Partial<typeof pick>) => { turn.current += 1; setRun({ busy: false, answer: null, error: null }); setPick(p => ({ ...p, ...next })) }
  const test = async () => {
    const mine = ++turn.current
    setRun({ busy: true, answer: null, error: null })
    const done = (answer: MethodTest | null, error: string | null) => { if (mine === turn.current) setRun({ busy: false, answer, error }) }
    try {
      const res = await fetch(`${getBackendUrl()}${API}/test?kind=${pick.kind}&method=${pick.method}`, { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      if (res.ok && body && typeof (body as MethodTest).series === 'number') done(body as MethodTest, null)
      else done(null, answerError(body, res.status))
    } catch {
      done(null, 'Nexus did not answer.')
    }
  }
  const view = run.answer && testView(run.answer)
  const same = pick.method === now
  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      title="Test a method"
      subtitle="Both methods forecast the last 30 days without seeing them. The one that comes closer to what sold is better. Nothing is saved."
      footer={(
        <>
          <Button touch={narrow} onClick={onClose}>Close</Button>
          <Button touch={narrow} heldReason={writeHeld ?? (run.answer && run.answer.series ? null : 'Run the test first')} onClick={() => onPin(pick.kind, pick.method)}><Pin size={13} aria-hidden /> Pin it…</Button>
          <Button touch={narrow} variant="primary" heldReason={run.busy ? 'Testing…' : same ? 'This is the method of now: pick another one' : null} onClick={() => void test()}><SteadyWords now={run.busy ? 'Testing…' : 'Run the test'} all={['Run the test', 'Testing…']} /></Button>
        </>
      )}
    >
      <div className={s.cardBody}>
        <Field label="Kind of SKU">
          <Select touch={narrow} aria-label="Kind of SKU" value={pick.kind} onChange={e => change({ kind: e.target.value as SkuKind })}>
            {KINDS.map(k => <option key={k} value={k}>{KIND_WORDS[k].name}</option>)}
          </Select>
        </Field>
        <MethodField value={pick.method} now={now} touch={narrow} onChange={method => change({ method })} />
        <div className={s.testResult} role="status">
          {run.error
            ? <Banner tone="danger" title="The test did not run">{run.error}</Banner>
            : view
              ? (
                <>
                  <Banner tone={view.tone === 'neutral' ? 'info' : view.tone} title={view.verdict}>{view.note}</Banner>
                  {view.rows.length > 0 && <SummaryTable label="The method of now beside the tested one" columns={['', methodWords(run.answer!.now), methodWords(run.answer!.method)]} align={['left', 'right', 'right']} widths={['40%', '30%', '30%']} rows={view.rows.map(r => ({ id: r.id, cells: [r.label, r.now, <strong key="t">{r.tested}</strong>] }))} />}
                </>
              )
              : <Banner tone="info" title={run.busy ? 'Testing…' : 'Not tested yet'}>{run.busy ? 'It takes some seconds.' : same ? 'This kind is forecast with this method already.' : `${methodWords(now)} is the method of now.`}</Banner>}
        </div>
      </div>
    </Modal>
  )
}

function PinDialog({ row, start, narrow, writeHeld, onClose }: { row: KindRow; start: PinMethod | null; narrow: boolean; writeHeld: string | null; onClose: (changed: boolean) => void }) {
  const { toast } = useToast()
  const [to, setTo] = useState(start)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<{ text: string; old: boolean } | null>(null)
  const words = pinText(row, to)
  const same = row.pin !== null && to === row.method
  const save = async () => {
    if (busy) return
    setBusy(true)
    setRefused(null)
    try {
      const res = await fetch(`${getBackendUrl()}${API}/${row.kind}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to, from: row.pin ? row.method : null }) })
      if (res.ok) { toast(to ? `${KIND_WORDS[row.kind].name}: pinned to ${methodWords(to)}.` : `${KIND_WORDS[row.kind].name}: Nexus picks the method again.`, 'success'); onClose(true); return }
      setRefused({ text: answerError(await res.json().catch(() => null), res.status), old: res.status === 409 })
    } catch {
      setRefused({ text: 'Nexus did not answer. Load the page again to see the pin.', old: true })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      size="sm"
      onClose={() => onClose(refused?.old === true)}
      busy={busy}
      title={words.title}
      subtitle={KIND_WORDS[row.kind].name}
      footer={(
        <>
          <Button touch={narrow} onClick={() => onClose(refused?.old === true)}>{refused?.old ? 'Load again' : 'Cancel'}</Button>
          <Button touch={narrow} variant="primary" heldReason={writeHeld ?? (busy ? 'Saving…' : refused?.old ? 'The page is old' : same ? 'It is pinned already' : null)} onClick={() => void save()}>{words.button}</Button>
        </>
      )}
    >
      <div className={s.cardBody}>
        {to && <MethodField value={to} now={row.method} touch={narrow} onChange={m => { setTo(m); setRefused(null) }} />}
        <div className={s.pinSays} role="status">{refused ? <Banner tone="danger" title="Nothing was changed">{refused.text}</Banner> : <p className={s.muted}>{words.text}</p>}</div>
      </div>
    </Modal>
  )
}
