'use client'

/**
 * Messages › Automatic: "What does Nexus ask by itself?" On top the honest state and Pause all; the messages as rows; below
 * them the texts per product and language, beside what goes out next, what went out and what did not, with the reason.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bot, FileText, Languages, PauseCircle, PlayCircle, Plus, Search } from 'lucide-react'
import { languageName } from '@nexus/shared/message-language'
import { RULE_KIND_WORDS, type RuleView, type TextsRow, type TextsView } from '@nexus/shared/messages'
import { Banner, Listbox, Thumbnail, useNarrow, useToast } from '@/design-system/components'
import { GridCard, GridDensityProvider, GridSheetFooter, NexusGrid, actionsColumn, integerColumn, switchColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Input, SegmentedControl, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { usePageKeys } from '@/lib/page-keys'
import { get, send } from '../../_lib/api'
import { MESSAGES_ROOT } from '../../_lib/messagesRoutes'
import { useNow } from '../../_lib/useNow'
import { useRoom } from '../../_lib/useRoom'
import { MessagesPage } from '../../_shell/MessagesShell'
import { ChannelMarks, ChannelsCell, ResultCell, SourceMark, TwoLines } from './autoCells'
import { channelsOf, holdWords, isTodo, LANGUAGES, missingWords, MODE_WORDS, ownerHeld, pageNumbers, plural, ruleCells, ruleProblem, stateWords } from './automaticModel'
import { RuleWindow } from './RuleWindow'
import { RunsPanel } from './RunsPanel'
import { SendYesWindow } from './SendYesWindow'
import { TextWindow } from './TextWindow'
import { auto, useAutomatic, type Automatic } from './useAutomatic'
import s from './auto.module.css'

const REVIEWS = '/marketing/reviews'
const rowId = (p: { data: Row }) => p.data.id
const textId = (p: { data: TextsRow }) => p.data.targetId || 'general'
const still = { sortable: false, suppressHeaderMenuButton: true } as const
/** The request for a review belongs to Reviews; its row only shows it. */
interface ReviewRow { id: 'review'; name: string; isOn: boolean; sent: number; pending?: boolean }
type Row = (RuleView & { pending?: boolean }) | ReviewRow
const isRule = (row: Row): row is RuleView & { pending?: boolean } => row.id !== 'review'
type Cell = ICellRendererParams<Row>

export function AutomaticClient() {
  const page = useAutomatic()
  const [open, setOpen] = useState<{ ruleId: string | null; draft?: RuleView } | null>(null)
  return (
    <MessagesPage title="Automatic" kind="page" actions={<Button size="sm" heldReason={page.held ?? (page.view ? null : 'The page is being read.')} onClick={() => setOpen({ ruleId: null })}><Plus size={14} aria-hidden />New message</Button>}>
      <GridDensityProvider value="compact"><Body page={page} open={open} setOpen={setOpen} /></GridDensityProvider>
    </MessagesPage>
  )
}

