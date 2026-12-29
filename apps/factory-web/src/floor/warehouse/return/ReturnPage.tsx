'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../../lib/api/client'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { zxingCamera } from '../../camera'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { useWhenGone } from '../../queue/when-gone'
import { PHONE_PATHS } from '../../frame/phone-nav'
import { fetchReturn, type DockReturn } from '../../tasks/returns-in/api'
import type { TaskProblem } from '../../tasks/shared/task-api'
import { tellOffice } from '../api'
import { officeLanguage } from '../office-words'
import { useOnePress } from '../one-press'
import { WAREHOUSE_NS } from '../view/parts'
import { goodsAreHere, goodsAreNotHere, readReturns, type Here, type HereBody, type ReturnList } from './api'
import { hereBody, setCount, waitedFor, type Counts } from './model'
import { ReturnView, type ReturnAction, type ReturnViewModel } from './ReturnView'
import { heldByNotice } from '../../model'

/**
 * `/floor/return`: what customers send back. The parcel says "Return #4": scanned, typed or tapped in the list it opens, and "The goods are here"
 * is one press with the pieces that came. Quality and the return's owner hear it by themselves. Undo is theirs for the office's few minutes.
 */

export function ReturnPage() {
  const asked = useSearchParams()
  // What was said of one return is never said of the next.
  return <OneReturn key={asked.get('id') ?? 'list'} />
}

