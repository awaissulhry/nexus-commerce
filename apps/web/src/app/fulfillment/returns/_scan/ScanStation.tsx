'use client'

/**
 * Returns › Scan in: the station for the warehouse and the phone. Three actions, no mouse: scan · a number (the grade) · Enter. Left what
 * must be in the parcel, big; in the middle the grade; at the right, in words, what "Done" does, before it does it. The cursor goes back
 * to the scan field after each step, so the next scan always lands. Enter pays only where Rules says "by itself".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Volume2, VolumeX } from 'lucide-react'
import type { CheckDone, CheckId, FindAnswer, GradeId, OddId, StationToday, StationView } from '@nexus/shared/returns'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, EmptyState, useNarrow } from '@/design-system/components'
import { CameraScan, confirmFeedback, ScanInput, type FeedbackKind } from '@/design-system/floor'
import { LiveNote } from '@/design-system/patterns'
import { Button, Skeleton, Toggle } from '@/design-system/primitives'
import { useCommandKey } from '@/lib/command-key'
import { AreaPage } from '../../_area/AreaShell'
import { useAnswer } from '../../../insights/_lib/useAnswer'
import { copyWords } from '../../../messages/_lib/clipboard'
import { useAddress } from '../_lib/address'
import { DESK, deskOf, press, read } from '../_lib/api'
import { useTold } from '../_lib/useTold'
import { usePress } from '../_asks/ask'
import { useReturns } from '../_shell/ReturnsShell'
import { openReturn } from '../_window/returnDoor'
import { changedReturn } from '../_window/useReturn'
import { camera } from './camera'
import { DoesSide, PhoneBar } from './DoesSide'
import { GradeSide } from './GradeSide'
import { ItemSide } from './ItemSide'
import { LastOne, Next, Ready, type LastDone } from './Ready'
import { checkBody, doneWords, enterMayDo, missing, noPhotoYet, NOTHING_GIVEN, paysNow, pieceOf, readScan, splitUnit, joinUnit, unitsOf, type Given, type PayChoice, type Unit } from './stationModel'
import { UnknownParcel } from './UnknownParcel'
import { useStationKeys } from './useStationKeys'
import s from './scan.module.css'

const SOUND = 'nexus:returns:station-sound'
const KEYS = ['id'] as const
interface Table { view: StationView; units: Unit[]; at: number; given: Record<string, Given>; pay: PayChoice; note: boolean; photos: Record<string, string[]>; /** Its bar code was read: it is the right item. */ seen: boolean; /** It was asked for a photo once: the next Done goes on without one. */ asked: boolean }
const tableOf = (view: StationView): Table => ({
  view, units: unitsOf(view.row.pieces), at: 0, given: {}, note: view.note.picked, seen: false, asked: false,
  // "Yes, pay it" stands ready only where Rules says "by itself"; the page of a channel is offered, it moves no money.
  pay: view.pay.mode === 'THERE' ? 'yes' : view.pay.picked ? 'yes' : null, photos: Object.fromEntries(view.row.pieces.map((p) => [p.id, p.photos])),
})