function Body({ page, open, setOpen }: { page: Automatic; open: { ruleId: string | null; draft?: RuleView } | null; setOpen: (open: { ruleId: string | null; draft?: RuleView } | null) => void }) {
  const { view, error, held, busy, refresh, switchRule } = page
  const narrow = useNarrow()
  const now = useNow(60_000)
  const { toast } = useToast()
  const [ruleId, setRuleId] = useState<string | null>(null)
  const texts = useTexts(ruleId ?? view?.rules[0]?.id ?? null)
  const [textOpen, setTextOpen] = useState<string | null>(null)

  const flip = useCallback((rule: RuleView, on: boolean) => {
    const problem = on ? ruleProblem(rule) : null
    if (problem) { toast(problem, 'info'); setOpen({ ruleId: rule.id }) } else void switchRule(rule, on)
  }, [switchRule, setOpen, toast])
  const latest = useRef({ onSwitch: (row: Row, on: boolean) => { if (isRule(row)) flip(row, on) } })
  useEffect(() => { latest.current.onSwitch = (row, on) => { if (isRule(row)) flip(row, on) } })

  const rows = useMemo<Row[]>(() => (view ? [...view.rules.map((r) => ({ ...r, pending: busy === r.id })), ...(view.review ? [{ id: 'review' as const, name: 'Review request', isOn: view.review.isOn, sent: view.review.sent }] : [])] : []), [view, busy])
  // Every column stands beside the others at 1,280 px too; with less room than that the grid slides.
  // A grid keeps the widths it was born with, so with other widths it is born again (its `key`).
  const { ref: room, roomy } = useRoom(1_290)
  const columns = useMemo<ColDef<Row>[]>(() => {
    const cell = (draw: (rule: RuleView) => React.ReactNode, review: React.ReactNode) => ({ data }: Cell) => data && (isRule(data) ? draw(data) : review)
    const two = (key: 'when' | 'products' | 'wait', review: { a: string; b: string }) => cell((r) => { const c = ruleCells(r)[key]; return <TwoLines a={c.a} b={c.b} /> }, <TwoLines {...review} />)
    return [
      { colId: 'on', ...switchColumn<Row>('isOn', { header: 'On', label: (r) => `${r.name} is on`, disabledReason: (r) => (isRule(r) ? held : 'You switch this one in Reviews.'), pending: (r) => !!r.pending }), width: 72, minWidth: 72, ...still },
      { ...still, colId: 'name', headerName: 'Message', flex: 1.4, minWidth: 184, cellRenderer: ({ data }: Cell) => data && <TwoLines strong a={data.name} b={isRule(data) ? ruleCells(data).what : 'Amazon’s own button'} /> },
      { ...still, colId: 'when', headerName: 'When', flex: 1.1, minWidth: 162, cellRenderer: two('when', { a: 'After delivery', b: 'once for each order' }) },
      { ...still, colId: 'products', headerName: 'Which products', flex: 1, minWidth: 130, cellRenderer: two('products', { a: 'All products', b: 'As Reviews says' }) },
      { ...still, colId: 'channels', headerName: 'Which channels', width: roomy ? 284 : 190, cellRenderer: cell((r) => <ChannelsCell rule={r} short={!roomy} />, !roomy ? <TwoLines a="Amazon" b="We ship, Amazon ships" /> : <span className={s.two}><ChannelMarks channels={[{ channel: 'AMAZON', name: 'Amazon', state: 'yes', why: null }]} /><span className={s.sub}>We ship and Amazon ships</span></span>) },
      { ...still, colId: 'wait', headerName: 'Parcel waits until', flex: 1, minWidth: 146, cellRenderer: two('wait', { a: 'It does not wait', b: 'the parcel is there' }) },
      { ...integerColumn<Row>('id' as never), ...still, colId: 'sent', headerName: 'Sent', headerTooltip: 'In the last 30 days', width: 62, minWidth: 60, valueGetter: (p) => (p.data ? (isRule(p.data) ? p.data.numbers.sent : p.data.sent) : null) },
      { ...still, colId: 'result', headerName: 'Result, 30 days', width: roomy ? 166 : 150, cellRenderer: cell((r) => <ResultCell rule={r} />, <TwoLines a="Not known" b="Amazon does not say" />) },
      actionsColumn<Row>({ primary: (r) => [isRule(r) ? { id: 'edit', label: 'Edit', onClick: () => setOpen({ ruleId: r.id }), ariaLabel: () => `Edit: ${r.name}` } : { id: 'open', label: 'Open', href: () => REVIEWS, ariaLabel: () => 'Open Reviews' }] }),
    ]
  }, [held, setOpen, roomy])

  if (!view) return <div className={s.page} data-messages-area="">{error ? <Banner tone="danger" title="The automatic messages could not be read." action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>{error}</Banner> : <div className={s.cards} aria-busy="true" aria-label="The page is being read"><Skeleton height={68} radius={14} /><Skeleton height={236} radius={12} /><Skeleton height={320} radius={12} /></div>}</div>
  const saved = async (id?: string) => { await refresh(); if (id) setRuleId(id); await texts.refresh() }
  const rule = open?.ruleId ? view.rules.find((r) => r.id === open.ruleId) ?? null : null
  const hold = holdWords(view.state)
  const shownRule = view.rules.find((r) => r.id === (ruleId ?? view.rules[0].id)) ?? view.rules[0]

  return (
    <div className={s.page} data-messages-area="" ref={room}>
      {error && <Banner tone="danger" title="The page could not be read again." action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>{error}</Banner>}
      <StateBar page={page} narrow={narrow} />
      {hold && <Banner tone={hold.settings ? 'warning' : 'info'} title={hold.title} action={hold.settings ? <Button size="sm" asChild><Link href={`${MESSAGES_ROOT}/settings`}>Open Settings</Link></Button> : undefined}>{hold.words}</Banner>}
      {narrow ? <RuleCards rows={rows} held={held} busy={busy} onFlip={flip} onEdit={(id) => setOpen({ ruleId: id })} onNew={() => setOpen({ ruleId: null })} /> : (
        <GridCard key={roomy ? 'roomy' : 'tight'}><NexusGrid<Row> domLayout="autoHeight" rows="two-line" rowData={rows} getRowId={rowId} columnDefs={columns} suppressCellFocus={false} context={latest} /></GridCard>
      )}
      <div className={s.halves}>
        <Texts rules={view.rules} rule={shownRule} texts={texts} held={held} aiHeld={view.state.aiHeld ?? null} narrow={narrow} onRule={setRuleId} onOpen={setTextOpen} onSaved={saved} />
        <RunsPanel view={view} now={now} narrow={narrow} busy={busy} heldSend={page.heldSend} press={page.press} />
      </div>
      {open && (open.ruleId === null || rule) && <RuleWindow key={open.ruleId ?? 'new'} rule={rule} view={view} lines={texts.view?.rows ?? []} now={now} held={held} narrow={narrow} draft={open.draft} onClose={() => setOpen(null)} onSaved={() => saved()} onAgain={(draft) => setOpen({ ruleId: open.ruleId, draft })} />}
      {textOpen !== null && texts.view && <TextWindow alone={!!shownRule.alone?.yes} ruleId={texts.view.ruleId} kind={texts.view.kind} rows={texts.view.rows} current={textOpen} now={now} held={held} aiHeld={view.state.aiHeld ?? null} narrow={narrow} onGo={setTextOpen} onClose={() => setTextOpen(null)} onSaved={saved} />}
    </div>
  )
}

