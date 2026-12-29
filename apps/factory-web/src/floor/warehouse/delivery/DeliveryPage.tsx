'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { newIdempotencyKey } from '../../../lib/api/client'
import { catalogueFor, createTranslator } from '../../../lib/i18n/messages'
import { useT } from '../../../lib/i18n/provider'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { useWhenGone } from '../../queue/when-gone'
import { mediaName } from '../../basket/help/model'
import { PHONE_PATHS } from '../../frame/phone-nav'
import { uploadDdtPhoto } from '../../tasks/receive/api'
import { TASK_ROUTES } from '../../tasks/routes'
import { unanswered, type TaskProblem } from '../../tasks/shared/task-api'
import { tellOffice } from '../api'
import { officeLanguage } from '../office-words'
import { amount, WAREHOUSE_NS } from '../view/parts'
import { readCustomerGoods, readDelivery, takeCustomerGoods, takeIn, takeInBack, type DeliveryPage as Page, type TakenIn } from './api'
import { PhotoWindow } from './PhotoWindow'
import { DeliveryView, type DeliveryAction, type DeliveryViewModel } from './DeliveryView'
import { asksArea, asOrdered, cameState, onlyOrdered, overOf, setArea, setBad, setCount, stepCount, takeInBody, unitOf, type Came } from './model'

/**
 * `/floor/delivery?order=<id>` — a delivery at the door: the numbers of the order stand there, "All is here" is one press. It takes its number
 * from the office at once, so it needs the network; what the person typed stays on the page until it is back. What is missing or bad is told to
 * the office by itself, with the press; the supplier hears it from the office. Undo takes the whole delivery back for the office's few minutes.
 */

type Load = DeliveryViewModel['state']

/** What the person had typed, as the device keeps it with the press. */
interface Typed {
  readonly came: Came
  readonly extra: ReturnType<typeof overOf>
  /** How many photos: a device keeps none. */
  readonly photos: number
}

