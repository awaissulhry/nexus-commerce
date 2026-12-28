'use client'

/**
 * Messages › Templates: "My saved answers." Every answer at the left, the picked one open at the right, ready to change. On
 * a phone a row opens the same editor as a window. Words that are not saved yet stay with their answer while you look at
 * another one.
 */
import { PageMark } from '@/app/_shared/PageMark'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Plus, Search } from 'lucide-react'
import { languageName, type MessageLanguage } from '@nexus/shared/message-language'
import { TOPIC_WORDS, type AutomationView, type TemplateView } from '@nexus/shared/messages'
import { Banner, EmptyState, Modal, useNarrow, useToast } from '@/design-system/components'
import { GridCard, GridDensityProvider, GridSheetFooter, NexusGrid, actionsColumn, integerColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridToolbar } from '@/design-system/patterns'
import { Button, FilterChip, Input, Kbd, Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { usePageKeys } from '@/lib/page-keys'
import { get, messagesPath, send } from '../../_lib/api'
import { copyWords } from '../../_lib/clipboard'
import { useNow } from '../../_lib/useNow'
import { MessagesPage } from '../../_shell/MessagesShell'
import { LANGUAGES, plural } from '../../automatic/_parts/automaticModel'
import { auto, useOffer } from '../../automatic/_parts/useAutomatic'
import { Editor } from './Editor'
import { changesOf, draftOf, filterRows, firstWords, needsHand, stateHelp, stateOf, topicChips, type EditorDraft, type Filter } from './templatesModel'
import s from './templates.module.css'

const NEW = 'new'
const PATH = messagesPath('/templates')
const one = (id: string, undo = false) => messagesPath(`/templates/${encodeURIComponent(id)}`, undo ? { undo: '1' } : {})
const LONG = { duration: 7_000 }
const rowId = (p: { data: ListRow }) => p.data.id
const rowClass = { [s.on]: (p: { data?: ListRow }) => !!p.data?.isOpen }
const still = { suppressHeaderMenuButton: true } as const
/** A row as the list draws it: is it open at the right, and does it have words that are not saved? */
type ListRow = TemplateView & { isOpen: boolean; unsaved: boolean }
type Cell = ICellRendererParams<ListRow>
const OPEN_KEY = [{ keyLabel: 'Enter', label: 'opens the answer' }], HINTS = [{ keyLabel: '/word', label: 'puts the answer in a chat' }, ...OPEN_KEY]

export function TemplatesClient() {
  const narrow = useNarrow()
  const { has } = useAuth()
  const held = has('messages.send') ? null : 'You can look. Ask an owner for the right to change answers.'
  const page = useTemplates()
  const [current, setCurrent] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const start = () => { setCurrent(NEW); setOpen(true) }
  const button = <Button size={narrow ? undefined : 'sm'} touch={narrow} heldReason={held} onClick={start}><Plus size={14} aria-hidden />New answer</Button>
  return (
    <MessagesPage title="Templates" kind={narrow ? 'page' : 'sheet'} actions={button}>
      <GridDensityProvider value="compact"><Body page={page} narrow={narrow} held={held} current={current} setCurrent={setCurrent} open={open} setOpen={setOpen} newButton={button} /></GridDensityProvider>
    </MessagesPage>
  )
}

interface Page { rows: TemplateView[] | null; error: string | null; aiHeld: string | null; take: (rows: TemplateView[]) => void; refresh: () => Promise<void> }
function useTemplates(): Page {
  const { status } = useAuth()
  const [read, setRead] = useState<{ rows: TemplateView[] | null; error: string | null }>({ rows: null, error: null })
  const [aiHeld, setAiHeld] = useState<string | null>(null)
  const refresh = useCallback(async () => { const answer = await get<{ templates: TemplateView[] }>(PATH); setRead((was) => ({ rows: answer.data?.templates ?? was.rows, error: answer.error })) }, [])
  useEffect(() => {
    if (status !== 'authed') return
    void refresh()
    void get<AutomationView>(auto.page).then((answer) => setAiHeld(answer.data ? answer.data.state.aiHeld ?? null : 'Nexus does not know if the AI is on.'))
  }, [status, refresh])
  const take = useCallback((rows: TemplateView[]) => setRead({ rows, error: null }), [])
  return { ...read, aiHeld, take, refresh }
}

function LanguageMark({ row, language }: { row: TemplateView; language: MessageLanguage }) {
  const state = stateOf(row, language)
  const help = stateHelp(state, language)
  return <span className={s.mark} data-state={state} title={help} role="img" aria-label={help}>{state === 'ok' ? <Check size={14} strokeWidth={2.5} aria-hidden /> : (state === 'old' ? 'Old' : 'No')}</span>
}

function Body({ page, narrow, held, current, setCurrent, open, setOpen, newButton }: { page: Page; narrow: boolean; held: string | null; current: string | null; setCurrent: (id: string | null) => void; open: boolean; setOpen: (open: boolean) => void; newButton: React.ReactNode }) {
  const { rows, error, aiHeld, take, refresh } = page
  const { toast } = useToast()
  const offer = useOffer()
  const now = useNow(60_000)
  usePageKeys(narrow ? null : OPEN_KEY)
  const [filter, setFilter] = useState<Filter>({ topic: null, todo: false, q: '' })
  const [drafts, setDrafts] = useState<Record<string, EditorDraft>>({})
  const all = useMemo(() => rows ?? [], [rows])
  const shown = useMemo(() => filterRows(all, filter), [all, filter])
  const id = current === NEW ? NEW : all.some((r) => r.id === current) ? current! : all[0]?.id ?? NEW
  const row = id === NEW ? null : all.find((r) => r.id === id) ?? null
  const draft = drafts[id] ?? draftOf(row)
  const unsaved = useMemo(() => new Set(Object.entries(drafts).filter(([key, d]) => key !== NEW && Object.keys(changesOf(all.find((r) => r.id === key) ?? null, d)).length).map(([key]) => key)), [drafts, all])
  const forget = (key: string) => setDrafts(({ [key]: _gone, ...rest }) => rest)
  const change = (make: (draft: EditorDraft) => EditorDraft) => setDrafts((was) => ({ ...was, [id]: make(was[id] ?? draftOf(row)) }))

  const panel = useRef<HTMLElement>(null)
  const save = async (): Promise<string | null> => {
    const answer = await send<{ id: string; templates: TemplateView[] }>(row ? 'PATCH' : 'POST', row ? one(row.id) : PATH, { ...changesOf(row, draft), ...(row ? { version: row.version } : {}) })
    if (!answer.data) { if (answer.code === 'VERSION') await refresh(); return `Not saved. ${answer.error}` }
    take(answer.data.templates)
    forget(id)
    setCurrent(answer.data.id)
    setOpen(false)
    toast(`Saved: ${draft.name.trim()}`, 'success')
    // A new answer gets a new form, and Save is held: without this the focus fell to the top of the page.
    window.setTimeout(() => panel.current?.querySelector('input')?.focus(), 0)
    return null
  }
  const remove = async () => {
    if (!row) return
    const answer = await send<{ templates: TemplateView[] }>('DELETE', one(row.id))
    if (!answer.data) { toast(answer.error, 'danger', LONG); return }
    const next = all[all.indexOf(row) + 1] ?? all[all.indexOf(row) - 1] ?? null
    take(answer.data.templates)
    setCurrent(next?.id ?? null)
    setOpen(false)
    offer(`Deleted: ${row.name}.`, async () => { const back = await send<{ templates: TemplateView[] }>('DELETE', one(row.id, true)); if (back.data) { take(back.data.templates); setCurrent(row.id) } return back.error })
  }
  const copy = useCallback(async (r: TemplateView) => {
    const language = LANGUAGES.find((l) => r.texts[l]?.text)
    if (language && await copyWords(r.texts[language]!.text)) toast(`Copied: ${r.name}, ${languageName(language)}`, 'success'); else toast('The browser did not let Nexus copy. Open the answer and mark the words.', 'warning', LONG)
  }, [toast])

  const list = useMemo<ListRow[]>(() => shown.map((r) => ({ ...r, isOpen: r.id === id, unsaved: unsaved.has(r.id) })), [shown, id, unsaved])
  const columns = useMemo<ColDef<ListRow>[]>(() => [
    { ...still, colId: 'name', valueGetter: (p) => p.data && `${p.data.name}${p.data.unsaved ? ' (not saved)' : ''}`, headerName: 'Saved answer', flex: 1, minWidth: 188, cellRenderer: ({ data }: Cell) => data && <span className={s.two}><span className={s.strong} title={data.name}>{data.name}</span><span className={s.sub} title={firstWords(data.texts)}>{data.unsaved && <b className={s.unsaved}>Not saved yet · </b>}{firstWords(data.texts)}</span></span> },
    { ...still, colId: 'topic', field: 'topic', headerName: 'Topic', width: 92, cellRenderer: ({ data }: Cell) => data?.topic && <Tag tone="neutral">{TOPIC_WORDS[data.topic].words}</Tag> },
    { ...still, colId: 'shortcut', field: 'shortcut', headerName: 'Type this', width: 86, cellRenderer: ({ data }: Cell) => data?.shortcut && <Kbd>/{data.shortcut}</Kbd> },
    ...LANGUAGES.map((l): ColDef<ListRow> => ({ ...still, colId: l, headerName: l.toUpperCase(), headerTooltip: languageName(l), width: 48, sortable: false, cellRenderer: ({ data }: Cell) => data && <LanguageMark row={data} language={l} /> })),
    { ...still, ...integerColumn<ListRow>('used30'), colId: 'used', headerName: 'Used', headerTooltip: 'In the last 30 days', width: 84, sort: 'desc' },
    actionsColumn<ListRow>({ primary: { label: 'Copy', onClick: (r) => void copy(r), ariaLabel: (r) => `Copy ${r.name}` } }),
  ], [copy])

  const rowClicked = useCallback((e: { event?: Event | null; data?: ListRow }) => { if (e.data && !(e.event?.target as HTMLElement).closest('button')) setCurrent(e.data.id) }, [setCurrent])
  const none = all.length === 0
  const noRows = useCallback(() => <EmptyState title={none ? 'There is no saved answer yet' : 'No answer fits'} description={none ? 'Press “New answer” and write the first one.' : 'Take a filter away, or search for another word.'} />, [none])
  const chips = topicChips(all)
  const bar = (
    <div className={s.chips} role="group" aria-label="Topic">
      <FilterChip pressed={!filter.topic && !filter.todo} count={all.length} onClick={() => setFilter({ ...filter, topic: null, todo: false })}>All</FilterChip>
      {chips.map((t) => <FilterChip key={t.id} pressed={filter.topic === t.id} count={t.count} onClick={() => setFilter({ ...filter, topic: filter.topic === t.id ? null : t.id })}>{t.words}</FilterChip>)}
      <FilterChip pressed={filter.todo} count={all.filter(needsHand).length} onClick={() => setFilter({ ...filter, todo: !filter.todo })}>To do</FilterChip>
    </div>
  )
  const search = <Input {...(narrow ? { touch: true } : { size: 'sm' })} leadingIcon={<Search size={14} aria-hidden />} value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} placeholder="Search" aria-label="Search the answers" fieldClassName={narrow ? undefined : s.search} />
  const editor = <Editor key={id} row={row} draft={draft} onDraft={change} now={now} held={held} aiHeld={aiHeld} touch={narrow} onSave={save} onDelete={() => void remove()} onCancel={id === NEW && (narrow || all.length > 0) ? () => { forget(NEW); setCurrent(null); setOpen(false) } : null} />
  const banner = error && <Banner tone="danger" title="The saved answers could not be read." action={<Button size="sm" touch={narrow} onClick={() => void refresh()}>Try again</Button>}>{error}</Banner>

  if (!rows) return <div className={s.phone} data-messages-area="">{banner || <div className={s.waiting} aria-busy="true" aria-label="The answers are being read">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} height={42} radius={8} />)}</div>}</div>
  if (narrow) return (
    <div className={s.phone} data-messages-area="">
      {banner}{newButton}
      <GridCardList<TemplateView>
        label="Saved answers" rows={shown} rowId={(r) => r.id} touch search={search} count={<><b>{shown.length}</b> {shown.length === 1 ? 'answer' : 'answers'}</>} beforeHeader={bar}
        columns={[{ colId: 'name', headerName: 'Name', field: 'name' }, { colId: 'topic', headerName: 'Topic' }, { colId: 'text', headerName: 'Text' }, { colId: 'act', headerName: 'Action' }]}
        fields={{
          name: { role: 'title' }, topic: { role: 'aside', draw: (r) => r.topic && <Tag tone="neutral">{TOPIC_WORDS[r.topic].words}</Tag> }, text: { role: 'subtitle', draw: (r) => <span className={s.clip}>{firstWords(r.texts)}</span> },
          act: { role: 'footer', draw: (r) => <Button touch onClick={() => { setCurrent(r.id); setOpen(true) }} aria-label={`Open ${r.name}`}>Open</Button> },
        }}
      />
      {open && <Modal open size="lg" onClose={() => setOpen(false)} title={row?.name ?? 'New answer'}>{editor}</Modal>}
    </div>
  )
  return (
    <div className={s.page} data-messages-area="" data-messages-fill=""><PageMark is="messages" />
      <div className={s.list}>
        {banner}
        <GridCard dock toolbar={<GridToolbar right={search}>{bar}</GridToolbar>} footer={<GridSheetFooter count={shown.length === all.length ? plural(all.length, 'answer') : `${shown.length} of ${plural(all.length, 'answer')}`} hints={HINTS} />}>
          <NexusGrid<ListRow>
            fill rows="two-line" rowData={list} getRowId={rowId} columnDefs={columns} suppressCellFocus={false} rowClassRules={rowClass}
            onRowClicked={rowClicked}
            noRowsOverlayComponent={noRows}
          />
        </GridCard>
      </div>
      <aside ref={panel} className={s.editor} aria-label={row?.name ?? 'New answer'}>{editor}</aside>
    </div>
  )
}