function StateBar({ page, narrow }: { page: Automatic; narrow: boolean }) {
  const { view, held, heldSend, busy, setMode, pause, resume } = page
  const [asking, setAsking] = useState(false)
  const { state, rules, counts } = view!
  const words = stateWords(state)
  const drafts = counts?.drafts ?? 0
  const go = async (mode: string) => { if (mode === 'SEND') setAsking(true); else if (mode !== state.mode || state.pausedAt) await setMode(mode as 'OFF' | 'DRAFT') }
  const notOwner = ownerHeld(state)
  const wait = busy === 'mode' || busy === 'pause' ? 'One moment…' : null
  return (
    <section className={s.state} data-look={words.look} aria-label="State of the automatic messages">
      <span className={s.bot}><Bot size={22} aria-hidden /></span>
      <div className={s.stateWords}><h2>{words.title}</h2><p>{words.words}</p></div>
      <SegmentedControl ariaLabel="How automatic" touch={narrow} value={state.mode} onChange={(v) => void go(v)} overflow="scroll" disabled={!!held || !!wait} options={(['OFF', 'DRAFT', 'SEND'] as const).map((mode) => ({ value: mode, label: MODE_WORDS[mode], title: held ?? (mode === 'SEND' ? notOwner ?? undefined : undefined), disabled: mode === 'SEND' && !!notOwner && state.mode !== 'SEND' }))} />
      {drafts > 0 && <Button touch={narrow} variant="primary" asChild><Link href={`${MESSAGES_ROOT}?view=drafts`}>See {plural(drafts, 'draft')}</Link></Button>}
      {state.mode !== 'OFF' && (state.pausedAt
        ? <Button touch={narrow} variant="success" heldReason={held ?? wait} onClick={() => void resume()}><PlayCircle size={15} aria-hidden />{state.mode === 'SEND' ? 'Go on with drafts' : 'Go on'}</Button>
        : <Button touch={narrow} variant="danger-outline" heldReason={heldSend ?? wait} onClick={() => void pause()}><PauseCircle size={15} aria-hidden />Pause all</Button>)}
      {state.mode === 'SEND' && <Button touch={narrow} heldReason={held ?? notOwner ?? wait} onClick={() => setAsking(true)}>{state.pausedAt ? 'Let them go again' : 'What goes by itself'}</Button>}
      <span className={s.grow} />
      <dl className={s.numbers}>
        {pageNumbers(rules).map((n) => <div key={n.label}><dt>{n.label}</dt><dd data-unknown={n.value === 'Not known yet' ? '' : undefined}>{n.before && <span>{n.before} →</span>}{n.value}{n.more && <span>{n.more}</span>}</dd></div>)}
      </dl>
      {asking && <SendYesWindow page={page} narrow={narrow} onClose={() => setAsking(false)} />}
    </section>
  )
}