export function DeliveryPage() {
  const store = useFloor()
  const router = useFloorRouter()
  const asked = useSearchParams()
  const customer = asked.get('customer')
  const orderId = customer ?? asked.get('order') ?? ''
  const t = useT(WAREHOUSE_NS)
  const feedback = useConfirmFeedback()
  const { me, api, online, queue, presses, sessionEnded } = store
  const { frame, onFrame } = store.frame('tile.receive', { showHome: me?.device.mode !== 'PHONE' })
  const can = me?.permissions.includes('inventory.receive') ?? false

  const [state, setState] = useState<Load>('loading')
  const [page, setPage] = useState<Page | null>(null)
  const [came, setCame] = useState<Came>({})
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState<'take' | 'undo' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<TakenIn | null>(null)
  const [told, setTold] = useState<DeliveryViewModel['told']>(null)
  const [toldId, setToldId] = useState<string | null>(null)
  useWhenGone(store.queueSnapshot.items, toldId === null ? [] : [toldId], () => setTold((now) => (now === 'saved' ? 'told' : now)), () => setTold((now) => (now === 'saved' ? 'failed' : now)))
  const [photos, setPhotos] = useState<readonly Blob[]>([])
  const [photosLeft, setPhotosLeft] = useState(0)
  /** More came than was ordered: the numbers stay, and what to do is said. */
  const [over, setOver] = useState(false)
  /** Sent with this delivery: they go again when it is taken back and taken in once more. */
  const sentPhotos = useRef<readonly Blob[]>([])
  /** What lies at the door beyond the order, told to the office with the delivery. */
  const extra = useRef<ReturnType<typeof overOf>>([])
  const [area, setAreaOpen] = useState<string | null>(null)
  const [camera, setCamera] = useState(false)
  const [pad, setPad] = useState<string | null>(null)
  const [badPad, setBadPad] = useState<string | null>(null)
  const [bad, setBadOpen] = useState<DeliveryViewModel['bad']>(null)
  const [now, setNow] = useState(() => Date.now())
  /** The press sent last; `open`: nobody answered it, so the very same one goes again before anything is read (as ../pallet). */
  const press = useRef<{ readonly body: ReturnType<typeof takeInBody>; readonly key: string; open: boolean } | null>(null)
  const undoKey = useRef<string | null>(null)
  /** It is on its way now; a page that was left still sends (../waiting-press.ts), so no state of it may say so. */
  const going = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])
  const typed = useRef(false)
  typed.current = touched

  const read = useCallback(
    async (fresh = false) => {
      if (!orderId) return setState('notFound')
      const answer = await (customer ? readCustomerGoods : readDelivery)(api, orderId)
      if (answer.ok) {
        setPage(answer.value)
        // Numbers a person typed are never written over by a read; only a delivery that changed at the office starts again.
        if (fresh || !typed.current) setCame(asOrdered(answer.value))
        if (fresh) setTouched(false)
        return setState(answer.value.closed ? 'closed' : 'ready')
      }
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      setState((before) => (before === 'ready' ? before : answer.problem.kind === 'notFound' ? 'notFound' : answer.problem.kind === 'offline' ? 'offline' : 'unavailable'))
    },
    [api, customer, orderId, sessionEnded],
  )
  const again = useRef<() => Promise<void>>(async () => undefined)
  /** The photos taken before the page was loaded anew: a device keeps the press, and no photo. */
  const [photosGone, setPhotosGone] = useState(false)
  /** A press nobody answered: the numbers are held until it is known, and it goes again by itself. */
  const [waits, setWaits] = useState(false)
  const what = customer ? 'customer' : 'delivery'
  const person = me?.worker.id ?? null
  // Pressed before this page was loaded anew, and not answered: the numbers stand as they were, and the very same press goes again.
  useEffect(() => {
    const kept = person === null || press.current ? null : presses.of(person, what, orderId)
    if (!kept) return
    const was = kept.typed as Typed
    setCame(was.came)
    extra.current = was.extra
    const shots = presses.photosOf(kept.key)
    setPhotos(shots)
    setPhotosGone(was.photos > shots.length)
    setTouched(true)
    if (kept.refused !== undefined) {
      presses.refused(kept.key, true, kept.refused)
      return setProblem(kept.refused)
    }
    press.current = { body: kept.body as ReturnType<typeof takeInBody>, key: kept.key, open: true }
    setWaits(true)
  }, [presses, person, what, orderId])
  const known = page !== null
  useEffect(() => void (can && done === null ? (press.current?.open && known ? (online ? again.current() : undefined) : read()) : undefined), [read, can, online, done, known])
  useEffect(() => {
    if (!done) return
    const clock = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(clock)
  }, [done])

  const sendPhotos = useCallback(
    async (receiptId: string, number: string, shots: readonly Blob[]) => {
      let left = shots.length
      setPhotosLeft(left)
      for (const shot of shots) {
        const answer = await uploadDdtPhoto(api, receiptId, shot, mediaName(number, 'photo', new Date(), shot.type))
        if (answer.ok) {
          left -= 1
          sentPhotos.current = [...sentPhotos.current, shot]
          setPhotos((before) => before.filter((entry) => entry !== shot))
        }
        setPhotosLeft(left)
      }
    },
    [api],
  )

  /** The office's own language: who reads it is not who holds the phone. */
  const officeWords = async () => {
    const office = await officeLanguage(store.device?.defaultLocale, store.floorLocale)
    return { office, to: createTranslator(office, catalogueFor(office, WAREHOUSE_NS, 'office')), unit: createTranslator(office, catalogueFor(office, 'floor-issue', 'office')) }
  }
  const tell = async (key: string, facts: Readonly<Record<string, string>>) => {
    setTold('sending')
    const { to } = await officeWords()
    const outcome = await tellOffice(api, queue, online, to(key, facts)).catch(() => null)
    setToldId(outcome?.kept?.clientEventId ?? null)
    setTold(outcome === null ? 'failed' : outcome.kept ? 'saved' : outcome.answer.ok ? 'told' : 'failed')
  }
  const troubleOf = async (answer: TakenIn, extra: ReturnType<typeof overOf>): Promise<string | null> => {
    // What is not good stands on the receipt already; only where that failed the phone tells it.
    const bad = answer.faultsWritten ? [] : answer.onHold
    if (answer.missing.length === 0 && bad.length === 0 && extra.length === 0) return null
    const { office, to, unit } = await officeWords()
    return [
      ...answer.missing.map((part) => to('tell.missing', { thing: part.name, quantity: amount(unit, part.quantity, part.uom, office) })),
      ...extra.map(({ line, over: more }) => to('tell.extra', { thing: [line.name, line.colour].filter(Boolean).join(' '), quantity: amount(unit, more, asksArea(line) ? line.uom : unitOf(line), office) })),
      ...bad.map((part) => to('tell.bad', { thing: part.name, quantity: amount(unit, part.quantity, part.uom, office), place: part.place })),
    ].join(' ')
  }

  const failed = (found: TaskProblem, things: string | null = null): string | null => {
    if (found.kind === 'signedOut') {
      void sessionEnded()
      return null
    }
    feedback('error')
    const code = found.kind === 'refused' ? found.code : found.kind
    const own = t(`delivery.refused.${code}`, { things: things ?? '' })
    const words = own === `delivery.refused.${code}` ? (('message' in found && found.message) || t('delivery.refused.other')) : own
    setProblem(words)
    return words
  }

  const send = async (numbers: Came = came) => {
    if (!page || busy === 'undo' || going.current) return
    if (!press.current?.open && cameState(page, numbers).kind === 'held') return void feedback('warning')
    going.current = true
    setBusy('take')
    setProblem(null)
    setOver(false)
    const body = takeInBody(page, numbers)
    // The same press after an error is the same one still; other numbers are another.
    if (!press.current?.open) press.current = { body, key: press.current && JSON.stringify(press.current.body) === JSON.stringify(body) ? press.current.key : newIdempotencyKey(), open: true }
    const sent = press.current
    const kept = { key: sent.key, person: person ?? '', what, id: orderId, path: `/floor/delivery?${customer ? 'customer' : 'order'}=${encodeURIComponent(orderId)}`, name: page.order.number, body: sent.body, typed: { came: numbers, extra: extra.current, photos: photos.length } satisfies Typed, at: new Date().toISOString() } as const
    if (person !== null) presses.keep({ ...kept, onItsWay: true }, () => void again.current(), photos)
    const answer = await (customer ? takeCustomerGoods : takeIn)(api, orderId, sent.body, sent.key)
    going.current = false
    setBusy(null)
    if (!answer.ok) {
      // The session ended before it was taken: it goes when its person is signed in again.
      sent.open = unanswered(answer.problem) || answer.problem.kind === 'signedOut'
      setWaits(sent.open)
      // Said once: it is held, and it goes by itself, whatever page is open then.
      if (sent.open) {
        const mine = person === null || presses.keep(kept, () => void again.current(), photos)
        if (answer.problem.kind === 'signedOut') return void sessionEnded()
        if (!mine) {
          // Another page of this press heard the yes: this one asks no more, and reads what is there now.
          press.current = null
          setWaits(false)
          return void read(true)
        }
        return waits ? undefined : void feedback('warning')
      }
      // More than was ordered: nothing went in, and nothing of what was typed is lost.
      if (answer.problem.kind === 'refused' && answer.problem.code === 'MORE' && overOf(page, numbers).length > 0) {
        feedback('warning')
        presses.refused(sent.key, open.current, t('delivery.refused.other'))
        return setOver(true)
      }
      presses.refused(sent.key, open.current, failed(answer.problem) ?? t('delivery.refused.other'))
      // Somebody else took it in, or the buyer changed it: what is still open is read again.
      if (answer.problem.kind === 'conflict' || (answer.problem.kind === 'refused' && answer.problem.code === 'CHANGED')) void read(true)
      return
    }
    press.current = null
    // Its page was left and opened again while it hung: both send it, and the first one that hears of it tells the office what is missing and sends the photos.
    const first = presses.done(sent.key, open.current) || person === null
    setWaits(false)
    undoKey.current = null
    feedback('success')
    setDone(answer.value)
    setNow(Date.now())
    if (photos.length > 0 && first) void sendPhotos(answer.value.receiptId, answer.value.number, photos)
    else if (photos.length > 0) {
      sentPhotos.current = photos
      setPhotos([])
    }
    const over = extra.current
    extra.current = []
    const trouble = first ? await troubleOf(answer.value, over) : null
    if (trouble) void tell('tell.delivery', { order: page.order.number, supplier: page.customer ? (await officeWords()).to('customer.who') : page.order.supplier, number: answer.value.number, trouble })
    else setTold(null)
  }

  again.current = () => send()

  const undo = async () => {
    if (!done || busy) return
    setBusy('undo')
    setProblem(null)
    undoKey.current ??= newIdempotencyKey()
    const answer = await takeInBack(api, done.receiptId, undoKey.current)
    setBusy(null)
    if (!answer.ok) return void failed(answer.problem, answer.things)
    feedback('success')
    // The office was told of what was missing or bad: now it reads that this delivery went back.
    if (told === 'told' || told === 'saved') void tell('tell.back', { order: page?.order.number ?? '', number: done.number })
    else setTold(null)
    setDone(null)
    // A photo went with the delivery that was taken back: the next one needs it again.
    setPhotos((before) => [...sentPhotos.current, ...before])
    sentPhotos.current = []
    // The supplier heard of it already: that stays, and somebody of the office closes it.
    if (answer.supplierKnows) setProblem(t('delivery.supplierKnows', { number: answer.supplierKnows }))
    await read(!touched)
  }

  const onAction = (action: DeliveryAction) => {
    const line = 'lineId' in action ? page?.lines.find((entry) => entry.id === action.lineId) : undefined
    switch (action.type) {
      case 'step':
        if (!line) return
        setTouched(true)
        setProblem(null)
        setOver(false)
        return setCame((now) => setCount(now, line, stepCount(now[line.id]?.count ?? null, action.by)))
      case 'pad':
        return setPad(action.lineId || null)
      case 'count':
        if (!line) return
        setTouched(true)
        setOver(false)
        setCame((now) => setCount(now, line, action.count))
        return setPad(null)
      case 'areaPad':
        return setAreaOpen(action.lineId || null)
      case 'area':
        if (!line) return
        setTouched(true)
        setOver(false)
        setCame((now) => setArea(now, line, action.area))
        return setAreaOpen(null)
      case 'onlyOrdered':
        if (!page) return
        // Kept until the office answered: pressed again after a lost answer it is the same delivery, and what lies extra is still told.
        extra.current = overOf(page, came)
        setCame(onlyOrdered(page, came))
        return void send(onlyOrdered(page, came))
      case 'bad':
        return setBadOpen({ lineId: action.lineId ?? null })
      case 'badClose':
        return setBadOpen(null)
      case 'fault':
        if (!line) return
        setTouched(true)
        setCame((now) => setBad(now, line, { fault: action.fault, quantity: now[line.id]?.bad?.quantity ?? 1 }))
        return setBadOpen(null)
      case 'badPad':
        return setBadPad(action.lineId || null)
      case 'badCount':
        if (!line) return
        setBadPad(null)
        return setCame((now) => {
          const at = now[line.id]?.bad
          return at ? setBad(now, line, { fault: at.fault, quantity: action.count }) : now
        })
      case 'badStep':
        if (!line) return
        return setCame((now) => {
          const at = now[line.id]?.bad
          return at ? setBad(now, line, { fault: at.fault, quantity: stepCount(at.quantity, action.by) }) : now
        })
      case 'photo':
        return setCamera(true)
      case 'forOffice':
        return void tell('tell.customer', { order: page?.order.number ?? '', things: (page?.forOffice ?? []).join(', ') })
      case 'take':
        return void send()
      case 'undo':
        return void undo()
      case 'photosAgain':
        return done ? void sendPhotos(done.receiptId, done.number, photos) : undefined
      case 'putAway':
        return router.push(TASK_ROUTES.move)
      case 'home':
        return router.push(PHONE_PATHS.home)
      case 'retry':
        setState('loading')
        return void (press.current?.open ? send().then(() => read()) : read())
    }
  }

  if (!me) return null
  return (
    <>
      <DeliveryView
        model={{ frame: { ...frame, title: t('delivery.title') }, state: can ? state : 'noRight', page, came, online, waits, busy, problem, done, undoOpen: done !== null && now < Date.parse(done.undoUntil) - 5_000, told, photos: photos.length, photosLeft, photosGone, pad, badPad, area, over: over && page ? overOf(page, came) : null, bad }}
        onAction={onAction}
        onFrame={onFrame}
      />
      <PhotoWindow
        open={camera}
        title={t('delivery.photo')}
        onPhoto={(blob) => {
          setPhotos((before) => [...before, blob])
          setPhotosGone(false)
          if (done) void sendPhotos(done.receiptId, done.number, [blob])
          setCamera(false)
        }}
        onClose={() => setCamera(false)}
      />
    </>
  )
}
