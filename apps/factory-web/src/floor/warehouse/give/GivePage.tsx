'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../../lib/api/client'
import { baseLocaleOf, isFloorLocale } from '../../../lib/i18n/locales'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { useLiveChanges } from '../../../record-panels/live'
import { zxingCamera } from '../../camera'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { undoStore } from '../../basket/undo/store'
import { PHONE_PATHS } from '../../frame/phone-nav'
import { readScan } from '../../scan/scan-model'
import { fetchWalk, keptWalk, pickOrKeep, substituteOrKeep } from '../../tasks/issue/picklist/api'
import { stopBody, stopBounds, stopKey, takesWhole, type Walk, type WalkStop } from '../../tasks/issue/picklist/model'
import { queuedView } from '../../tasks/shared/queued'
import type { TaskProblem } from '../../tasks/shared/task-api'
import type { CameraSaid } from '../../tasks/pack/phone/view/PackCamera'
import { keptHome, takeBack, tellOffice } from '../api'
import { doneOf, giveLines, giveScan, GIVE_UNDO_MS, linesInOrder, refusedWords, shownFirst, togetherBody, togetherOf, type Together, leftHere, type GiveLine } from '../model'
import { amount, WAREHOUSE_NS } from '../view/parts'
import { GiveView, type GiveAction, type GiveViewModel } from './GiveView'

/**
 * `/floor/give?work=<id>` — give the material of one work: scan the thing (or its shelf) and it is given, no other press. What is given is the
 * issue of the work's own walk through the store (tasks/issue/picklist), so its rules hold: a hide whole, a lot from its shelf, never what is on
 * hold. With no network a scan is kept on the phone under its own id and the page says "saved", never "given". What is short is said with what
 * one can do: scan another lot of it, or tell the office. Undo takes the last one back, for the minutes the office allows.
 */

const SAID_MS = 6_000
/** A missed live hint: read again this often while in view. */
const EVERY_MS = 30_000

type Load = 'loading' | 'ready' | 'offline' | 'unavailable' | 'notFound'
interface Last {
  readonly words: string
  /** The office's move; null while it still waits on the phone. */
  readonly moveId: string | null
  readonly clientEventId: string | null
  /** Kept with no network at all: nobody was asked, so Undo takes it out of the phone again. */
  readonly unsent?: boolean
  /** A substitute somebody approved: once the office has it, it stays with the work. */
  readonly stays?: boolean
  readonly at: number
}