function RuleCards({ rows, held, busy, onFlip, onEdit, onNew }: { onNew: () => void; rows: readonly Row[]; held: string | null; busy: string | null; onFlip: (rule: RuleView, on: boolean) => void; onEdit: (id: string) => void }) {
  return (
    <div className={s.cards}>
      {rows.map((row) => {
        if (!isRule(row)) return <article key={row.id} className={s.card}><div className={s.cardHead}><TwoLines strong a={row.name} b="Amazon’s own button" /><Tag tone={row.isOn ? 'success' : 'neutral'}>{row.isOn ? 'On' : 'Off'}</Tag></div><span className={s.sub}>Sent {row.sent} in 30 days. You switch it in Reviews.</span><Button touch asChild><Link href={REVIEWS}>Open Reviews</Link></Button></article>
        const c = ruleCells(row)
        return (
          <article key={row.id} className={s.card}>
            <div className={s.cardHead}><TwoLines strong a={row.name} b={c.what} /><label className={s.cardSwitch}>{row.isOn ? 'On' : 'Off'}<Toggle checked={row.isOn} disabled={!!held || busy === row.id} title={held ?? undefined} onChange={(on) => onFlip(row, on)} aria-label={`${row.name} is on`} /></label></div>
            <span>{c.when.a} · {c.products.a}</span>
            <ChannelMarks channels={channelsOf(row)} />
            <span className={s.sub}>{c.wait.a}, {c.wait.b}. Sent {row.numbers.sent} in 30 days{c.result ? `, ${c.result.a}` : ''}.</span>
            <Button touch onClick={() => onEdit(row.id)} aria-label={`Edit: ${row.name}`}>Edit</Button>
          </article>
        )
      })}
      <Button touch heldReason={held} onClick={onNew}><Plus size={14} aria-hidden />New message</Button>
    </div>
  )
}

const KEYS = [{ keyLabel: 'Enter', label: 'edit the text' }]
interface TextsRead { view: TextsView | null; error: string | null; refresh: () => Promise<void> }
function useTexts(ruleId: string | null): TextsRead {
  const [read, setRead] = useState<{ view: TextsView | null; error: string | null }>({ view: null, error: null })
  const turn = useRef(0)
  const refresh = useCallback(async () => {
    if (!ruleId) return
    const mine = ++turn.current
    const answer = await get<TextsView>(auto.texts(ruleId))
    if (mine === turn.current) setRead((was) => ({ view: answer.data ?? was.view, error: answer.error }))
  }, [ruleId])
  useEffect(() => { void refresh() }, [refresh])
  return { ...read, refresh }
}

