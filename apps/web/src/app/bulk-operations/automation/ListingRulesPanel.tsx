'use client'

/**
 * Bulk operations › Automation › Listing rules (24 December 2026; until then the page Products › Automation).
 *   grid   On · Name (+ "Then: …") · When · What it sends · Last run · What it did · Runs · ⋯ (its runs · only say it · delete)
 *   note   they have no clock: they check only when a person starts them, and a rule that is off never runs
 * Every rule can be turned off here, also one that sends. Making new ones went to the pages that do the job by themselves.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Info, MoreHorizontal } from 'lucide-react'
import { Banner, EmptyState, Menu, Modal, useActionConfirm, useNarrow, useToast } from '@/design-system/components'
import { GridCard, GridToolbar, NexusGrid, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { Button, Pill, Skeleton, Toggle } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { clock, dayWords } from '../../channels/_lib/words'
import { deleteListingRule, doWords, onlySay, onlyWhen, readListingRuns, runSku, runWords, sendsWords, turnListingRule, turnOnQuestion, whenWords, type ListingRule, type ListingRun } from './listingRules'
import type { ListState } from './automationApi'
import { useSameOrder } from '../_shell/sameOrder'
import { resultWords, ruleCountWords, ruleDeleteQuestion, turnOnHeld } from './automationModel'
import s from './automation.module.css'

interface Doing { setOn(r: ListingRule, on: boolean): void; runs(r: ListingRule): void; say(r: ListingRule): void; remove(r: ListingRule): void; busy: string | null; canPrice: boolean }
type Cell = ICellRendererParams<ListingRule> & { context?: { readonly current: Doing } }
const at = (iso: string) => { const d = new Date(iso); return `${dayWords(d, new Date())} ${clock(d)}` }

const On = memo(function On({ data, context }: Cell) {
  if (!data || !context) return null
  const held = context.current.busy === data.id ? 'Changing…' : turnOnHeld(data, context.current.canPrice)
  return <Toggle size="sm" checked={data.enabled} aria-label={`${data.enabled ? 'Turn off' : 'Turn on'} ${data.name}`} aria-disabled={held ? true : undefined} aria-description={held} title={held} onChange={(next) => { if (!held) context.current.setOn(data, next) }} />
})
const Two = ({ a, b, dim }: { a: React.ReactNode; b: string; dim?: boolean }) => <span className={`${s.stack}${dim ? ` ${s.dim}` : ''}`}><span className={s.text}>{a}</span><span className={s.sub} title={b}>{b}</span></span>
const Name = memo(function Name({ data }: Cell) { return data ? <Two a={<span className={s.name} title={data.name}>{data.name}</span>} b={doWords(data.actions)} dim={!data.enabled} /> : null })
const When = memo(function When({ data }: Cell) { return data ? <Two a={whenWords(data.trigger)} b={onlyWhen(data.conditions)} /> : null })
const Sends = memo(function Sends({ data }: Cell) { if (!data) return null; const w = sendsWords(data); return w.pill ? <Pill tone="warning">{w.words}</Pill> : <span className={s.sub} title={w.words}>{w.words}</span> })
const Last = memo(function Last({ data }: Cell) {
  if (!data) return null
  if (!data.lastRun) return <span className={s.sub}>Never</span>
  const w = runWords(data.lastRun), sku = runSku(data.lastRun)
  return <Two a={<><Pill tone={w.tone} size="sm">{w.words}</Pill> {at(data.lastRun.startedAt)}</>} b={[sku, w.text].filter(Boolean).join(': ')} />
})
const More = memo(function More({ data, context }: Cell) {
  if (!data || !context) return null
  const c = context.current
  return <span className={s.rowActions}><Menu align="right" label={<MoreHorizontal size={14} aria-hidden />} triggerProps={{ 'aria-label': `More actions for ${data.name}` }} items={[
    { id: 'runs', label: 'Show its runs', onSelect: () => c.runs(data) },
    ...(data.dryRun ? [] : [{ id: 'say', label: 'Only say it, send nothing', description: 'It stays on, and writes down what it would send', onSelect: () => c.say(data) }]),
    { id: 'delete', label: 'Delete…', tone: 'danger' as const, onSelect: () => c.remove(data) },
  ]} /></span>
})
const still = { sortable: false, resizable: false, suppressHeaderMenuButton: true }
const COLUMNS: ColDef<ListingRule>[] = [
  { colId: 'on', headerName: 'On', width: 64, cellRenderer: On, ...still },
  { colId: 'name', headerName: 'Name', field: 'name', flex: 1, minWidth: 200, cellRenderer: Name },
  { colId: 'when', headerName: 'When', width: 230, cellRenderer: When, valueGetter: (p) => (p.data ? whenWords(p.data.trigger) : '') },
  { colId: 'sends', headerName: 'What it sends', width: 200, cellRenderer: Sends, valueGetter: (p) => (p.data ? sendsWords(p.data).words : '') },
  { colId: 'last', headerName: 'Last run, and what it did', flex: 1, minWidth: 250, cellRenderer: Last, valueGetter: (p) => p.data?.lastRun?.startedAt ?? '' },
  { colId: 'runs', headerName: 'Runs', width: 76, type: 'rightAligned', field: 'executionCount', suppressHeaderMenuButton: true },
  { colId: 'more', headerName: '', headerTooltip: 'Actions', width: 74, cellRenderer: More, ...still },
]
const rowId = (p: { data: ListingRule }) => p.data.id

export default function ListingRulesPanel({ rules, canPrice }: { rules: ListState<ListingRule>; canPrice: boolean }) {
  const { toast } = useToast(), confirm = useActionConfirm(), [busy, setBusy] = useState<string | null>(null), [open, setOpen] = useState<ListingRule | null>(null), all = useSameOrder(rules.rows)
  const after = useCallback(async (words: string, tone: 'success' | 'danger') => { setBusy(null); toast(words, tone); await rules.refresh() }, [toast, rules])
  const setOn = async (r: ListingRule, on: boolean) => {
    const q = on ? turnOnQuestion(r) : null
    if (q && !(await confirm.ask({ level: 'confirm', title: q.title, reach: 'channel', consequences: q.consequences, confirmLabel: 'Turn on', reversal: { verb: 'Turn it off again', fidelity: 'lossy' }, acknowledge: 'I understand: what it sent stays on the channels' }))) return
    setBusy(r.id)
    const { failed, firstError } = await turnListingRule([r.id], on)
    await after(failed ? firstError ?? 'It could not be changed.' : `“${r.name}” is ${on ? 'on' : 'off'}.`, failed ? 'danger' : 'success')
  }
  const say = async (r: ListingRule) => { setBusy(r.id); const a = await onlySay(r.id); await after(a.ok ? `“${r.name}” sends nothing now. It only writes down what it would do.` : a.error, a.ok ? 'success' : 'danger') }
  const remove = async (r: ListingRule) => {
    const q = ruleDeleteQuestion([r])
    if (!(await confirm.ask({ level: 'confirm', title: q.title, reach: 'local-destructive', consequences: ['The rule and its runs are removed', 'What it sent before stays as it is'], confirmLabel: q.confirmLabel, reversal: { verb: 'Nexus cannot bring it back', fidelity: 'none' }, acknowledge: q.acknowledge }))) return
    setBusy(r.id); const a = await deleteListingRule(r.id); const { words } = resultWords('Deleted', a.ok ? 1 : 0, a.ok ? 0 : 1); await after(a.ok ? words : a.error, a.ok ? 'success' : 'danger')
  }
  const doing = useRef<Doing>({ setOn: () => {}, runs: () => {}, say: () => {}, remove: () => {}, busy: null, canPrice })
  doing.current = { setOn: (r, on) => void setOn(r, on), runs: setOpen, say: (r) => void say(r), remove: (r) => void remove(r), busy, canPrice }
  const context = useMemo(() => ({ get current() { return doing.current } }), [])

  if (!all) return rules.error ? <Banner tone="danger" title="The rules could not be read." action={<Button size="sm" onClick={() => void rules.refresh()}>Try again</Button>}>{rules.error}</Banner> : <GridCard><div className={s.pad}><Skeleton height={200} /></div></GridCard>
  return (
    <>
      {rules.error && <Banner tone="danger" title="The rules could not be read again. They show what was read last." action={<Button size="sm" onClick={() => void rules.refresh()}>Try again</Button>}>{rules.error}</Banner>}
      <GridCard toolbar={<GridToolbar count={<><b>{all.length}</b> {ruleCountWords(all.length)}, {all.filter((r) => r.enabled).length} on</>} />}>
        {all.length ? <NexusGrid<ListingRule> domLayout="autoHeight" rows="two-line" rowData={all} columnDefs={COLUMNS} getRowId={rowId} context={context} />
          : <EmptyState title="No listing rules" description="Prices: Pricing, Auto-pricing. Stock follows by itself. Texts: Products, AI texts." />}
      </GridCard>
      <p className={s.note}><Info size={14} aria-hidden className={s.noteIcon} /><span>These rules have no clock: they look at the listings only when a person starts the check: in <Link href="/channels/activity?kind=job">Channels, Activity</Link> press “All jobs”, look for “listing automation” and press “Run now”. A rule that is off never runs. New price rules are made in <Link href="/pricing/auto">Auto-pricing</Link>, texts in <Link href="/products/texts">AI texts</Link>; stock follows by itself.</span></p>
      {open && <Runs rule={open} onClose={() => setOpen(null)} />}
      {confirm.element}
    </>
  )
}
function Runs({ rule, onClose }: { rule: ListingRule; onClose: () => void }) {
  const narrow = useNarrow(), [read, setRead] = useState<{ runs: ListingRun[] | null; error: string | null } | null>(null)
  useEffect(() => { let live = true; void readListingRuns(rule.id).then((r) => { if (live) setRead(r) }); return () => { live = false } }, [rule.id])
  return (
    <Modal open onClose={onClose} size="lg" sheet={narrow} title={`Runs of “${rule.name}”`} subtitle="The last 20" footer={<><span className="grow" /><Button touch={narrow} onClick={onClose}>Close</Button></>}>
      {!read ? <Skeleton height={160} /> : read.error ? <Banner tone="danger">{read.error}</Banner> : !read.runs?.length ? <EmptyState title="It never ran" /> : (
        <ul className={s.runList}>{read.runs.map((r) => { const w = runWords(r); return <li key={r.id}><span>{at(r.startedAt)}</span><Pill tone={w.tone} size="sm">{w.words}</Pill><span>{[runSku(r), w.text].filter(Boolean).join(': ')}</span></li> })}</ul>
      )}
    </Modal>
  )
}