export function GivePage() {
  const store = useFloor()
  const router = useFloorRouter()
  const work = useSearchParams().get('work') ?? ''
  const t = useT(WAREHOUSE_NS)
  const tu = useT('floor-issue')
  const feedback = useConfirmFeedback()
  const { me, api, online, queue, queueSnapshot, floorLocale: locale, sessionEnded } = store
  const { frame, onFrame } = store.frame('tile.pick', { showHome: me?.device.mode !== 'PHONE' })
  const deviceId = store.device?.device.id ?? null
  const can = me?.permissions.includes('inventory.issue') ?? false
  const row = keptHome(me?.worker.id ?? null)?.give?.rows.find((entry) => entry.workOrderId === work) ?? null

  const [load, setLoad] = useState<Load>('loading')
  const [walk, setWalk] = useState<Walk | null>(null)
  const [said, setSaid] = useState<CameraSaid | null>(null)
  const [last, setLast] = useState<Last | null>(null)
  const [undoing, setUndoing] = useState(false)
  const [open, setOpen] = useState<WalkStop | null>(null)
  /** The hides of a substitute that are in the hand already. */
  const [gathered, setGathered] = useState<ReadonlySet<string>>(new Set())
  const [other, setOther] = useState<string | null>(null)
  const [told, setTold] = useState<Readonly<Record<string, 'sending' | 'told' | 'saved' | 'failed'>>>({})
  const [now, setNow] = useState(() => Date.now())
  /** The things on their way: a second scan of the same one before the answer is no second give. */
  const going = useRef(new Set<string>())
  const current = useRef(work)
  current.current = work

  const read = useCallback(async () => {
    if (!work) return setLoad('notFound')
    const fromPhone = () => {
      const kept = keptWalk(work)
      setWalk(kept?.value ?? null)
      setLoad(kept ? 'ready' : 'offline')
    }
    if (!navigator.onLine) return fromPhone()
    const answer = await fetchWalk(api, work)
    if (current.current !== work) return
    if (answer.ok) {
      setWalk(answer.value)
      return setLoad('ready')
    }
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    if (answer.problem.kind === 'offline') return fromPhone()
    setLoad((before) => (before === 'ready' ? before : answer.problem.kind === 'notFound' ? 'notFound' : 'unavailable'))
  }, [api, work, sessionEnded])

  // Everything of another work is gone with it.
  useEffect(() => {
    setLoad('loading')
    setWalk(null)
    setLast(null)
    setSaid(null)
    setTold({})
    setGathered(new Set())
    setOpen(null)
  }, [work])
  // What waited on the phone went to the office: the walk is read again.
  const recorded = queueSnapshot.items.filter((item) => item.state === 'recorded' && item.kind === 'inventory.pick.issue').length
  useEffect(() => void (can ? read() : undefined), [read, can, online, recorded])
  useLiveChanges({ onChange: (change) => (change.type === 'inventory.issued' || change.type === 'inventory.returned' ? void read() : undefined), onReconnect: () => void read() }, can && online)
  useEffect(() => {
    const beat = window.setInterval(() => (document.visibilityState === 'visible' ? void read() : undefined), EVERY_MS)
    const clock = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => {
      window.clearInterval(beat)
      window.clearInterval(clock)
    }
  }, [read])
  useEffect(() => {
    if (!said || said.tone === 'bad') return
    const timer = window.setTimeout(() => setSaid(null), SAID_MS)
    return () => window.clearTimeout(timer)
  }, [said])

  const { walk: rest, taken } = useMemo(() => leftHere(walk, queueSnapshot.items), [walk, queueSnapshot.items])
  const lines = useMemo(() => (rest ? linesInOrder(giveLines(rest, taken)) : []), [rest, taken])
  const say = useCallback((tone: CameraSaid['tone'], title: string, body: string | null = null) => setSaid({ tone, title, body, at: Date.now() }), [])
  // Somebody else gave the substitute while its window was open: the window closes, it is never given as an ordinary thing.
  useEffect(() => {
    if (!open?.substitutionId || !walk || togetherOf(walk, open.substitutionId)) return
    setOpen(null)
    setGathered(new Set())
    say('saved', t('together.gone'), open.itemName)
  }, [open, walk, say, t])

  const refused = useCallback(
    (problem: TaskProblem) => {
      if (problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      say('bad', refusedWords(problem.kind === 'refused' ? problem.code : problem.kind, t, tu))
      void read()
    },
    [feedback, read, say, sessionEnded, t, tu],
  )

  /** A substitute goes whole, in one press (../model togetherOf). */
  const giveTogether = async (all: Together) => {
    const key = `together|${all.substitutionId}`
    if (all.held || going.current.has(key)) return
    going.current.add(key)
    const words = `${all.name} · ${amount(tu, all.total, all.uom, locale)}`
    try {
      const outcome = await substituteOrKeep(api, queue, online, deviceId, all.substitutionId, togetherBody(all))
      setOpen(null)
      if (outcome.kept) {
        feedback('success')
        say('saved', t('said.saved'), words)
        return setLast({ words, moveId: null, clientEventId: outcome.kept.clientEventId, unsent: !online, stays: true, at: Date.now() })
      }
      if (!outcome.answer.ok) return refused(outcome.answer.problem)
      setGathered(new Set())
      feedback('success')
      say('good', t('said.given'), words)
      setLast(null)
      await read()
    } finally {
      going.current.delete(key)
    }
  }
  /** One hide of a substitute is in the hand: all of them first, then the one press. */
  const gather = (stop: WalkStop) => {
    const all = rest && stop.substitutionId ? togetherOf(rest, stop.substitutionId) : null
    if (!all) return
    const now = new Set([...gathered, stopKey(stop)])
    setGathered(now)
    const done = all.stops.filter((entry) => now.has(stopKey(entry))).length
    feedback(done === all.stops.length ? 'success' : 'warning')
    if (all.held || done === all.stops.length) {
      setSaid(null)
      return setOpen(stop)
    }
    say('saved', t('together.scanned', { done, all: all.stops.length }), t('together.more'))
  }

  /** One thing goes: the whole of what the walk takes there, or less when the person said so. */
  const give = async (stop: WalkStop, quantity?: number) => {
    const key = stopKey(stop)
    if (going.current.has(key)) return
    going.current.add(key)
    const bounds = stopBounds(stop)
    const body = stopBody(stop, takesWhole(stop) ? undefined : { value: quantity ?? bounds.suggested, decimals: 4 })
    const words = `${stop.itemName} · ${amount(tu, quantity ?? stop.quantity, stop.baseUom, locale)}`
    try {
      const outcome = await pickOrKeep(api, queue, online, deviceId, work, body)
      setOpen(null)
      if (outcome.kept) {
        feedback('success')
        say('saved', t('said.saved'), words)
        return setLast({ words, moveId: null, clientEventId: outcome.kept.clientEventId, unsent: !online, at: Date.now() })
      }
      if (!outcome.answer.ok) return refused(outcome.answer.problem)
      feedback('success')
      say('good', t('said.given'), words)
      setLast({ words, moveId: outcome.answer.value.moveId, clientEventId: null, at: Date.now() })
      await read()
    } finally {
      going.current.delete(key)
    }
  }

  /** Not on the list: another lot of the same material, taken where it lies. The office says if this work needs it. */
  const giveOther = async (code: string) => {
    if (!online) {
      feedback('warning')
      return say('bad', t('said.needsNetwork'))
    }
    if (going.current.has(code)) return
    going.current.add(code)
    try {
      const outcome = await pickOrKeep(api, queue, online, deviceId, work, { code })
      setOther(null)
      if (outcome.kept) return setLast({ words: code, moveId: null, clientEventId: outcome.kept.clientEventId, unsent: !online, at: Date.now() })
      if (!outcome.answer.ok) return refused(outcome.answer.problem)
      feedback('success')
      say('good', t('said.given'), code)
      setLast({ words: code, moveId: outcome.answer.value.moveId, clientEventId: null, at: Date.now() })
      await read()
    } finally {
      going.current.delete(code)
    }
  }

  const onCode = (code: string) => {
    if (!me || !walk || me.notice.blocksScans) return
    const what = giveScan(rest, taken, readScan(code, me.scanTag))
    switch (what.kind) {
      case 'give':
        // Another material than the work asked for: it is said first, because it does not come back.
        if (shownFirst(what.stop)) {
          if (what.stop.hideId !== null) return gather(what.stop)
          feedback('warning')
          setSaid(null)
          return setOpen(what.stop)
        }
        return void give(what.stop)
      case 'held':
        feedback('error')
        return say('bad', t(`held.${what.why}`))
      case 'scanTheThing':
        feedback('warning')
        return say('bad', t('said.scanTheThing', { count: what.things }))
      case 'other':
        return void giveOther(what.code)
      case 'wrong':
        feedback('error')
        return say('bad', t(`said.${what.why}`))
    }
  }

  // A give kept on the phone: once the office took it, its move is there and Undo works; refused, the page says so.
  const queued = last?.clientEventId ? queuedView(queueSnapshot, last.clientEventId) : null
  const lastMove = last?.moveId ?? (queued?.ticks === 'recorded' ? (queued.item?.result?.id ?? null) : null)
  const refusedLate = queued?.ticks === 'refused'
  useEffect(() => {
    if (!refusedLate) return
    say('bad', t('said.refusedLate'))
    void read()
  }, [refusedLate, read, say, t])

  const undo = async () => {
    if (undoing) return
    // Never sent: out of the phone, no network needed. Once a send named it, only the office's own Undo is true.
    if (!lastMove && last?.unsent && last.clientEventId && (await queue.takeOut(last.clientEventId))) {
      feedback('success')
      say('good', t('said.back'), last.words)
      return setLast(null)
    }
    if (!lastMove) return
    setUndoing(true)
    const answer = await takeBack(api, lastMove, newIdempotencyKey())
    setUndoing(false)
    if (!answer.ok) return refused(answer.problem)
    feedback('success')
    say('good', t('said.back'), last?.words ?? null)
    setLast(null)
    await read()
  }

  const tell = async (line: GiveLine) => {
    if (told[line.key] === 'sending') return
    setTold((before) => ({ ...before, [line.key]: 'sending' }))
    // The office reads its own language, whatever the phone speaks.
    const site = store.device?.defaultLocale
    const office = baseLocaleOf(isFloorLocale(site) ? site : 'en')
    const to = createTranslator(office, catalogueFor(office, WAREHOUSE_NS, 'office'))
    const unit = createTranslator(office, catalogueFor(office, 'floor-issue', 'office'))
    const words = to('tell.words', { thing: [line.name, line.colour].filter(Boolean).join(' '), quantity: amount(unit, line.short, line.uom, office), work: walk?.workOrder.number ?? '' })
    const outcome = await tellOffice(api, queue, online, words).catch(() => null)
    const state = outcome === null ? 'failed' : outcome.kept ? 'saved' : outcome.answer.ok ? 'told' : 'failed'
    feedback(state === 'failed' ? 'error' : 'success')
    setTold((before) => ({ ...before, [line.key]: state }))
  }

  const together = open?.substitutionId && rest ? togetherOf(rest, open.substitutionId) : null
  const onAction = (action: GiveAction) => {
    switch (action.type) {
      case 'code':
        return onCode(action.code)
      case 'open':
        setSaid(null)
        return setOpen(action.stop)
      case 'close':
        return setOpen(null)
      case 'gather':
        return setGathered((before) => new Set(before.has(stopKey(action.stop)) ? [...before].filter((key) => key !== stopKey(action.stop)) : [...before, stopKey(action.stop)]))
      case 'together':
        return together ? void giveTogether(together) : undefined
      case 'give':
        return void give(action.stop, action.quantity)
      case 'undo':
        return void undo()
      case 'other':
        return setOther(action.key)
      case 'tell':
        return void tell(action.line)
      case 'done':
        undoStore.close()
        return router.push(PHONE_PATHS.home)
      case 'retry':
        setLoad('loading')
        return void read()
    }
  }

  if (!me) return null
  const undoLeft = last ? Math.max(0, GIVE_UNDO_MS - (now - last.at)) : 0
  const model: GiveViewModel = {
    frame: { ...frame, title: t('give.title') },
    state: can ? load : 'noRight',
    head: { name: row?.basket ?? walk?.workOrder.number ?? row?.number ?? '', product: row?.product ?? null, pieces: row?.pieces ?? null, to: row?.to ?? null },
    notOpen: walk !== null && !walk.workOrder.issuable,
    lines,
    progress: doneOf(lines),
    said,
    scanHeld: me.notice.blocksScans,
    open,
    together,
    gathered,
    other,
    told,
    online,
    keptAt: !online ? (keptWalk(work)?.asOf ?? null) : null,
    last: last && undoLeft > 0 && !refusedLate && !(last.stays && !(last.unsent && queued?.ticks === 'saved')) ? { words: last.words, waits: lastMove === null, unsent: lastMove === null && last.unsent === true && queued?.ticks === 'saved', busy: undoing } : null,
  }
  return <GiveView key={work} model={model} onAction={onAction} onFrame={onFrame} camera={zxingCamera} />
}