function Texts({ rules, rule, texts, held, aiHeld, narrow, onRule, onOpen, onSaved }: { rules: readonly RuleView[]; rule: RuleView; texts: TextsRead; held: string | null; aiHeld: string | null; narrow: boolean; onRule: (id: string) => void; onOpen: (targetId: string) => void; onSaved: (id?: string) => Promise<void> }) {
  const { toast } = useToast()
  const { view, error, refresh } = texts
  usePageKeys(narrow || !view ? null : KEYS)
  const [q, setQ] = useState('')
  const [todo, setTodo] = useState(false)
  const [busy, setBusy] = useState(false)
  const all = useMemo(() => view?.rows ?? [], [view])
  const rows = useMemo(() => all.filter((r) => (!todo || isTodo(r)) && `${r.name} ${r.sub}`.toLowerCase().includes(q.trim().toLowerCase())), [all, todo, q])
  const count = view?.todo ?? 0
  const columns = useMemo<ColDef<TextsRow>[]>(() => [
    { ...still, colId: 'name', headerName: 'Product', flex: 1, minWidth: 210, cellRenderer: ({ data }: ICellRendererParams<TextsRow>) => data && <span className={s.product}>{data.level === 'ALL' ? <span className={s.general}><FileText size={15} aria-hidden /></span> : <Thumbnail src={data.image} size="grid" alt="" />}<TwoLines strong a={data.name} b={data.sub} /></span> },
    ...LANGUAGES.map((l): ColDef<TextsRow> => ({ ...still, colId: l, headerName: l.toUpperCase(), headerTooltip: languageName(l), width: 87, cellRenderer: ({ data }: ICellRendererParams<TextsRow>) => data && <SourceMark state={data.never ? 'NEVER' : data.states[l]} language={l} /> })),
    { ...still, colId: 'sent', headerName: 'Sent', headerTooltip: 'In the last 30 days', type: 'rightAligned', width: 58, valueGetter: (p) => p.data?.sent ?? '–' },
    actionsColumn<TextsRow>({ primary: { label: 'Edit', onClick: (r) => onOpen(r.targetId), ariaLabel: (r) => `Edit the text of ${r.name}` } }),
  ], [onOpen])
  const rowClicked = useCallback((e: { event?: Event | null; data?: TextsRow }) => { if (!(e.event?.target as HTMLElement).closest('a, button') && e.data) onOpen(e.data.targetId) }, [onOpen])
  const translate = async () => {
    setBusy(true)
    const answer = await send<{ ruleId: string; done: number; left: number }>('POST', auto.translate, { ruleId: view!.ruleId })
    setBusy(false)
    if (!answer.data) { toast(answer.error, 'danger', { duration: 7_000 }); return }
    await onSaved(answer.data.ruleId)
    toast(`${plural(answer.data.done, 'text is', 'texts are')} written${answer.data.left ? `, ${answer.data.left} are left. Press again` : ''}. Read them.`, 'success')
  }
  const size = narrow ? { touch: true } : { size: 'sm' as const }
  const pick = <Listbox size={narrow ? 'md' : 'sm'} ariaLabel="Which message" value={rule.id} onChange={(id) => { setTodo(false); onRule(id) }} width={narrow ? 188 : 168} options={rules.map((r) => ({ value: r.id, label: r.name || RULE_KIND_WORDS[r.kind] }))} />
  const chip = <FilterChip pressed={todo} count={count} onClick={() => setTodo(!todo)}>To do</FilterChip>
  const search = <Input {...(narrow ? { touch: true } : { size: 'sm' })} leadingIcon={<Search size={14} aria-hidden />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Product" aria-label="Search a product" fieldClassName={narrow ? s.grow : s.search} />
  const button = <Button {...size} heldReason={held ?? (count === 0 ? 'No text is missing or old.' : aiHeld) ?? (busy ? 'The AI writes…' : null)} onClick={() => void translate()}><Languages size={14} aria-hidden />Translate{count ? ` ${count}` : ''}</Button>
  const products = all.length - 1
  const counted = `${rows.length === all.length ? `${plural(products, 'product')} + general text` : `${rows.length} of ${all.length} rows`}${view?.more ? `, ${view.more} more are not shown` : ''}`
  if (error && !view) return <Banner tone="danger" title="The texts could not be read." action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>{error}</Banner>
  if (!view) return <Skeleton height={320} radius={12} />
  if (narrow) return (
    <section aria-label="Texts per product" className={s.cardTexts}>
      <div className={s.cardBar}><h2 className={s.h}>Texts per product</h2>{pick}{chip}{search}{button}</div>
      {rows.slice(0, 40).map((r) => <article key={r.targetId} className={s.card}><div className={s.cardHead}><TwoLines strong a={r.name} b={r.sub} /></div><span className={s.sub}>{r.never ? 'Never asked' : missingWords(r)}</span><Button touch onClick={() => onOpen(r.targetId)}>Edit the text</Button></article>)}
      <p className={s.sub}>{rows.length > 40 ? `40 of ${rows.length} rows. Search for a product.` : counted}</p>
    </section>
  )
  return (
    <section aria-label="Texts per product" className={s.panel}>
      <GridCard toolbar={<GridToolbar right={<>{search}{button}</>}><h2 className={s.h}>Texts per product</h2>{pick}{chip}</GridToolbar>} footer={<GridSheetFooter count={`${counted} · “Type” = product type`} hints={KEYS} />}>
        <NexusGrid<TextsRow> domLayout="autoHeight" rows="two-line" rowData={rows} getRowId={textId} columnDefs={columns} suppressCellFocus={false}
          onRowClicked={rowClicked} />
      </GridCard>
    </section>
  )
}