export function ScanStation() {
  const { authed, live, tick, refresh, has, acts } = useReturns()
  const narrow = useNarrow()
  const told = useTold()
  const [{ id }, go] = useAddress(KEYS)
  const today = useAnswer<StationToday>(authed ? `${DESK}/today` : null, tick)
  const [table, setTable] = useState<Table | null>(null)
  const [reading, setReading] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ title: string; words: string } | null>(null)
  const [choice, setChoice] = useState<FindAnswer | null>(null)
  const [last, setLast] = useState<LastDone | null>(null)
  const [sound, setSound] = useState(true)
  const [cam, setCam] = useState(false)
  const field = useRef<HTMLDivElement>(null)
  const item = useRef<HTMLElement>(null)
  const { busy, run } = usePress()
  const key = useCommandKey()
  useEffect(() => { try { setSound(localStorage.getItem(SOUND) !== 'off') } catch { /* no storage: sound on */ } }, [])
  const setSoundKept = (on: boolean) => { setSound(on); try { localStorage.setItem(SOUND, on ? 'on' : 'off') } catch { /* only for now */ } if (on) confirmFeedback('success', {}) ; focus() }

  const focus = useCallback(() => { window.setTimeout(() => { if (!document.querySelector('[role="dialog"][aria-modal="true"]')) field.current?.querySelector('input')?.focus({ preventScroll: true }) }, 0) }, [])
  const say = useCallback((kind: FeedbackKind) => confirmFeedback(kind, { target: item.current ?? field.current, muted: !sound }), [sound])
  const loud = useCallback((title: string, words: string) => { setProblem({ title, words }); confirmFeedback('error', { target: field.current, muted: !sound }) }, [sound])

  // ── The parcel on the table stands in the address ──
  const kept = useRef(new Map<string, Promise<{ data: StationView | null; error: string | null }>>())
  const ask = useCallback((returnId: string, fresh = false) => {
    if (!fresh && kept.current.has(returnId)) return kept.current.get(returnId)!
    const work = read<StationView>(deskOf(returnId, '/station')).then((answer) => ({ data: answer.data, error: answer.error }))
    kept.current.set(returnId, work)
    // An answer from before is used once and only while it is young: the stock moves.
    window.setTimeout(() => { if (kept.current.get(returnId) === work) kept.current.delete(returnId) }, 20_000)
    return work
  }, [])
  const put = useCallback((returnId: string | null) => { setProblem(null); setChoice(null); go({ id: returnId }); focus() }, [go, focus])
  const shown = table?.view.row.id ?? null
  useEffect(() => {
    if (!id) { setTable(null); setReading(null); return }
    if (id === shown) return
    let gone = false
    setReading(id)
    void ask(id).then(({ data, error }) => {
      kept.current.delete(id)
      if (gone) return
      setReading(null)
      if (data) { setTable(tableOf(data)); key.forget(); focus() } else { setTable(null); loud('This return could not be read', error ?? 'Try again.') }
    })
    return () => { gone = true }
  }, [id, shown, ask, focus, loud, key])
  const waits = useMemo(() => (today.data?.next ?? []).filter((row) => row.id !== id), [today.data, id])
  const first = waits[0]?.id
  useEffect(() => { if (table && first) void ask(first) }, [table, first, ask])

  // ── What the person says about the piece in the hand ──
  const unit = table?.units[table.at] ?? null
  const given = table && unit ? table.given[unit.key] ?? NOTHING_GIVEN : NOTHING_GIVEN
  const change = useCallback((next: Partial<Given>) => setTable((t) => {
    if (!t) return t
    const own = t.units[t.at]
    return { ...t, given: { ...t.given, [own.key]: { ...(t.given[own.key] ?? NOTHING_GIVEN), ...next } } }
  }), [])
  const pickGrade = useCallback((grade: GradeId | null) => {
    // The four ticks start as the grade says: a new or like-new piece has everything.
    const all: CheckId[] = grade === 'NEW' || grade === 'LIKE_NEW' ? ['bag', 'labels', 'parts', 'works'] : ['parts']
    change({ grade, place: null, odd: null, found: null, ...(grade ? { checks: all } : {}) })
    setProblem(null)
  }, [change])
  const pickOdd = (odd: OddId | null) => { change({ odd, grade: null, place: null, ...(odd ? {} : { found: null }) }); setProblem(null); if (odd) say('warning'); focus() }

  const list = table ? table.units.map((u) => table.given[u.key]) : []
  const held = !table ? 'Scan a parcel first.' : busy ? 'One moment…' : table.view.held ?? missing(table.given[unit!.key], table.view.grades)
  const more = !!table && table.at < table.units.length - 1

  // ── Done ──
  const finish = (byKey: boolean) => {
    if (!table) return
    if (held) { if (!busy) loud(table.view.held ? 'This cannot be checked now' : 'Not finished', held); return }
    if (more) { setTable({ ...table, at: table.at + 1, seen: false }); say('success'); focus(); return }
    const open = table.units.findIndex((u) => missing(table.given[u.key], table.view.grades))
    if (open >= 0) { setTable({ ...table, at: open }); loud('One piece has no grade yet', 'Pick a grade for it.'); return }
    if (!table.asked && noPhotoYet(table.units, table.given, table.view, table.photos)) { setTable({ ...table, asked: true }); loud('No photo yet', 'A photo is the proof for a claim. Take one, or press Done once more to go on without it.'); return }
    if (byKey && !enterMayDo(table.view, list, table.pay)) { confirmFeedback('warning', { target: field.current, muted: !sound }); setProblem({ title: 'Enter does not pay', words: 'Press the blue button yourself: money that left cannot be taken back. Or pick “Later”.' }); return }
    const { view } = table
    const row = view.row
    // Opened inside the press: a browser stops a page that opens itself later.
    const there = view.pay.mode === 'THERE' && table.pay === 'yes' ? window.open('about:blank', '_blank') : null
    void run(async () => {
      const answer = await press<CheckDone>(deskOf(row.id, '/check'), checkBody(table.units, table.given, view, table.pay, table.note), key)
      changedReturn(row.id, row.order?.id)
      if (!answer.data) {
        there?.close()
        loud(answer.status === 0 ? 'Nobody knows if it was saved' : 'Nothing was saved', answer.status === 0 ? `${answer.error} Press Done once more: the same press is never done two times.` : answer.error ?? 'Try again.')
        if (answer.code === 'CHANGED') { const again = await ask(row.id, true); if (again.data) setTable(tableOf(again.data)) }
        return
      }
      const done = answer.data
      if (there) { if (done.there) { there.opener = null; there.location.replace(done.there.url) } else there.close() }
      if (done.copy) void copyWords(done.copy)
      const bad = done.done.some((line) => !line.ok)
      confirmFeedback(bad ? 'warning' : 'success', { target: field.current, muted: !sound })
      setLast({ done, name: row.pieces[0]?.name ?? row.number, size: row.pieces[0]?.size ?? null, number: row.number })
      told.done(`${row.pieces[0]?.name.split(',')[0] ?? row.number}${row.pieces[0]?.size ? ` ${row.pieces[0].size}` : ''}: ${bad ? 'done, but look at the lines below' : 'done'}.`, async () => (await undo(done)), bad ? 'warning' : 'success')
      put(null)
    })
  }
  const undo = async (done: CheckDone) => {
    const answer = await press(deskOf(done.returnId, '/check/undo'), { checkId: done.checkId })
    changedReturn(done.returnId)
    if (!answer.error) setLast(null)
    return answer.error
  }

  // ── A scan ──
  const scanned = useRef('')
  const scan = (code: string) => {
    setProblem(null); setChoice(null)
    if (table && table.view.row.order) {
      const right = pieceOf(code, table.view.row.pieces)
      if (right) {
        // The bar code of one of its pieces: that one is in the hand now.
        const at = table.units.findIndex((u) => u.itemId === right.id && missing(table.given[u.key], table.view.grades))
        setTable({ ...table, at: at >= 0 ? at : table.at, seen: true })
        say('success'); focus(); return
      }
    }
    const mine = (scanned.current = code)
    setReading(code)
    void read<FindAnswer>(`${DESK}/find?code=${encodeURIComponent(code)}`).then((answer) => {
      if (scanned.current !== mine) return
      setReading(null)
      if (!answer.data) { loud('This number could not be read', answer.error); return }
      const current = table?.view.row.order ? table.view.row : null
      const means = readScan(answer.data, current)
      if (means.kind === 'other') { change({ odd: means.odd, grade: null, place: null, found: { id: means.product.id, name: [means.product.name.split(',')[0], means.product.size].filter(Boolean).join(' '), image: means.product.image } }); loud('Wrong item', `This is ${[means.product.name.split(',')[0], means.product.colour, means.product.size].filter(Boolean).join(' ')}, not what must be in the parcel.`) }
      else if (means.kind === 'open') {
        if (table && list.some((g) => g?.grade || g?.odd) && means.row.id !== shown && problemOf.current !== code) { problemOf.current = code; loud('This parcel is not done', 'Press Enter to finish it. Scan the new one again to leave it as it was.'); return }
        problemOf.current = ''
        confirmFeedback('success', { target: field.current, muted: !sound }); put(means.row.id)
      } else if (means.kind === 'finished') { loud('This return is finished', `${means.row.number}: ${means.row.goods.words.toLowerCase()}, ${means.row.money.words.toLowerCase()}.`); setChoice(answer.data) }
      else if (means.kind === 'choose') { confirmFeedback('warning', { target: field.current, muted: !sound }); setChoice(answer.data) }
      else { loud('Nobody knows this number', means.answer.words); setChoice(answer.data) }
    })
    focus()
  }
  const problemOf = useRef('')

  useStationKeys({ on: !!table && !!table.view.row.order && !busy, field, grade: given.grade, onGrade: (grade) => { if (table?.view.held) loud('This cannot be checked now', table.view.held); else { pickGrade(grade); focus() } }, onEnter: () => finish(true), onLeave: () => put(null) })

  const words = table ? (more ? 'Next piece' : doneWords(table.view, list, table.pay)) : 'Done'
  const pays = !!table && !more && !!paysNow(table.view, list, table.pay)
  const enterSign = !held && (more || !pays || !!table?.view.pay.picked)
  const size = narrow ? 'md' as const : 'sm' as const
  const unknown = !!table && !table.view.row.order
  /** The three columns stand there: then the words stand beside the button, and nothing on the table moves. */
  const working = !!table && !unknown && !choice
  const wrong = problem && <Banner tone="danger" title={problem.title} action={<Button size="sm" onClick={() => { setProblem(null); focus() }}>OK</Button>}>{problem.words}</Banner>
  return (
    <AreaPage
      title="Scan in"
      actions={<><span className={s.sound}><Toggle size="sm" checked={sound} onChange={setSoundKept} aria-label="Sound on every scan" />{sound ? <Volume2 size={14} aria-hidden /> : <VolumeX size={14} aria-hidden />} Sound</span><LiveNote updatedAt={today.at} live={live} pollSeconds={60} failed={!!today.error && !!today.data} reading={today.reading} onRefresh={refresh} /></>}
    >
      <div className={s.page} data-returns-grow="">
        <div className={s.top}>
          <div className={s.field} ref={field}>
            <ScanInput label="Scan the order, the return number, the tracking, the EAN or the SKU" hideLabel keepFocus={!narrow} keyboardLabel={narrow ? 'Type' : undefined} placeholder={narrow ? 'Scan or type' : 'Scan or type: order, return, tracking, EAN or SKU'} scannedLabel={(code) => `Read ${code}`} onScan={scan} />
            <Button size={size} touch aria-label="Scan with the camera" aria-pressed={cam} active={cam} onClick={() => setCam(!cam)}><Camera size={18} aria-hidden />{narrow ? null : 'Camera'}</Button>
          </div>
          <div className={s.today}>
            {today.data ? <StageBar label="Today" title="Today" size="sm" percent={false} summary={<><b>{today.data.checked}</b> of {today.data.checked + today.data.waiting} checked{today.data.secondsEach !== null && <> · about <b>{today.data.secondsEach} s</b> each</>}</>} segments={[{ id: 'd', label: 'Checked', value: today.data.checked, tone: 'good' }, { id: 'w', label: 'Here, not checked', value: today.data.waiting, tone: 'warn' }]} /> : <Skeleton height={40} radius={10} />}
          </div>
        </div>
        {/* Always there: when the camera cannot start, the part closes itself and says why. */}
        <CameraScan open={cam} onOpenChange={(open) => { setCam(open); if (!open) focus() }} trigger="none" stayOpen scanner={camera} hint={null} className={s.camera} onScan={scan} />
        {!working && wrong}
        {today.error && !today.data && !table && <Banner tone="danger" title="The station could not be read" action={<Button size="sm" onClick={today.again}>Try again</Button>}>{today.error}</Banner>}
        {!has('returns.process') && <Banner tone="info" title="You can look, not check">Ask an owner for the right to work on returns.</Banner>}
        {choice ? (
          <UnknownParcel answer={choice} touch={narrow} onOpen={(returnId) => put(returnId)} onWindow={(returnId) => openReturn(returnId)} onClose={() => { setChoice(null); setProblem(null); focus() }} />
        ) : reading && !table ? <div className={s.three} aria-busy="true"><Skeleton height={520} radius={14} /><Skeleton height={520} radius={14} /><Skeleton height={520} radius={14} /></div>
          : !table ? (id ? null : <><LastOne last={last} touch={narrow} onUndo={undo} onOpen={(returnId) => openReturn(returnId)} /><Ready today={today.data} touch={narrow} onOpen={put} /></>)
            : unknown ? <UnknownParcel row={table.view.row} touch={narrow} onOpen={(returnId) => { kept.current.delete(returnId); setTable(null); put(returnId) }} onWindow={(returnId) => openReturn(returnId)} onClose={() => put(null)} /> : (
              <div className={s.three} data-busy={busy || undefined}>
                <section className={s.col} data-part="item" aria-label="The right item" ref={item}>
                  <ItemSide notes={table.view.teamNotes ?? []} swap={table.view.swap ?? null} row={table.view.row} unit={unit!} seen={table.seen} odd={given.odd} touch={narrow} held={table.view.held} onOdd={pickOdd} onOpen={() => openReturn(table.view.row.id)} />
                </section>
                <section className={s.col} data-part="grade" aria-label="How is it?">
                  <GradeSide
                    view={table.view} units={table.units} at={table.at} given={given} photos={table.photos[unit!.itemId] ?? []} touch={narrow}
                    onGrade={(grade) => { pickGrade(grade); focus() }} onOdd={pickOdd} onChange={change} onFocus={focus}
                    onPhotos={(urls) => { setTable((t) => (t ? { ...t, photos: { ...t.photos, [unit!.itemId]: urls } } : t)); focus() }} onFail={(why) => loud('The photo was not saved', why)}
                    onAt={(at) => { setTable({ ...table, at }); focus() }} onSplit={(one) => { setTable({ ...table, units: one ? splitUnit(table.units, unit!.key) : joinUnit(table.units, unit!.itemId), given: {}, at: 0 }); focus() }}
                  />
                </section>
                <section className={s.col} data-part="does" aria-label="What Done does">
                  <DoesSide wrong={narrow ? null : wrong} view={table.view} given={given} list={list} pay={table.pay} note={table.note} words={words} held={held} more={more} waits={waits.length} busy={busy} enter={enterSign} payHint={pays && !table.view.pay.picked} touch={narrow} onPay={(pay) => { setTable({ ...table, pay }); setProblem(null); focus() }} onNote={(note) => { setTable({ ...table, note }); focus() }} onDone={() => finish(false)} />
                </section>
                {narrow && <PhoneBar wrong={wrong} view={table.view} given={given} list={list} pay={table.pay} note={table.note} words={words} held={held} busy={busy} onDone={() => finish(false)} />}
              </div>
            )}
        {table && waits.length > 0 && <Next rows={waits} onOpen={put} />}
        {!table && !choice && !reading && today.data && !today.data.waiting && !last && <EmptyState title="No parcel waits" description="Scan a parcel, or type its number." action={<Button onClick={() => acts.make()}>Make a return by hand</Button>} />}
      </div>
    </AreaPage>
  )
}
