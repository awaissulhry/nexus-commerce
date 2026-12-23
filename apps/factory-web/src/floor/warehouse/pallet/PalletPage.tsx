'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../../lib/api/client'
import { baseLocaleOf, isFloorLocale } from '../../../lib/i18n/locales'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { PHONE_PATHS } from '../../frame/phone-nav'
import { TASK_ROUTES } from '../../tasks/routes'
import { unanswered, type TaskProblem } from '../../tasks/shared/task-api'
import { tellOffice } from '../api'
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
  const { me, api, online, queue, sessionEnded } = store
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
  const [now, setNow] = useState(() => Date.now())
  /** The press sent last; `open`: nobody answered it, so nobody knows if it counted: the very same one goes again before anything is read. */
  const press = useRef<{ readonly side: Pallet['transfer']['side']; readonly body: Parameters<typeof itCame>[2]; readonly key: string; open: boolean } | null>(null)
  const undoKey = useRef<string | null>(null)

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
  useEffect(() => void (can && done === null ? (press.current?.open ? (online ? again.current() : undefined) : read()) : undefined), [read, can, online, done])
  useEffect(() => {
    if (!waits || !online) return
    const next = window.setInterval(() => void again.current(), 5_000)
    return () => window.clearInterval(next)
  }, [waits, online])
  useEffect(() => {
    if (!done) return
    const clock = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(clock)
  }, [done])

  /** The office reads its own language, whatever the phone speaks. */
  const tell = async (key: 'tell.pallet' | 'tell.palletBack', pallet: Pallet, missing: readonly { readonly name: string; readonly quantity: string; readonly uom: string }[]) => {
    const site = store.device?.defaultLocale
    const office = baseLocaleOf(isFloorLocale(site) ? site : 'en')
    const to = createTranslator(office, catalogueFor(office, WAREHOUSE_NS, 'office'))
    const unit = createTranslator(office, catalogueFor(office, 'floor-issue', 'office'))
    setTold('sending')
    const things = missing.map((part) => `${part.name}, ${amount(unit, part.quantity, part.uom, office)}`).join('; ')
    const outcome = await tellOffice(api, queue, online, to(key, { number: pallet.transfer.number, plant: pallet.transfer.plant, things })).catch(() => null)
    setTold(outcome === null ? 'failed' : outcome.kept ? 'saved' : outcome.answer.ok ? 'told' : 'failed')
  }

  const failed = (found: TaskProblem) => {
    if (found.kind === 'signedOut') return void sessionEnded()
    feedback('error')
    const code = found.kind === 'refused' ? found.code : found.kind
    const own = t(`pallet.refused.${code}`)
    setProblem(own === `pallet.refused.${code}` ? t('pallet.refused.other') : own)
    if (found.kind === 'conflict' || (found.kind === 'refused' && found.code === 'CHANGED')) void read()
  }

  const say = async () => {
    if (!page || busy) return
    const { side, version } = page.transfer
    setBusy('say')
    setProblem(null)
    const body = { version, less: side === 'COMES' ? lessBody(less) : [] }
    // The same press after an error is the same one still; other numbers are another.
    if (!press.current?.open) press.current = { side, body, key: press.current && JSON.stringify(press.current.body) === JSON.stringify(body) ? press.current.key : newIdempotencyKey(), open: true }
    const sent = press.current
    const answer = sent.side === 'COMES' ? await itCame(api, id, sent.body, sent.key) : await itLeft(api, id, sent.body.version, sent.key)
    setBusy(null)
    if (!answer.ok) {
      sent.open = unanswered(answer.problem)
      setWaits(sent.open)
      // Said once: it is held, and it goes by itself.
      if (sent.open) return waits ? undefined : void feedback('warning')
      return failed(answer.problem)
    }
    press.current = null
    setWaits(false)
    undoKey.current = null
    feedback('success')
    setNow(Date.now())
    const came = 'things' in answer.value ? answer.value : null
    setDone({ came, undoUntil: answer.value.undoUntil })
    if (came && came.missing.length > 0) void tell('tell.pallet', page, came.missing)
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
    if (!answer.ok) return failed(answer.problem)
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
