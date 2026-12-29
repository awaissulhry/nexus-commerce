'use client'

/**
 * Rules › Auto-PO (boards R15, R15P).
 *
 *   Switch     "Auto-PO is OFF in production": the server's switch as words, drawn off and disabled (the scheduler owns
 *              NEXUS_ENABLE_AUTO_PO_CRON; RULINGS O8 — never offered here) · Dry run now · Emergency stop
 *   Suppliers  per supplier: opt-in, most units / € a PO (empty = the business default), event prep, SKUs due, Last;
 *              Save = one PATCH …/suppliers/:id/auto-po per changed supplier, with its updatedAt (409 → the banner)
 *   Dry run    POST …/auto-po/run {dryRun:true}: four tiles + one row per line (supplier → PO → line, result)
 *   Runs       GET …/auto-po/runs
 *   Phone      cards; a supplier's switch saves at once; ceilings on a wider screen; Dry run now at the bottom
 */
import { useCallback, useMemo, useState } from 'react'
import { OctagonX, Play } from 'lucide-react'
import { Banner, Card, EmptyState, MetricStrip, SummaryTable, useToast } from '@/design-system/components'
import { IdentityCell } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, Input, Pill, Skeleton, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { usePolledList, type UsePolledListResult } from '@/lib/sync/use-polled-list'
import type { ReorderSource } from './reorderModel'
import Link from '@/lib/workspaces/Link'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { Hidden, withLock } from '../../../_shared/hidden/Hidden'
import { isHidden } from '../../../_shared/hidden/hiddenMoney'
import { answerError, conflictOf, euros, plural, readFailedWords, whenWords } from '../_plan/planWords'
import { replRoute } from '../_lib/replRoutes'
import {
  autoPoPatch, ceilingWords, dryRunFrom, dryRunLines, dryRunTiles, dueBySupplier, editErrors, lastWords, runRow,
  supplierEdit, switchWords,
  type AutoPoRun, type AutoPoStatus, type AutoPoSupplier, type DryRunAnswer, type DryRunRow, type SupplierEdit,
} from './autoPoModel'
import { rulesStateFrom } from './automationModel'
import { useEmergencyStop } from './EmergencyStop'
import { RULES_API, type RulesContext } from './rulesShared'
import s from './rules.module.css'

