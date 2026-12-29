'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../../lib/api/client'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { useWhenGone } from '../../queue/when-gone'
import { PHONE_PATHS } from '../../frame/phone-nav'
import { TASK_ROUTES } from '../../tasks/routes'
import { unanswered, type TaskProblem } from '../../tasks/shared/task-api'
import { tellOffice } from '../api'
import { officeLanguage } from '../office-words'
import { amount, WAREHOUSE_NS } from '../view/parts'
import { itCame, itLeft, readPallet, takeItBack, type Pallet } from './api'
import { lessBody, setLess, type Less } from './model'
import { PalletView, type PalletAction, type PalletViewModel } from './PalletView'

/**
 * `/floor/pallet?id=<transfer>` — a pallet between our plants. Where it comes: "It came" is one press, and only what is missing is said. Where
 * it goes: "It left", once the office made its paper. It writes at once, so it needs the network; what the person said stays on the page until
 * it is back. Undo is theirs for the office's few minutes.
 */

export function PalletPage() {
  const store = useFloor()
  const router = useFloorRouter()
  const id = useSearchParams().get('id') ?? ''
  const t = useT(WAREHOUSE_NS)
  const feedback = useConfirmFeedback()
  const { me, api, online, queue, presses, sessionEnded } = store
  const { frame, onFrame } = store.frame('tile.receive', { showHome: me?.device.mode !== 'PHONE' })
  const can = me?.permissions.includes('inventory.transfers.hand') ?? false

  const [state, setState] = useState<PalletViewModel['state']>('loading')
  const [page, setPage] = useState<Pallet | null>(null)
  const [less, setLessNow] = useState<Less>({})
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState<PalletViewModel['busy']>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<PalletViewModel['done']>(null)
  const [told, setTold] = useState<PalletViewModel['told']>(null)
  const [toldId, setToldId] = useState<string | null>(null)
  useWhenGone(store.queueSnapshot.items, toldId === null ? [] : [toldId], () => setTold((now) => (now === 'saved' ? 'told' : now)), () => setTold((now) => (now === 'saved' ? 'failed' : now)))
  const [now, setNow] = useState(() => Date.now())
  /** The press sent last; `open`: nobody answered it, so nobody knows if it counted: the very same one goes again before anything is read. */
  const press = useRef<{ readonly side: Pallet['transfer']['side']; readonly body: Parameters<typeof itCame>[2]; readonly key: string; open: boolean } | null>(null)
  const undoKey = useRef<string | null>(null)
  /** It is on its way now; a page that was left still sends (../waiting-press.ts), so no state of it may say so. */
  const going = useRef(false)
  const stands = useRef(true)
  useEffect(() => {
    stands.current = true
    return () => void (stands.current = false)
  }, [])

  const read = useCallback(async () => {
    if (!id) return setState('notFound')
    const answer = await readPallet(api, id)
    if (answer.ok) {
      setPage(answer.value)
      // What a person said stays, as long as it is on the paper still.
      setLessNow((before) => answer.value.lines.reduce<Less>((all, line) => (before[line.id] === undefined ? all : setLess(all, line, before[line.id]!)), {}))
      return setState(answer.value.closed ? 'closed' : 'ready')
    }
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    setState((before) => (before === 'ready' ? before : answer.problem.kind === 'notFound' ? 'notFound' : answer.problem.kind === 'offline' ? 'offline' : 'unavailable'))
  }, [api, id, sessionEnded])
  const again = useRef<() => Promise<void>>(async () => undefined)
  /** A press nobody answered: the numbers are held until it is known, and it goes again by itself. */
  const [waits, setWaits] = useState(false)
  const person = me?.worker.id ?? null
  // Pressed before this page was loaded anew, and not answered: what was said stands as it was, and the very same press goes again.
  useEffect(() => {
    const kept = person === null || press.current ? null : presses.of(person, 'pallet', id)
    if (!kept) return
    const typed = kept.typed as { readonly less: Less; readonly side: Pallet['transfer']['side'] }
    setLessNow(typed.less)
    if (kept.refused !== undefined) {
      presses.refused(kept.key, true, kept.refused)
      return setProblem(kept.refused)
    }
    press.current = { side: typed.side, body: kept.body as Parameters<typeof itCame>[2], key: kept.key, open: true }
    setWaits(true)
  }, [presses, person, id])
  const known = page !== null
  useEffect(() => void (can && done === null ? (press.current?.open && known ? (online ? again.current() : undefined) : read()) : undefined), [read, can, online, done, known])
  useEffect(() => {
    if (!done) return
    const clock = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(clock)
  }, [done])

  /** The office reads its own language, whatever the phone speaks. */
  const tell = async (key: 'tell.pallet' | 'tell.palletBack', pallet: Pallet, missing: readonly { readonly name: string; readonly quantity: string; readonly uom: string }[]) => {
    setTold('sending')
    const office = await officeLanguage(store.device?.defaultLocale, store.floorLocale)
    const to = createTranslator(office, catalogueFor(office, WAREHOUSE_NS, 'office'))
    const unit = createTranslator(office, catalogueFor(office, 'floor-issue', 'office'))
    const things = missing.map((part) => `${part.name}, ${amount(unit, part.quantity, part.uom, office)}`).join('; ')
    const outcome = await tellOffice(api, queue, online, to(key, { number: pallet.transfer.number, plant: pallet.transfer.plant, things })).catch(() => null)
    setToldId(outcome?.kept?.clientEventId ?? null)
    setTold(outcome === null ? 'failed' : outcome.kept ? 'saved' : outcome.answer.ok ? 'told' : 'failed')
  }

  const failed = (found: TaskProblem): string | null => {
    if (found.kind === 'signedOut') {
      void sessionEnded()
      return null
    }
    feedback('error')
    const code = found.kind === 'refused' ? found.code : found.kind
    const own = t(`pallet.refused.${code}`)
    const words = own === `pallet.refused.${code}` ? t('pallet.refused.other') : own
    setProblem(words)
    if (found.kind === 'conflict' || (found.kind === 'refused' && found.code === 'CHANGED')) void read()
    return words
  }

  const say = async () => {
    if (!page || busy === 'undo' || going.current) return
    const { side, version } = page.transfer
    going.current = true
    setBusy('say')
    setProblem(null)
    const body = { version, less: side === 'COMES' ? lessBody(less) : [] }
    // The same press after an error is the same one still; other numbers are another.
    if (!press.current?.open) press.current = { side, body, key: press.current && JSON.stringify(press.current.body) === JSON.stringify(body) ? press.current.key : newIdempotencyKey(), open: true }
    const sent = press.current
    const kept = { key: sent.key, person: person ?? '', what: 'pallet', id, path: `/floor/pallet?id=${encodeURIComponent(id)}`, name: page.transfer.number, body: sent.body, typed: { less, side: sent.side }, at: new Date().toISOString() } as const
    if (person !== null) presses.keep({ ...kept, onItsWay: true }, () => void again.current())
    const answer = sent.side === 'COMES' ? await itCame(api, id, sent.body, sent.key) : await itLeft(api, id, sent.body.version, sent.key)
    going.current = false
    setBusy(null)
    if (!answer.ok) {
      // The session ended before it was taken: it goes when its person is signed in again.
      sent.open = unanswered(answer.problem) || answer.problem.kind === 'signedOut'
      setWaits(sent.open)
      // Said once: it is held, and it goes by itself, whatever page is open then.
      if (sent.open) {
        const mine = person === null || presses.keep(kept, () => void again.current())
        if (answer.problem.kind === 'signedOut') return void sessionEnded()
        if (!mine) {
          // As in ../delivery: another page of this press heard the yes.
          press.current = null
          setWaits(false)
          return void read()
        }
        return waits ? undefined : void feedback('warning')
      }
      return presses.refused(sent.key, stands.current, failed(answer.problem) ?? '')
    }
    press.current = null
    // As in ../delivery: only the first one that hears of it tells the office.
    const first = presses.done(sent.key, stands.current) || person === null
    setWaits(false)
    undoKey.current = null
    feedback('success')
    setNow(Date.now())
    const came = 'things' in answer.value ? answer.value : null
    setDone({ came, undoUntil: answer.value.undoUntil })
    if (first && came && came.missing.length > 0) void tell('tell.pallet', page, came.missing)
    else setTold(null)
  }

  again.current = say

  const undo = async () => {
    if (!done || !page || busy) return
    setBusy('undo')
    setProblem(null)
    undoKey.current ??= newIdempotencyKey()
    const answer = await takeItBack(api, id, page.transfer.side, undoKey.current)
    setBusy(null)
    if (!answer.ok) return void failed(answer.problem)
    feedback('success')
    if (told === 'told' || told === 'saved') void tell('tell.palletBack', page, [])
    else setTold(null)
    setDone(null)
  }

  const onAction = (action: PalletAction) => {
    switch (action.type) {
      case 'open':
        return setOpen(action.row)
      case 'less': {
        const line = page?.lines.find((entry) => entry.id === action.lineId)
        if (!line) return
        setProblem(null)
        setLessNow((before) => setLess(before, line, action.came))
        return line.hide ? undefined : setOpen(null)
      }
      case 'say':
        return void say()
      case 'undo':
        return void undo()
      case 'putAway':
        return router.push(TASK_ROUTES.move)
      case 'home':
        return router.push(PHONE_PATHS.home)
      case 'retry':
        setState('loading')
        return void (press.current?.open ? say().then(read) : read())
    }
  }

  if (!me) return null
  return <PalletView model={{ frame: { ...frame, title: t('pallet.title') }, state: can ? state : 'noRight', page, less, open, online, waits, busy, problem, done, undoOpen: done !== null && now < Date.parse(done.undoUntil) - 5_000, told }} onAction={onAction} onFrame={onFrame} />
}
