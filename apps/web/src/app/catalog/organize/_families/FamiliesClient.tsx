'use client'

/**
 * Products › Families (the old Organize page, same address).
 *
 *   Sort the sizes   left every size without a family, one line per colour; right the families. Tick or drag sizes: the family that
 *                    fits jumps to the top with the new sizes drawn in it; "Put 3 here" collects the change
 *   Found by Nexus   groups that belong together, the surest first, each with WHY
 *   Last changes     what was done, by whom, with Undo for 48 hours
 *
 * Changes wait in the bar at the bottom, over all three pages. Nothing changes before "Look" and "Do it", and then only Nexus
 * changes: a channel changes when a person publishes the family.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Plus, RefreshCw, Send } from 'lucide-react'
import { Banner, EmptyState, useNarrow } from '@/design-system/components'
import { LiveNote } from '@/design-system/patterns/LiveNote'
import { Button, Skeleton } from '@/design-system/primitives'
import { ProductsPublishDialog } from '@/app/products/_publication/dialog/ProductsPublishDialog'
import { useAuth } from '@/lib/auth/AuthProvider'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useRouter } from '@/lib/workspaces/navigation'
import { read, send } from '../../../products/_tabs/api'
import { plural } from '../../../products/_tabs/places'
import { setTabCounts } from '../../../products/_tabs/tabCounts'
import { ProductsTabs, TabsBand } from '../../../products/_tabs/TabsBand'
import { TabsPage, WithToasts } from '../../../products/_tabs/TabsPage'
import { useSay } from '../../../products/_tabs/useUndoBar'
import { DoneList } from './DoneList'
import { FamiliesTabs, type FamiliesView } from './FamiliesTabs'
import { FoundList } from './FoundList'
import { Look, Pic } from './Look'
import { SortSizes } from './SortSizes'
import { bestFor, changeIn, clock, goalOf, groupsOf, movesOf, type Change, type FamiliesPage, type Found, type Make } from './model'
import s from './families.module.css'

function Families() {
  const params = useSearchParams(), router = useRouter(), narrow = useNarrow()
  const asked = params?.get('view'), view: FamiliesView = asked === 'found' || asked === 'done' ? asked : 'sort'
  const { status, has } = useAuth(), say = useSay()
  const held = status === 'loading' ? 'Checking your access…' : has('products.edit') ? null : 'You do not have the right to change products. Ask an owner.'
  const [page, setPage] = useState<FamiliesPage | null>(null), [problem, setProblem] = useState<string | null>(null), [readAt, setReadAt] = useState<number | null>(null), [reading, setReading] = useState(false)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set()), [changes, setChanges] = useState<Change[]>([]), [makes, setMakes] = useState<Record<string, Make>>({})
  const [looking, setLooking] = useState(false), [busy, setBusy] = useState(false), [refused, setRefused] = useState<{ words: string | null; rows: Record<string, string> }>({ words: null, rows: {} })
  const [publishing, setPublishing] = useState<string[] | null>(null), [doneTick, setDoneTick] = useState(0)

  const run = useRef(0)
  const load = useCallback(async () => {
    const mine = ++run.current
    setReading(true)
    const answer = await read<FamiliesPage>('/catalog/families')
    if (mine !== run.current) return
    setReading(false)
    if (answer.data) {
      const next = answer.data
      setPage(next); setProblem(null); setReadAt(Date.now())
      setTabCounts({ found: next.found.length })
      // What another person moved meanwhile cannot wait here any more.
      const loose = new Set(next.loose.flatMap((l) => l.sizes.map((z) => z.id))), at = new Map(next.families.flatMap((f) => f.colours.flatMap((c) => c.sizes.map((z) => [z.id, f.id] as const))))
      setChanges((now) => now.filter((c) => (c.from === null ? loose.has(c.productId) : at.get(c.productId) === c.from)))
      setTicked((now) => new Set([...now].filter((id) => loose.has(id))))
    } else setProblem(answer.error)
  }, [])
  useEffect(() => { if (status === 'authed') void load() }, [status, load])
  const timer = useRef<number | null>(null)
  useInvalidationChannel(['product.updated', 'product.created', 'product.deleted'], () => { timer.current ??= window.setTimeout(() => { timer.current = null; void load() }, 1_200) })
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current) }, [])

  // The bar holds work that is not done: a closed tab asks first.
  const waiting = changes.length
  useEffect(() => {
    if (!waiting) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [waiting])

  const collect = useCallback((next: readonly Change[]) => { setChanges((now) => [...now.filter((c) => !next.some((n) => n.productId === c.productId)), ...next]); setRefused({ words: null, rows: {} }) }, [])
  const drop = useCallback((productId: string) => { setChanges((now) => now.filter((c) => c.productId !== productId)); setRefused((r) => ({ words: null, rows: Object.fromEntries(Object.entries(r.rows).filter(([id]) => id !== productId)) })) }, [])
  const put = useCallback((to: string) => {
    if (!page) return
    const picked = page.loose.flatMap((l) => l.sizes.filter((z) => ticked.has(z.id)).map((z) => ({ l, z })))
    if (!picked.length) return
    let goal = to
    if (to === 'new') {
      const key = picked[0].z.id, suggested = page.found.find((g) => g.make && g.looseIds.includes(key))?.make
      setMakes((m) => ({ ...m, [key]: suggested ?? { sku: `${picked[0].l.sku}-FAMILY`, name: picked[0].l.name } }))
      goal = `new:${key}`
    }
    collect(picked.map(({ l, z }) => changeIn(l, z, goal)))
    setTicked(new Set())
  }, [page, ticked, collect])
  const takeGroup = useCallback((g: Found): Change[] => {
    if (!page) return []
    const key = g.looseIds[0]
    if (g.make) setMakes((m) => ({ ...m, [key]: m[key] ?? g.make! }))
    const byId = new Map(page.loose.flatMap((l) => l.sizes.map((z) => [z.id, { l, z }] as const)))
    return g.looseIds.flatMap((id) => { const x = byId.get(id); return x ? [changeIn(x.l, x.z, g.familyId ?? `new:${key}`)] : [] })
  }, [page])

  const undoSession = useCallback(async (sessionId: string, changeId?: string): Promise<string | null> => {
    const answer = await send<{ undone: number; stays: { words: string }[] }>(`/catalog/families/done/${sessionId}/undo`, changeId ? { changeId } : {})
    setDoneTick((n) => n + 1)
    void load()
    emitInvalidation({ type: 'product.updated', meta: { source: 'families-undo' } })
    return answer.data === null ? answer.error : answer.data.stays.length ? answer.data.stays[0].words : null
  }, [load])
  const doIt = useCallback(async () => {
    setBusy(true); setRefused({ words: null, rows: {} })
    const answer = await send<{ sessionId: string; done: number; families: string[] }>('/catalog/families/do', movesOf(changes, makes))
    setBusy(false)
    if (answer.data === null) {
      const list = (answer.body?.problems ?? []) as Array<{ productId: string | null; words: string }>
      setRefused({ words: answer.error, rows: Object.fromEntries(list.flatMap((p) => (p.productId ? [[p.productId, p.words]] : []))) })
      return
    }
    const { sessionId, done, families } = answer.data
    setLooking(false); setChanges([]); setMakes({}); setDoneTick((n) => n + 1)
    void load()
    emitInvalidation({ type: 'product.updated', meta: { productIds: changes.map((c) => c.productId), source: 'families' } })
    say.done(`Done: ${plural(done, 'product')} moved. Undo is open for 48 hours in “Last changes”.`, () => undoSession(sessionId),
      <Button size="sm" onClick={() => setPublishing(families)}><Send size={12} aria-hidden /> Publish {families.length === 1 ? 'the family' : `${families.length} families`}…</Button>)
  }, [changes, makes, load, say, undoSession])
  const no = useCallback(async (g: Found) => {
    const show = page
    setPage((p) => p && { ...p, found: p.found.filter((x) => x.key !== g.key) })
    const answer = await send('/catalog/families/not', { key: g.key, productIds: g.looseIds, parentId: g.familyId })
    if (answer.error !== null) { setPage(show); say.failed(answer.error); return }
    say.done(`${[g.name, g.colour].filter(Boolean).join(', ')}: not a family. Nexus will not ask again.`, async () => { const back = await send('/catalog/families/not', { key: g.key, undo: true }); void load(); return back.error })
  }, [page, say, load])

  const best = useMemo(() => (page ? bestFor(page.loose, ticked) : undefined), [page, ticked])
  const groups = groupsOf(changes), photos = [...new Set(changes.map((c) => c.photo))].slice(0, 4)
  const again = <Button size="sm" onClick={() => void load()} heldReason={reading ? 'Nexus is looking now.' : null}><RefreshCw size={13} aria-hidden /> Look again</Button>
  const looked = page && readAt ? `Looked through ${plural(page.looked, 'product')} at ${clock(readAt)}` : 'Looking…'
  const band = <TabsBand title="Products" tabs={<ProductsTabs active="families" />} status={<LiveNote updatedAt={readAt} live failed={!!problem} reading={reading} onRefresh={() => { void load(); setDoneTick((n) => n + 1) }} />}
    actions={view === 'sort' ? <Button size="sm" heldReason={status === 'authed' && !has('products.create') ? 'You do not have the right to make a new product. Ask an owner.' : null} onClick={() => router.push('/products?new=1')}><Plus size={13} aria-hidden /> New product</Button> : undefined} />
  const end = view === 'sort' ? 'A size belongs to one family. Nothing on the channels changes here.' : view === 'found' ? <>{looked} {again}</> : 'Undo is open for 48 hours. After that: Settings, Change history.'

  return (
    <TabsPage band={band}>
      <FamiliesTabs at={view} found={page?.found.length ?? null} end={end} />
      <div className={s.page}>
        {!page && !problem ? <div className={s.wait} aria-busy="true" aria-label="Reading the families">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} height={72} />)}</div>
          : !page ? <EmptyState title="Nexus could not read the families" description={problem ?? undefined} action={<Button size="sm" onClick={() => void load()}>Try again</Button>} />
            : (
              <div className={s.body}>
                {problem && <Banner tone="warning" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>Could not refresh. {problem} You see what was read before.</Banner>}
                {view === 'sort' && <SortSizes page={page} ticked={ticked} onTicked={setTicked} changes={changes} best={best} held={held} onPut={put} onCollect={collect} onDrop={drop} />}
                {view === 'found' && <FoundList found={page.found} families={page.families} taken={changes} held={held} onTake={(list) => collect(list.flatMap(takeGroup))} onChange={(g) => { collect(takeGroup(g)); setLooking(true) }} onBack={(g) => g.looseIds.forEach(drop)} onNo={(g) => void no(g)} />}
                {view === 'done' && <DoneList tick={doneTick} held={held} onUndo={undoSession} />}
              </div>
            )}
        {changes.length > 0 && !(narrow && view === 'sort' && ticked.size > 0) && (
          <div className={s.tray} role="region" aria-label="What waits">
            {!narrow && <span className={s.trayPics} aria-hidden>{photos.map((p, i) => <Pic key={p ?? i} src={p} className={s.trayPic} />)}</span>}
            <b>{plural(changes.length, 'change')} {changes.length === 1 ? 'waits' : 'wait'}</b>
            {!narrow && <span>{plural(groups.length, 'family', 'families')}. Nothing is changed yet.</span>}
            <Button size={narrow ? 'md' : 'sm'} touch={narrow} variant="primary" heldReason={held} onClick={() => setLooking(true)}>Look and do it · {changes.length}</Button>
            {!narrow && <Button size="sm" onClick={() => setChanges((c) => { const last = c[c.length - 1]; return c.filter((x) => goalOf(x) !== goalOf(last) || x.kind !== last.kind || x.name !== last.name || x.colour !== last.colour) })}>Take back the last</Button>}
            <Button size={narrow ? 'md' : 'sm'} touch={narrow} onClick={() => { const old = changes; setChanges([]); say.done('All collected changes are thrown away.', async () => { setChanges(old); return null }) }}>Throw away</Button>
          </div>
        )}
      </div>
      {looking && page && <Look changes={changes} makes={makes} families={page.families} colours={page.colours} problems={refused.rows} problem={refused.words} busy={busy}
        onChange={(id, patch) => setChanges((now) => now.map((c) => (c.productId === id ? { ...c, ...patch } : c)))} onMake={(key, patch) => setMakes((m) => ({ ...m, [key]: { ...m[key], ...patch } }))}
        onDrop={drop} onClose={() => setLooking(false)} onDo={() => void doIt()} />}
      {publishing && <ProductsPublishDialog productIds={publishing} familyCount={publishing.length} onClose={() => setPublishing(null)} />}
    </TabsPage>
  )
}
export function FamiliesClient() { return <WithToasts><Families /></WithToasts> }
