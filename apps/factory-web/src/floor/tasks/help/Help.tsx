'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { useConfirmFeedback } from '@nexus/ui/floor'
import { useLiveChanges } from '../../../record-panels/live'
import { saysOwnCall, type FrameAction } from '../../frame/view/FloorFrameView'
import { saidAnother, useSamePerson } from '../../calls/same'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useDepartments } from '../../../lib/department/use-departments'
import { useFloor, useFloorRouter } from '../../FloorApp'
import { helpDoor } from '../../frame/help-door'
import { PHONE_PATHS } from '../../frame/phone-nav'
import { isPerPersonCode } from '@nexus/factory-domain/production/calls/place'
import { standHere } from '../../frame/phone-head'
import { bringIntoView } from '../../frame/into-view'
import { useFloorKeys } from '../../keys'
import { useT } from '../../../lib/i18n/provider'
import { uploadCallFile } from '../../basket/help/api'
import { measureVoice } from '../../basket/help/media'
import { mediaName } from '../../basket/help/model'
import { readStation, stepOrKeep, type StationMachine } from '../machine/api'
import { EMPTY_DRAFT, reportPayload } from '../machine/model'
import { TASK_ROUTES } from '../routes'
import { queuedView } from '../shared/queued'
import type { TaskProblem } from '../shared/task-api'
import { addDetails, HURT_TILE, hurtFirst, readHelpStation, type HelpCall, type HelpStation } from './api'
import { askOf, CALL_ANSWER, CALL_SEND, callOfPress, callWords, closePayload, detailsHeld, detailsOf, freeIn, heldBy, looseCalls, newlyOnTheWay, ownQueued, queuedCalls, reasonPicked, sendPayload, tilePress } from './model'
import { callToFollow, followTaken, SEEN_CALLS } from './follow'
import { keepHelp, keptHelp, numberHere } from './kept'
import { afterLook } from '../../frame/press-look'
import { siteNumberOf } from '../../frame/site-number'
import { hurtWaiting, pressHurt } from './hurt'
import { asksVoice, helpOffer } from './six'
import { HelpView, type HelpAction, type HelpStep } from './view/HelpView'

/**
 * The live SCR-172 (`/floor/help`; B-W2b-70 on the API of B-W2b-35): one tap saves the call in the tablet's queue
 * (`andon.call.send`: it works offline and the office records it once; a second tap shows the call, never a second one),
 * the two ticks follow it, and the open call is read again when the office recorded it, on every live hint from the
 * responder (`help_call.*`: "On my way" plays the success sound) and on a beat while the screen is in view (a missed hint).
 * A call goes out on every device at once, also from an own phone where no department is picked; where the person is, is asked on the
 * call's card after it went. "It's solved" and "Cancel call" queue too (`andon.call.answer`); details on a call need the network: words, and on a
 * material call why and how much (B-W2b-81; MES-137). What the tablet read stays for this visit with its time (offline: "as of");
 * who can be called stays on the device (kept.ts), so the buttons are there with no network too. "Follow the call" of the red button opens
 * it on that call (follow.ts), and Back leads to where the red button is.
 */

const NO_CALLS: readonly HelpCall[] = []
const REREAD_MS = 20_000
const LIVE = new Set(['help_call.raised', 'help_call.answered', 'help_call.changed', 'help_call.rung', 'help_call_type.changed'])