const API = `${RULES_API}/auto-po`
const URGENCY_WORDS: Record<string, string> = { CRITICAL: 'Critical', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' }

export interface AutoPoTabProps {
  ctx: RulesContext
  enabled: boolean
  /** The suggestion rows, read by the page: SKUs due per supplier, and the dry run's product names. */
  suggestions: UsePolledListResult<{ suggestions: ReorderSource[] }>
}

export function AutoPoTab({ ctx, enabled, suggestions }: AutoPoTabProps) {
  const { toast } = useToast()
  const status = usePolledList<AutoPoStatus>({ url: enabled ? `${API}/status` : null, intervalMs: 120_000 })
  const runs = usePolledList<{ items: AutoPoRun[] }>({ url: enabled ? `${API}/runs?limit=20` : null, intervalMs: 120_000 })
  const suppliers = usePolledList<{ items: AutoPoSupplier[] }>({ url: enabled ? '/api/fulfillment/suppliers?activeOnly=true' : null, intervalMs: 120_000 })
  const due = suggestions
  const [edits, setEdits] = useState<Record<string, SupplierEdit>>({})
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [dry, setDry] = useState<{ at: number; answer: DryRunAnswer } | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)

  const list = useMemo(() => (Array.isArray(suppliers.data?.items) ? suppliers.data!.items : null), [suppliers.data])
  const sw = switchWords(status.data)
  const urgencies = status.data?.triggerUrgencies ?? ['CRITICAL', 'HIGH']
  const dueMap = useMemo(() => (due.data?.suggestions ? dueBySupplier(due.data.suggestions, urgencies) : null), [due.data, urgencies])
  const products = useMemo(() => new Map((due.data?.suggestions ?? []).map(r => [r.productId, r])), [due.data])
  const healthLive = !!replRoute('health')?.live
  // The stop is one for all rules: pressed here or on Automation, its banner and "Start again…" stand on both tabs.
  const level = usePolledList<unknown>({ url: enabled ? `${RULES_API}/automation/state` : null, intervalMs: 60_000 })
  const rules = useMemo(() => rulesStateFrom(level.data), [level.data])
  const refresh = useCallback(() => { status.refetch(); runs.refetch(); suppliers.refetch(); due.refetch(); level.refetch() }, [status, runs, suppliers, due, level])
  const emergency = useEmergencyStop({ heldReason: ctx.heldReason, narrow: ctx.narrow, stopped: rules?.stopped, ceiling: rules?.ceiling ?? 'AUTO', onDone: refresh })
  const editOf = (x: AutoPoSupplier) => edits[x.id] ?? supplierEdit(x)
  const setEdit = (x: AutoPoSupplier, patch: Partial<SupplierEdit>) => setEdits(e => ({ ...e, [x.id]: { ...editOf(x), ...patch } }))
  const changed = (list ?? []).filter(x => autoPoPatch(x, editOf(x)))
  const invalid = changed.some(x => Object.keys(editErrors(editOf(x))).length)
  const qtyDefault = status.data?.ceilings?.defaultQtyPerPo ?? status.data?.defaultQtyCeiling ?? null
  const costDefault = status.data?.ceilings?.defaultCostCentsEurPerPo ?? status.data?.defaultCostCeilingCents ?? null

  /** One PATCH per supplier, each with its own key and updatedAt. Answers: saved names, or stops at the first 409. */
  const patch = useCallback(async (x: AutoPoSupplier, body: Record<string, unknown>): Promise<'ok' | 'conflict' | string> => {
    const res = await sendCommand<{ error?: string }>(
      commandKeyFor(`repl-autopo-supplier:${x.id}:${JSON.stringify(body)}`),
      `${getBackendUrl()}/api/fulfillment/suppliers/${encodeURIComponent(x.id)}/auto-po`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    )
    if (res.conflict) return commandConflictMessage(res.conflict, 'save')
    const c = conflictOf(res.response.status, res.body)
    if (c) { setConflict(c.sentence); return 'conflict' }
    if (!res.response.ok) return `${x.name}: ${answerError(res.body, res.response.status)}`
    return 'ok'
  }, [])

  const save = useCallback(async () => {
    if (!ctx.canRun || saving || invalid || !changed.length) return
    setSaving(true)
    const done: string[] = []
    try {
      for (const x of changed) {
        const out = await patch(x, autoPoPatch(x, editOf(x))!)
        if (out === 'conflict') break
        if (out !== 'ok') { toast(out, 'danger'); break }
        done.push(x.id)
      }
    } catch {
      toast('Not sure if every supplier was saved: Nexus did not answer. Press Save again: the same request never runs twice.', 'danger')
    } finally {
      if (done.length) {
        setEdits(e => Object.fromEntries(Object.entries(e).filter(([id]) => !done.includes(id))))
        toast(`${plural(done.length, 'supplier', 'suppliers')} saved. Auto-PO itself stays ${sw.on ? 'on' : 'off'} on the server.`, 'success')
      }
      setSaving(false)
      suppliers.refetch()
    }
  }, [ctx.canRun, saving, invalid, changed, patch, toast, sw.on, suppliers]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Phone: a supplier's switch saves at once. */
  const toggleNow = useCallback(async (x: AutoPoSupplier, next: boolean) => {
    if (!ctx.canRun || saving) return
    setSaving(true)
    try {
      const out = await patch(x, { autoTriggerEnabled: next, expectedUpdatedAt: x.updatedAt })
      if (out === 'ok') toast(`${x.name} ${next ? 'may now be' : 'is no longer'} auto-drafted. Auto-PO itself stays ${sw.on ? 'on' : 'off'} on the server.`, 'success')
      else if (out !== 'conflict') toast(out, 'danger')
    } catch {
      toast('Not sure if it was saved: Nexus did not answer. Press again: the same request never runs twice.', 'danger')
    } finally {
      setSaving(false)
      suppliers.refetch()
    }
  }, [ctx.canRun, saving, patch, toast, sw.on, suppliers])

  const dryRun = useCallback(async () => {
    if (running) return
    setRunning(true)
    try {
      const res = await sendCommand<unknown>(commandKeyFor('repl-autopo-dry-run'), `${getBackendUrl()}${API}/run`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dryRun: true }),
      })
      if (res.conflict) { toast(commandConflictMessage(res.conflict, 'dry run'), 'danger'); return }
      const answer = res.response.ok ? dryRunFrom(res.body) : null
      if (!answer) { toast(`The dry run did not run: ${answerError(res.body, res.response.status)}`, 'danger'); return }
      setDry({ at: Date.now(), answer })
      runs.refetch()
    } catch {
      toast('Not sure if the dry run ran: Nexus did not answer. Press again.', 'danger')
    } finally {
      setRunning(false)
    }
  }, [running, toast, runs])

  const dryHeld = ctx.heldReason ?? (running ? 'Running…' : null)
  const dryButton = (full?: boolean) => (
    <Button size={full ? 'md' : 'sm'} variant="primary" touch={ctx.narrow} heldReason={dryHeld} onClick={() => void dryRun()}><Play size={14} aria-hidden /> Dry run now</Button>
  )

  // ── The switch card ──
  const scheduled = (
    <>
      {sw.scheduled}
      {healthLive && <> · <Link href="/fulfillment/replenishment/health">setting on Health</Link></>}
    </>
  )
  const switchCard = (
    <Card padded>
      <div className={s.cardBody}>
        <div className={s.cardHead}>
          <span className={s.cellStack}>
            <h2 className={s.cardTitle}>{sw.title}</h2>
            <span className={s.muted}>It drafts POs by itself each night for suppliers that opted in.{sw.on ? '' : ' Nothing runs today; the dry run below shows what it would do.'}</span>
          </span>
          <span className={s.row}>
            <Toggle checked={sw.on} disabled aria-label="Auto-PO for this business" title={status.data?.env?.note ?? 'Set in the server environment; nothing in Nexus changes it.'} />
            <span className={s.cellSub}>{sw.state}</span>
          </span>
        </div>
        <dl className={s.facts}>
          <div><dt>Scheduled</dt><dd>{scheduled}</dd></div>
          {!sw.on && <div><dt>Why off</dt><dd>Held until a production dry run after a nightly recompute, and the Owner&apos;s call</dd></div>}
          <div><dt>When on</dt><dd>Daily 05:00 UTC, after the 04:30 suggestions run</dd></div>
          <div><dt>Only</dt><dd>Order urgency {urgencies.map(u => URGENCY_WORDS[u] ?? u).join(' and ')} · bought in (made SKUs never)</dd></div>
          <div><dt>Most per PO</dt><dd>{qtyDefault != null ? `${qtyDefault.toLocaleString('en-GB')} u` : '—'} · {euros(costDefault)} (a supplier may set lower)</dd></div>
          <div><dt>Never</dt><dd>Sends a PO, or drafts a second one (DRAFT / REVIEW blocks)</dd></div>
        </dl>
        <span className={s.row}>
          {dryButton()}
          <Button size="sm" variant="danger-outline" touch={ctx.narrow} heldReason={ctx.heldReason} onClick={emergency.ask}><OctagonX size={14} aria-hidden /> Emergency stop</Button>
        </span>
      </div>
    </Card>
  )

  // ── The suppliers ──
  const columns: Column<AutoPoSupplier>[] = [
    { key: 'name', label: 'Supplier', render: x => <strong>{x.name}</strong> },
    {
      key: 'on', label: 'Auto-PO', render: x => (
        <Toggle size="sm" checked={editOf(x).enabled} aria-label={`Auto-PO for ${x.name}`} disabled={!!ctx.heldReason || saving} title={ctx.heldReason ?? undefined} onChange={v => setEdit(x, { enabled: v })} />
      ),
    },
    {
      key: 'qty', label: 'Most units a PO', width: 190, render: x => {
        const e = editOf(x)
        const err = editErrors(e).qty
        return <Input size="sm" aria-label={`Most units a PO, ${x.name}`} inputMode="numeric" value={e.qty} placeholder={qtyDefault != null ? `${qtyDefault.toLocaleString('en-GB')} (default)` : 'default'} suffix="u" disabled={!!ctx.heldReason} aria-invalid={!!err} title={err} onChange={ev => setEdit(x, { qty: ev.target.value })} />
      },
    },
    {
      key: 'eur', label: 'Most € a PO', width: 200, render: x => {
        if (isHidden(x.autoTriggerMaxCostCentsPerPo)) return <Hidden />
        const e = editOf(x)
        const err = editErrors(e).euros
        return <Input size="sm" aria-label={`Most euros a PO, ${x.name}`} inputMode="numeric" value={e.euros} placeholder={costDefault != null ? `${euros(costDefault).replace('€', '')} (default)` : 'default'} prefix="€" disabled={!!ctx.heldReason} aria-invalid={!!err} title={err} onChange={ev => setEdit(x, { euros: ev.target.value })} />
      },
    },
    {
      key: 'prep', label: 'Event prep', render: x => (
        <Toggle size="sm" checked={editOf(x).eventPrep} aria-label={`Event prep for ${x.name}`} disabled={!!ctx.heldReason || saving} title={ctx.heldReason ?? undefined} onChange={v => setEdit(x, { eventPrep: v })} />
      ),
    },
    { key: 'due', label: 'SKUs due', numeric: true, render: x => (dueMap ? dueMap.get(x.id) ?? 0 : '—') },
    { key: 'last', label: 'Last', width: 260, render: x => <span className={s.wrap}>{lastWords(dry?.answer ?? null, x.id)}</span> },
  ]

  const supplierBody = !list
    ? suppliers.error
      ? <ReadError thing="the suppliers" error={readFailedWords(suppliers.error)} shown={false} onRetry={suppliers.refetch} reading={suppliers.loading} />
      : <div className={s.skeleton} aria-busy="true" aria-label="Suppliers · loading">{[0, 1, 2].map(i => <Skeleton key={i} height={28} />)}</div>
    : list.length === 0
      ? <EmptyState title="No active supplier" description="Add suppliers on Suppliers; each one can then opt in here." />
      : ctx.narrow
        ? (
          <div className={s.phoneList}>
            {list.map(x => (
              <Card key={x.id} padded>
                <div className={s.phoneCard}>
                  <span className={s.cellStack}>
                    <strong>{x.name}</strong>
                    <span className={s.cellSub}>{ceilingWords(x, dueMap ? dueMap.get(x.id) ?? 0 : null)}</span>
                  </span>
                  <Toggle checked={x.autoTriggerEnabled} aria-label={`Auto-PO for ${x.name}`} disabled={!!ctx.heldReason || saving} title={ctx.heldReason ?? undefined} onChange={v => void toggleNow(x, v)} />
                </div>
              </Card>
            ))}
            <p className={s.muted}>Ceilings edit on a wider screen too.</p>
          </div>
        )
        : <DataGrid<AutoPoSupplier> ariaLabel="Suppliers that may be auto-drafted" size="md" columns={columns} rows={list} rowKey={x => x.id} />

  // ── The dry run ──
  const dryCard = dry && (() => {
    const tiles = dryRunTiles(dry.answer)
    const lines = dryRunLines(dry.answer)
    const shownLines = lines.slice(0, 50)
    const lineColumns: Column<DryRunRow>[] = [
      { key: 'supplier', label: 'Supplier', render: l => <span className={s.cellStack}><strong>{l.supplier}</strong>{l.supplierSub && <span className={s.cellSub}>{l.supplierSub}</span>}</span> },
      {
        key: 'product', label: 'Product', render: l => {
          const p = products.get(l.productId)
          return <IdentityCell image={p?.thumbnailUrl ?? null} title={p?.name ?? l.sku} sub={<span className={s.mono}>{l.sku}</span>} />
        },
      },
      { key: 'urgency', label: 'Order urgency', render: l => { const u = products.get(l.productId)?.urgency; return u ? <Pill tone={u === 'CRITICAL' ? 'danger' : u === 'HIGH' ? 'warning' : 'info'} dot>{URGENCY_WORDS[u] ?? u}</Pill> : '—' } },
      { key: 'qty', label: 'Qty', numeric: true, render: l => l.quantity.toLocaleString('en-GB') },
      { key: 'value', label: 'Value', numeric: true, render: l => withLock(l.value) },
      { key: 'result', label: 'Result', render: l => <Pill tone={l.tone}>{l.result}</Pill> },
    ]
    return (
      <Card header={`Dry run · ${whenWords(dry.at)}`} description="Recomputed the suggestions first. Nothing is saved as a PO.">
        <div className={s.cardBody}>
          <MetricStrip size="sm" metrics={tiles.map(t => ({ label: t.label, value: t.value, hint: t.sub }))} />
          {lines.length
            ? <DataGrid<DryRunRow> ariaLabel="Dry run lines" size="sm" columns={lineColumns} rows={shownLines} rowKey={l => l.key} />
            : <p className={s.muted}>No SKU is due for auto-PO today.</p>}
          <p className={s.muted}>Showing {shownLines.length} of {lines.length}.</p>
        </div>
      </Card>
    )
  })()

  const runRows = runs.data?.items ?? []
  const runsCard = (
    <Card header="Runs" description="Every auto-PO run, newest first. A real run links its POs on Purchase orders.">
      {runs.error && !runs.data
        ? <ReadError thing="the runs" error={readFailedWords(runs.error)} shown={false} onRetry={runs.refetch} reading={runs.loading} />
        : !runs.data
          ? <div className={s.skeleton} aria-busy="true" aria-label="Runs · loading">{[0, 1].map(i => <Skeleton key={i} height={22} />)}</div>
          : runRows.length === 0
            ? <p className={s.muted}>No run yet.</p>
            : (
              <SummaryTable
                label="Auto-PO runs"
                stackOnPhone
                columns={['Started', 'By', 'Kind', 'SKUs due', 'POs made', 'Units', 'Cost', 'Not drafted', 'Errors']}
                align={[undefined, undefined, undefined, 'right', 'right', 'right', 'right', 'right', 'right']}
                rows={runRows.map(r => {
                  const x = runRow(r)
                  return { id: r.id, cells: [x.started, x.by, <Pill key="k" tone={x.kind === 'Real' ? 'warning' : 'info'}>{x.kind}</Pill>, x.due, x.made, x.units, withLock(x.cost), x.notDrafted, x.errors] }
                })}
              />
            )}
    </Card>
  )

  const head = {
    updatedAt: status.lastFetchedAt, failed: !!status.error, reading: status.loading, onRefresh: refresh,
    buttons: dryButton(),
  }

  return ctx.frame(head, (
    <>
      {status.data && status.error && <RefreshFailedBanner thing="auto-PO" error={readFailedWords(status.error)} at={status.lastFetchedAt} onRetry={refresh} reading={status.loading} />}
      {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); setEdits({}); suppliers.refetch() }} reading={suppliers.loading} />}
      {!ctx.canRun && <Banner tone="info" title="You can look, not change">Your role can read auto-PO. Changes and dry runs need the &quot;Run replenishment&quot; permission.</Banner>}
      {emergency.ui}
      {!status.data && status.error
        ? <ReadError thing="auto-PO" error={readFailedWords(status.error)} shown={false} onRetry={refresh} reading={status.loading} />
        : switchCard}
      {ctx.narrow && (
        <Card padded>
          <div className={s.cardBody}>
            <h2 className={s.cardTitle}>Emergency stop</h2>
            <p className={s.muted}>Every replenishment rule off, for this business. Rules keep their settings.</p>
            <span><Button variant="danger" touch heldReason={ctx.heldReason} onClick={emergency.ask}><OctagonX size={14} aria-hidden /> Stop all automation</Button></span>
          </div>
        </Card>
      )}
      <Card
        header={ctx.narrow ? 'Suppliers' : 'Suppliers that may be auto-drafted'}
        description={ctx.narrow ? undefined : 'Both must be on: the supplier here and the SKU in Reorder settings. Event prep (Black Friday, saldi) is a separate switch: big up-front orders stay manual unless you turn it on.'}
        headerAction={ctx.narrow ? undefined : <Button size="sm" variant="primary" heldReason={ctx.heldReason ?? (saving ? 'Saving…' : invalid ? 'Fix the ceilings first: whole numbers, or empty for the default.' : changed.length ? null : 'Nothing changed.')} onClick={() => void save()}>Save</Button>}
      >
        <div className={s.cardBody}>
          {supplierBody}
          {!ctx.narrow && <p className={s.muted}>Saving writes the supplier&apos;s opt-in and its ceilings; nothing switches auto-PO on. Changes are kept in the audit log.</p>}
        </div>
      </Card>
      {dryCard || (!ctx.narrow && (
        <Card padded>
          <p className={s.muted}>Press Dry run now to see what auto-PO would draft today. It recomputes the suggestions first; nothing is saved as a PO.</p>
        </Card>
      ))}
      {runsCard}
      {ctx.narrow && <div className={s.stickyBar}>{dryButton(true)}</div>}
    </>
  ))
}