function OneReturn() {
  const store = useFloor()
  const router = useFloorRouter()
  const asked = useSearchParams()
  const id = asked.get('id')
  const named = asked.get('code')
  const t = useT(WAREHOUSE_NS)
  const feedback = useConfirmFeedback()
  const { me, api, online, queue, presses, sessionEnded } = store
  const { frame, onFrame } = store.frame('tile.returnsin', { showHome: me?.device.mode !== 'PHONE' })
  const can = me?.permissions.includes('sales.returns.receive') ?? false

  const [state, setState] = useState<ReturnViewModel['state']>('loading')
  const [list, setList] = useState<ReturnList | null>(null)
  const [code, setCode] = useState<string | null>(named)
  const [dock, setDock] = useState<DockReturn | null>(null)
  const [counts, setCounts] = useState<Counts>({})
  const [boxes, setBoxes] = useState(1)
  const [damaged, setDamaged] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<Here | null>(null)
  const [told, setTold] = useState<ReturnViewModel['told']>(null)
  const [toldId, setToldId] = useState<string | null>(null)
  useWhenGone(store.queueSnapshot.items, toldId === null ? [] : [toldId], () => setTold((now) => (now === 'saved' ? 'told' : now)), () => setTold((now) => (now === 'saved' ? 'failed' : now)))
  const [now, setNow] = useState(() => Date.now())
  const undoKey = useRef<string | null>(null)

  const failedRead = useCallback(
    (found: TaskProblem) => {
      if (found.kind === 'signedOut') return void sessionEnded()
      setState((before) => (before === 'ready' ? before : found.kind === 'notFound' ? 'notFound' : found.kind === 'offline' ? 'offline' : 'unavailable'))
    },
    [sessionEnded],
  )
  const open = useCallback((returnId: string) => router.push(`/floor/return?id=${encodeURIComponent(returnId)}`), [router])
  const read = useCallback(async () => {
    if (id) {
      const answer = await fetchReturn(api, id)
      if (!answer.ok) return failedRead(answer.problem)
      setDock(answer.value)
      // What a person said stays, as long as it still comes.
      setCounts((before) => waitedFor(answer.value).reduce<Counts>((all, row) => (before[row.id] === undefined ? all : setCount(all, row, before[row.id]!)), {}))
      return setState(waitedFor(answer.value).length > 0 ? 'ready' : 'closed')
    }
    const answer = await readReturns(api, code ?? undefined)
    if (!answer.ok) return failedRead(answer.problem)
    setList(answer.value)
    setState('ready')
    // One return and no other: it opens.
    if (code !== null && answer.value.returns.length === 1) {
      feedback('success')
      // In the place of the list: Back goes home, not to a list that opens it again.
      router.replace(`/floor/return?id=${encodeURIComponent(answer.value.returns[0]!.id)}`)
    } else if (code !== null) feedback('warning')
  }, [api, code, failedRead, feedback, id, router])

  const press = useOnePress<HereBody, Here>({
    presses,
    of: me && id && dock ? { person: me.worker.id, what: 'return', id, path: `/floor/return?id=${encodeURIComponent(id)}`, name: dock.customerNumber ?? dock.number } : null,
    typed: { counts, boxes, damaged },
    kept: (kept) => {
      const typed = kept.typed as { readonly counts: Counts; readonly boxes: number; readonly damaged: boolean }
      setCounts(typed.counts)
      setBoxes(typed.boxes)
      setDamaged(typed.damaged)
      if (kept.refused !== undefined) setProblem(kept.refused)
    },
    send: (body, key) => goodsAreHere(api, id ?? '', body, key),
    done: (value) => {
      feedback('success')
      undoKey.current = null
      setNow(Date.now())
      setDone(value)
    },
    failed: (found) => failed(found),
    noAnswer: () => void feedback('warning'),
  })
  const { waits } = press
  useEffect(() => void (can && done === null && !waits ? read() : undefined), [read, can, online, done, waits])
  useEffect(() => {
    if (!done) return
    const clock = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(clock)
  }, [done])

  const failed = (found: TaskProblem): string | null => {
    if (found.kind === 'signedOut') {
      void sessionEnded()
      return null
    }
    feedback('error')
    const why = found.kind === 'refused' ? found.code : found.kind
    const own = t(`returns.refused.${why}`)
    const words = own === `returns.refused.${why}` ? t('returns.refused.other') : own
    setProblem(words)
    if (found.kind === 'conflict' || found.kind === 'invalid' || (found.kind === 'refused' && found.code === 'CHANGED')) void read()
    return words
  }
  const undo = async () => {
    if (!done || !id || undoing) return
    setUndoing(true)
    setProblem(null)
    undoKey.current ??= newIdempotencyKey()
    const answer = await goodsAreNotHere(api, id, done.receiptId, undoKey.current)
    setUndoing(false)
    if (!answer.ok) return void failed(answer.problem)
    feedback('success')
    setDone(null)
  }
  /** A parcel nobody waits for: the office reads what stands on it, in its own language. */
  const tell = async () => {
    setTold('sending')
    const office = await officeLanguage(store.device?.defaultLocale, store.floorLocale)
    const outcome = await tellOffice(api, queue, online, createTranslator(office, catalogueFor(office, WAREHOUSE_NS, 'office'))('tell.parcel', { code: code ?? '' })).catch(() => null)
    setToldId(outcome?.kept?.clientEventId ?? null)
    setTold(outcome === null ? 'failed' : outcome.kept ? 'saved' : outcome.answer.ok ? 'told' : 'failed')
  }

  const onAction = (action: ReturnAction) => {
    switch (action.type) {
      case 'code':
        setProblem(null)
        setTold(null)
        return setCode(action.code.trim() || null)
      case 'all':
        setTold(null)
        return setCode(null)
      case 'open':
        return open(action.id)
      case 'count':
        setProblem(null)
        return setCounts((before) => {
          const row = dock && waitedFor(dock).find((entry) => entry.id === action.lineId)
          return row ? setCount(before, row, action.count) : before
        })
      case 'boxes':
        return setBoxes((before) => Math.min(99, Math.max(1, before + action.by)))
      case 'damaged':
        return setDamaged((before) => !before)
      case 'here':
        setProblem(null)
        return dock ? press.say(hereBody(dock, counts, boxes, damaged)) : undefined
      case 'undo':
        return void undo()
      case 'tell':
        return void tell()
      case 'home':
        return router.push(PHONE_PATHS.home)
      case 'retry':
        setState('loading')
        return void read()
    }
  }

  if (!me) return null
  return (
    <ReturnView
      model={{
        frame: { ...frame, title: t('returns.title') }, state: can ? state : 'noRight', list: id ? null : list, code, dock: id ? dock : null, counts, boxes, damaged, online, waits, busy: press.busy ? 'here' : undoing ? 'undo' : null, problem, done,
        undoOpen: done !== null && now < Date.parse(done.undoUntil) - 5_000, told, scanHeld: heldByNotice(me.notice),
      }}
      camera={id ? undefined : zxingCamera}
      onAction={onAction}
      onFrame={onFrame}
    />
  )
}