export function FloorHelp() {
  const store = useFloor()
  const router = useFloorRouter()
  const feedback = useConfirmFeedback()
  const { frame, onFrame } = store.frame('tile.help', { showHome: true })
  const { api, me, online, sessionEnded, queue, queueSnapshot } = store
  const deviceId = store.device?.device.id ?? null
  const words = useT('floor-help')
  const { departments } = useDepartments(api, { locale: store.floorLocale })
  const [follow] = useState(callToFollow)
  useEffect(followTaken, [])
  /** The screen's first page once something is known: the call to follow, else whom to call. */
  const first = useCallback((value: HelpStation, now: boolean): HelpStep => (follow && (now || value.open.some((call) => call.id === follow)) ? { kind: 'call', callId: follow } : { kind: 'tiles' }), [follow])
  const [station, setStation] = useState<{ readonly value: HelpStation; readonly asOf: string | null } | null>(() => {
    const seen = follow ? SEEN_CALLS.get('station') : null
    return seen?.value.open.some((call) => call.id === follow) ? { value: seen.value, asOf: online ? null : seen.asOf } : null
  })
  const [step, setStep] = useState<HelpStep>(() => (station ? first(station.value, false) : { kind: 'loading' }))
  const current = useRef(step)
  current.current = step
  const open = useRef<readonly HelpCall[]>([])
  /** The words' key, kept while their answer is lost (a resend is answered once). */
  const detailsKey = useRef<string | null>(null)
  const followed = useRef<string | null>(null)

  const read = useCallback(async (): Promise<HelpStation | null> => {
    const answer = await readHelpStation(api)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') {
        void sessionEnded()
        return null
      }
      const memory = SEEN_CALLS.get('station') ?? keptHelp(deviceId)
      const kept = memory ? { ...memory, value: hurtFirst(memory.value) } : null
      const waits = answer.problem.kind === 'offline' || answer.problem.kind === 'unavailable'
      if (kept && waits) {
        setStation({ value: kept.value, asOf: kept.asOf })
        setStep((now) => (now.kind === 'loading' ? first(kept.value, false) : now))
        return kept.value
      }
      const problem: TaskProblem = answer.problem
      setStep((now) => (now.kind === 'loading' || now.kind === 'tiles' ? { kind: 'problem', problem } : now))
      return null
    }
    SEEN_CALLS.keep('station', answer.value)
    keepHelp(deviceId, answer.value, new Date())
    if (newlyOnTheWay(open.current, answer.value.open)) feedback('success')
    open.current = answer.value.open
    setStation({ value: answer.value, asOf: null })
    setStep((now) => (now.kind === 'loading' ? first(answer.value, true) : now))
    return answer.value
  }, [api, deviceId, feedback, first, sessionEnded])

  // On opening, and when the network is back.
  useEffect(() => {
    if (me) void read()
  }, [me, online, read])

  // In view: read again on the beat, and when the tablet comes back to this screen.
  useEffect(() => {
    if (!me || !online) return
    const again = () => {
      if (document.visibilityState === 'visible') void read()
    }
    const timer = window.setInterval(again, REREAD_MS)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', again)
    }
  }, [me, online, read])

  useLiveChanges(
    {
      onChange: (change) => {
        if (LIVE.has(change.type)) void read()
      },
      onReconnect: () => void read(),
    },
    Boolean(me) && online,
  )

  // The saved call's and close's ticks; once the office recorded a call, the card opens with who is coming.
  useEffect(() => {
    const shown = current.current
    if (shown.kind !== 'queued' && shown.kind !== 'closed') return
    const view = queuedView(queueSnapshot, shown.clientEventId)
    if (!view) return
    const refusal = view.refusal ? { code: view.refusal.code, message: view.refusal.message } : null
    if (view.ticks !== shown.ticks || (refusal?.code ?? null) !== (shown.refusal?.code ?? null)) setStep({ ...shown, ticks: view.ticks, refusal })
    if (view.ticks !== 'recorded' || followed.current === shown.clientEventId) return
    followed.current = shown.clientEventId
    if (shown.kind === 'closed') return void read()
    void read().then((value) => {
      const now = current.current
      if (now.kind !== 'queued' || now.clientEventId !== shown.clientEventId) return
      const call = callOfPress(value?.open ?? [], view.item?.result ?? null, shown.typeId)
      if (!call) return
      if (!sayNext.current) return setStep({ kind: 'call', callId: call.id })
      sayNext.current = false
      openMedia(call.id, 'AUDIO')
    })
  }, [queueSnapshot, read])

  const callOf = useCallback((id: string) => station?.value.open.find((call) => call.id === id) ?? null, [station])
  const workerId = me?.worker.id ?? null
  const queued = useMemo(() => ownQueued(queuedCalls(queueSnapshot.items), station?.value ?? null, workerId), [queueSnapshot.items, station, workerId])

  // A person hurt, called from here, and the office has it not yet: said over everything until it has.
  const waits = hurtWaiting(queued, workerId, station?.value ?? null)
  const unsent = waits ? (queuedView(queueSnapshot, waits.clientEventId)?.ticks ?? ('saved' as const)) : null

  // A tile that a call with no name holds is free again after the moment (model.ts heldBy): drawn again then.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const at = new Date()
    setNow(at)
    const wait = station ? freeIn(station.value, at) : null
    if (wait === null) return
    const timer = setTimeout(() => setNow(new Date()), wait)
    return () => clearTimeout(timer)
  }, [station])
  const shownStation = useMemo(() => (station ? { ...station.value, tiles: station.value.tiles.map((tile) => ({ ...tile, open: heldBy(tile, now) })) } : null), [station, now])
  const loose = useMemo(() => (station ? looseCalls(station.value, now) : []), [station, now])

  // Two open calls for a person hurt: the newer one's card asks if it is the same person (calls/same.ts).
  const same = useSamePerson({ api, open: station?.value.open ?? NO_CALLS, shownId: step.kind === 'call' ? step.callId : null, online, another: saidAnother(queueSnapshot.items, step.kind === 'call' ? step.callId : null), reread: read, onShow: (callId) => setStep({ kind: 'call', callId }) })

  // The machines of the station this person stands at: only who may report one, read once when the page opens (no answer: the picture calls).
  const [machines, setMachines] = useState<readonly StationMachine[]>([])
  const reports = me?.permissions.includes('plant.report') ?? false
  useEffect(() => {
    if (!reports || !online) return
    let on = true
    void readStation(api).then((answer) => {
      if (on && answer.ok) setMachines(answer.value.machines)
    })
    return () => {
      on = false
    }
  }, [api, online, reports])

  // The machine's report: its ticks, and the request the office made of it ("It works again" names it).
  useEffect(() => {
    const shown = current.current
    if (shown.kind !== 'machine') return
    const view = queuedView(queueSnapshot, shown.clientEventId)
    if (!view) return
    const result = view.ticks === 'recorded' ? view.item?.result : null
    const requestId = result?.type === 'MaintenanceRequest' ? result.id : shown.requestId
    if (view.ticks !== shown.ticks || requestId !== shown.requestId) setStep({ ...shown, ticks: view.ticks, requestId, refusal: view.refusal ? { code: view.refusal.code, message: view.refusal.message } : null })
  }, [queueSnapshot])

  /** "Other: say it": the call is out; its card opens on the voice note. */
  const sayNext = useRef(false)

  const reportStopped = async (machineId: string) => {
    const machine = machines.find((entry) => entry.id === machineId)
    if (!machine) return
    try {
      const item = await queue.enqueue('plant.report', reportPayload(machine, { ...EMPTY_DRAFT, words: words('six.machine') }, true))
      feedback('success')
      setStep({ kind: 'machine', name: machine.assetNumber, clientEventId: item.clientEventId, ticks: 'saved', refusal: null, requestId: null })
    } catch {
      feedback('error')
      setStep({ kind: 'problem', problem: { kind: 'unavailable' } })
    }
  }

  const worksAgain = async () => {
    const shown = current.current
    if (shown.kind !== 'machine' || !shown.requestId || shown.works === 'busy') return
    setStep({ ...shown, works: 'busy' })
    const { kept, answer } = await stepOrKeep(api, queue, online, deviceId, shown.requestId, 'WORKS_AGAIN')
    if (answer && !answer.ok && answer.problem.kind === 'signedOut') return void sessionEnded()
    const done = kept !== null || Boolean(answer?.ok)
    feedback(done ? 'success' : 'error')
    setStep({ ...shown, works: done ? 'done' : 'failed' })
  }

  /** A photo or a voice note put on the open call. */
  const capturedAt = useRef(0)
  const sendMedia = async (blob: Blob) => {
    const shown = current.current
    if (shown.kind !== 'media' || shown.busy) return
    const { callId, media } = shown
    setStep({ kind: 'media', callId, media, busy: true })
    const seconds = media === 'AUDIO' ? await measureVoice(blob, capturedAt.current) : undefined
    const sent = await uploadCallFile(api, callId, blob, mediaName('help', media === 'PHOTO' ? 'photo' : 'voice', new Date(), blob.type), seconds)
    if (!sent.ok) {
      if (sent.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setStep({ kind: 'media', callId, media, failed: true })
    }
    feedback('success')
    await read()
    setStep({ kind: 'call', callId, done: 'media' })
  }
  const openMedia = (callId: string, media: 'PHOTO' | 'AUDIO') => {
    capturedAt.current = Date.now()
    setStep({ kind: 'media', callId, media })
  }

  /** A person is hurt: every press sends the call, whatever stands open already (an old call never swallows today's press); then the page with
   * the number to call. */
  const callHurt = async () => {
    const pressed = await pressHurt({ api, queue, waiting: hurtWaiting(queuedCalls(queueSnapshot.items), workerId, station?.value ?? null) })
    feedback(pressed.kind === 'failed' ? 'error' : 'success')
    router.push(TASK_ROUTES.incident)
  }

  const press = async (typeId: string, another = false) => {
    // A person hurt can call also while nothing could be read here.
    const tile = station?.value.tiles.find((entry) => entry.type.id === typeId) ?? (typeId === HURT_TILE.type.id ? HURT_TILE : undefined)
    if (!tile) return
    const what = another ? ({ kind: 'send' } as const) : tilePress(tile, queued, new Date())
    feedback('success')
    // A person hurt who presses again is heard again: the press always goes out.
    if (what.kind === 'open' && tile.type.code !== SAFETY_CODE) return setStep({ kind: 'call', callId: what.callId })
    if (what.kind === 'queued') return setStep({ kind: 'queued', clientEventId: what.clientEventId, typeId, ticks: 'saved', refusal: null })
    try {
      // "Call again" on the card of the call rings that one; the red button is a call of its own, unless it is of the same place.
      const says = another ? { another: true } : tile.type.code === SAFETY_CODE && current.current.kind === 'call' ? { again: true } : {}
      const item = await queue.enqueue(CALL_SEND, { ...sendPayload(tile.type), ...says })
      setStep({ kind: 'queued', clientEventId: item.clientEventId, typeId, ticks: 'saved', refusal: null })
    } catch {
      feedback('error')
      setStep({ kind: 'problem', problem: { kind: 'unavailable' } })
    }
  }

  const close = async (what: 'SOLVED' | 'CANCELLED') => {
    const shown = current.current
    const call = shown.kind === 'call' ? callOf(shown.callId) : null
    if (!call) return
    try {
      const item = await queue.enqueue(CALL_ANSWER, closePayload(call, what))
      feedback('success')
      setStep({ kind: 'closed', clientEventId: item.clientEventId, what, type: callWords(call.type, store.floorLocale), ticks: 'saved', refusal: null })
    } catch {
      feedback('error')
      setStep({ kind: 'problem', problem: { kind: 'unavailable' } })
    }
  }

  const sendDetails = async () => {
    const shown = current.current
    if (shown.kind !== 'details' || shown.busy) return
    const call = callOf(shown.callId)
    if (!call || detailsHeld(shown.words, online, shown.ask, Boolean(call.note))) return
    detailsKey.current ??= newIdempotencyKey()
    setStep({ ...shown, busy: true, problem: null })
    const answer = await addDetails(api, call, detailsOf(shown.words, shown.ask), detailsKey.current)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setStep({ ...shown, busy: false, problem: answer.problem })
    }
    detailsKey.current = null
    feedback('success')
    await read()
    setStep({ kind: 'call', callId: call.id, done: shown.ask ? 'ask' : 'details' })
  }

  /** Where the person is, told on the open call: the call is out already, so a failure only says to try again. */
  const sayPlace = async (departmentId: string) => {
    const shown = current.current
    const call = shown.kind === 'call' ? callOf(shown.callId) : null
    if (shown.kind !== 'call' || !call || !online || shown.placing === 'busy') return
    setStep({ ...shown, placing: 'busy' })
    const answer = await addDetails(api, call, { departmentId }, newIdempotencyKey())
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setStep({ ...shown, placing: 'failed' })
    }
    feedback('success')
    // Of a person hurt it is their place, not the one of who called: this phone may stand somewhere else.
    if (me?.device.mode === 'PHONE' && !isPerPersonCode(call.type.code)) void standHere(api, workerId, departmentId)
    await read()
    setStep({ kind: 'call', callId: call.id, done: 'place' })
    // Who comes stands at the top; the places were under it.
    bringIntoView()
  }

  const back = () => {
    const shown = current.current
    switch (shown.kind) {
      case 'tiles':
      case 'loading':
        return router.push('/floor')
      case 'details': {
        const ask = shown.ask
        if (ask?.stage === 'words') return setStep({ ...shown, ask: { ...ask, stage: ask.askQuantity ? 'quantity' : 'reason' } })
        if (ask?.stage === 'quantity' && ask.reason !== null) return setStep({ ...shown, ask: { ...ask, stage: 'reason' } })
        return setStep({ kind: 'call', callId: shown.callId })
      }
      case 'media':
        return setStep({ kind: 'call', callId: shown.callId })
      default:
        sayNext.current = false
        // The red button's own call: back to the red button.
        if (follow && shown.kind === 'call' && shown.callId === follow && callOf(follow)) return router.push(TASK_ROUTES.incident)
        setStep({ kind: 'tiles' })
        return void read()
    }
  }

  const onAction = (action: HelpAction) => {
    const shown = current.current
    switch (action.type) {
      case 'tile':
        return void press(action.typeId)
      case 'hurt':
        return void callHurt()
      case 'danger':
        return router.push(TASK_ROUTES.incident)
      case 'basket':
        return router.push(PHONE_PATHS.scan)
      case 'picture':
        if (action.tile.picture === 'machine' && machines.length > 0) return setStep({ kind: 'machines' })
        // With no network a voice note cannot go: the call goes all the same.
        sayNext.current = asksVoice(action.tile.picture) && online
        // The picture shows the finger first, then its call is worked out.
        return action.tile.type ? afterLook(action.tile.type.id, () => void press(action.tile.type!.id)) : undefined
      case 'stopped':
        return void reportStopped(action.machineId)
      case 'scanTag':
        return router.push(TASK_ROUTES.machine)
      case 'noMachine': {
        const type = helpOffer((station?.value.tiles ?? []).map((tile) => tile.type), { onBasket: false }).six.find((tile) => tile.picture === 'machine')?.type
        return type ? void press(type.id) : undefined
      }
      case 'worksAgain':
        return void worksAgain()
      case 'media':
        return shown.kind === 'call' ? openMedia(shown.callId, action.media) : undefined
      case 'captured':
        return void sendMedia(action.blob)
      case 'call':
        return setStep({ kind: 'call', callId: action.callId })
      case 'back':
        return back()
      case 'home':
        return router.push('/floor')
      case 'solved':
        // A person hurt: asked once if they are helped, before nobody comes any more.
        if (shown.kind === 'call' && !shown.solving && callOf(shown.callId)?.type.code === SAFETY_CODE) return setStep({ ...shown, solving: true })
        return void close('SOLVED')
      case 'askCancel':
        if (shown.kind === 'call') setStep({ ...shown, cancelling: true })
        return
      case 'keep':
        if (shown.kind === 'call') setStep({ ...shown, cancelling: false, solving: false })
        return
      case 'cancel':
        return void close('CANCELLED')
      case 'another':
        return void press(HURT_TILE.type.id, true)
      case 'details':
        if (shown.kind === 'call') {
          detailsKey.current = null
          const call = callOf(shown.callId)
          setStep({ kind: 'details', callId: shown.callId, words: '', ask: call ? askOf(call) : null })
        }
        return
      case 'reason':
        if (shown.kind === 'details' && shown.ask) setStep({ ...shown, ask: reasonPicked(shown.ask, action.code) })
        return
      case 'quantity':
        if (shown.kind === 'details' && shown.ask) setStep({ ...shown, ask: { ...shown.ask, quantity: action.value } })
        return
      case 'addWords':
        if (shown.kind === 'details' && shown.ask) setStep({ ...shown, ask: { ...shown.ask, stage: 'words' } })
        return
      case 'words':
        if (shown.kind === 'details') setStep({ ...shown, words: action.text })
        return
      case 'sendDetails':
        return void sendDetails()
      case 'place':
        return void sayPlace(action.departmentId)
      case 'again':
        setStep({ kind: 'loading' })
        return void read()
      case 'machine':
        return router.push(TASK_ROUTES.machine)
      case 'incident':
        return router.push(TASK_ROUTES.incident)
    }
  }

  // Help pressed on this page: back to the pictures.
  useEffect(
    () =>
      helpDoor.stand(() => {
        sayNext.current = false
        setStep((now) => (now.kind === 'loading' || now.kind === 'problem' ? now : { kind: 'tiles' }))
      }),
    [],
  )

  useFloorKeys({ escape: back })

  if (!me) return null
  const onOwn = (action: FrameAction) => (action.type === 'call-own' ? setStep({ kind: 'call', callId: action.callId }) : onFrame(action))
  return <HelpView model={{ frame: saysOwnCall(frame, step.kind === 'call' ? step.callId : null), same, online, number: numberHere(deviceId, siteNumberOf(me, store.device)), unsent, step, station: shownStation, loose, asOf: station?.asOf ?? null, queued, departments, machines, baskets: me?.device.mode === 'PHONE' && me.permissions.includes('production.scan') }} onAction={onAction} onFrame={onOwn} />
}
