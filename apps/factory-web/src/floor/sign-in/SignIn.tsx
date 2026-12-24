'use client'

import { useEffect, useRef, useState } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { useConfirmFeedback } from '@nexus/ui/floor'
import type { OverrideWarning } from '../../lib/window-shell/override'
import { badgeChoosesPin, changePin, chooseFirstPin, signIn, type Credentials, type SignInRoute } from '../api'
import { zxingCamera } from '../camera'
import { useFloor, useFloorRouter } from '../FloorApp'
import { useFloorKeys } from '../keys'
import { isBadgeCode, newPinProblem, ownPersonOf } from '../model'
import { fetchTabletClock } from '../tasks/clock/api'
import { useWedgeScans } from '../tasks/scans/wedge'
import { crewAnywayOf } from './crew-anyway'
import { afterFirstPin, goesBackAlone, scanTurns, whenLeftAlone } from './first-pin'
import { mayPickName, namesMoved, useFreshNames } from './fresh-names'
import { afterOwnPerson } from './own-person'
import { SignInView, type ChangeProblem, type SignInAction, type SignInProblem, type SignInStep } from './view/SignInView'
import { FloorWelcome } from './Welcome'

/**
 * The live SCR-021 (`/floor/sign-in`): the badge (or the name) and the PIN go to POST /floor/sign-in — or
 * /floor/switch when a badge was scanned on a signed-in tablet — and the app's gate sends the person on (the notice
 * when due, else Home). The PIN lives only in this component's memory: typed on the pad, sent, and kept for the
 * new-PIN step only (it is the "current PIN" of POST /floor/pin after an administrator's reset), then dropped.
 *
 * B-W2b-67: the crew on a station tablet (PLT-059): Add a person (`crewStep` join: POST /floor/crew/join) and a chip (a
 * member proves it is them: POST /floor/crew/switch; with nobody active POST /floor/sign-in, which re-activates them).
 * After a sign-in the welcome cards come first (Welcome.tsx), then Home. "Clock in or out" opens the kiosk (SCR-170),
 * held in words while the site's clock is closed.
 *
 * owr-s5-ov-c3b-web (BLOCKS C23; main's yes of 2026-12-04): a full crew stops a team leader's join with the override kit's CREW_FULL
 * (409 `override/CREW_FULL`): BASE's floor "Do it anyway…" opens over the step, and its Add a person sends the SAME join again
 * (`signIn(…, 'crew-join', override)`), online only. The join's credentials (badge or name, and the joiner's PIN) wait for it in ONE ref
 * (`heldJoin`: never rendered state, storage, the queue or a log), cleared on Cancel / Esc, after the send (ok or not), when the step
 * goes (sign-out, the session's end, Back) and on unmount. Anyone else's full crew stays the refusal, in words that name the way.
 */

const problemOf = (problem: string): SignInProblem =>
  problem === 'rateLimited' || problem === 'operatorActive' || problem === 'pinNeeded' ? problem : problem === 'unavailable' ? 'unavailable' : 'wrong'

export function FloorSignIn() {
  const store = useFloor()
  // B-W2b-67: the person is in, the notice read: the welcome cards before Home.
  if (store.me && !store.me.pinMustChange && !store.me.notice.due && store.arriving && !store.pendingSwitch && !store.crewStep) return <FloorWelcome />
  return <SignInScreen />
}

function SignInScreen() {
  const store = useFloor()
  const router = useFloorRouter()
  const feedback = useConfirmFeedback()
  const { device, me, crewStep } = store
  const switching = Boolean(me && store.pendingSwitch)
  const phone = device?.device.mode === 'PHONE'
  const adding = Boolean(me && crewStep?.kind === 'join')
  const member = crewStep?.kind === 'switch' ? crewStep : null
  const onCrew = adding || Boolean(me && member)
  const { frame, onFrame } = store.frame(switching ? 'signIn.switch.frameTitle' : onCrew ? 'signIn.crew.frameTitle' : 'signIn.title', { showHome: switching || onCrew, crew: !me })
  const changing = Boolean(me?.pinMustChange)
  // A person's own phone is theirs alone: it greets them and asks only the PIN, no badge and no list of names.
  const own = !me && !crewStep ? ownPersonOf(device) : null
  const [step, setStep] = useState<SignInStep>(() => (changing ? { kind: 'change', stage: 'current' } : switching ? { kind: 'pin', forName: null } : member ? { kind: 'pin', forName: member.name } : own ? { kind: 'pin', forName: own.name } : { kind: 'badge' }))
  const [problem, setProblem] = useState<SignInProblem | null>(null)
  const [changeProblem, setChangeProblem] = useState<ChangeProblem>(null)
  const [busy, setBusy] = useState(false)
  const [forgot, setForgot] = useState(false)
  const held = useRef<{ badgeCode?: string; workerId?: string; name?: string; pin?: string; newPin?: string }>(member ? { workerId: member.workerId, name: member.name } : own ? { workerId: own.id, name: own.name } : {})
  const [clockOpen, setClockOpen] = useState<boolean | null>(null)
  // owr-s5-ov-c3b-web (C23): the join a full crew stopped — its credentials in this ref only; the window's warnings (codes) in state.
  const heldJoin = useRef<Credentials | null>(null)
  const turns = useRef(scanTurns())
  const [anyway, setAnyway] = useState<{ readonly warnings: readonly OverrideWarning[]; readonly busy: boolean } | null>(null)

  // owr-s5-ov-c3b-web (C23, main's Q2): the kept join leaves with its step (sign-out, the session's end, Back) and with the screen.
  useEffect(() => {
    if (adding) return
    heldJoin.current = null
    setAnyway(null)
  }, [adding])
  useEffect(
    () => () => {
      heldJoin.current = null
    },
    [],
  )

  // A chip tapped on this screen, or Add a person: the step follows.
  useEffect(() => {
    if (!crewStep) return
    heldJoin.current = null
    setAnyway(null)
    setProblem(null)
    if (crewStep.kind === 'switch') {
      held.current = { workerId: crewStep.workerId, name: crewStep.name }
      setStep({ kind: 'pin', forName: crewStep.name })
    } else {
      held.current = {}
      setStep({ kind: 'badge' })
    }
  }, [crewStep])

  /** When the names on the screen changed last: a finger on its way may land on another one. */
  const movedAt = useRef(0)
  useFreshNames({
    api: store.api,
    device,
    names: step.kind === 'names',
    online: store.online,
    take: (next) => {
      if (namesMoved(device, next)) movedAt.current = Date.now()
      store.setDevice(next)
    },
  })

  const owner = ownPersonOf(device)
  /** How often the page began again. An answer for a press of before that comes back afterwards is for nobody here any more: `isLate` of it says so. */
  const begun = useRef(0)
  const watchLate = () => {
    const at = begun.current
    return () => begun.current !== at
  }
  /** The page as nobody has touched it: a person's own phone greets them, every other one asks a badge. Nothing of anybody before is held. */
  const startAgain = () => {
    begun.current += 1
    turns.current.begin()
    setBusy(false)
    held.current = owner ? { workerId: owner.id, name: owner.name } : {}
    heldJoin.current = null
    setAnyway(null)
    setProblem(null)
    setChangeProblem(null)
    setForgot(false)
    setStep(owner ? { kind: 'pin', forName: owner.name } : { kind: 'badge' })
  }

  // Somebody signed in here and the sign-in ended on this very page (a PIN of the office, and they left before they chose their own; a person who was
  // being added): the page is not made anew, and it would stand there for the next person with the steps and the PIN of the last one.
  const wasIn = useRef(me !== null)
  useEffect(() => {
    if (wasIn.current && !me) startAgain()
    wasIn.current = me !== null
  }, [me])

  // The phone belongs to somebody else since a moment ago: the PIN of the new person goes out with their own name, never with the old one.
  const ownerWas = useRef(owner?.id ?? null)
  useEffect(() => {
    if (me || crewStep) return
    const does = afterOwnPerson(ownerWas.current, owner, { kind: step.kind, workerId: held.current.workerId, badgeCode: held.current.badgeCode })
    ownerWas.current = owner?.id ?? null
    if (does !== null) startAgain()
  }, [owner?.id, me, crewStep])

  // B-W2b-67: whether the site clocks at all, so the kiosk's button says why it waits.
  const anyone = device?.rules?.signIn === 'ANYONE'
  useEffect(() => {
    if (!anyone || me) return
    let live = true
    void fetchTabletClock(store.api).then((answer) => {
      if (live && answer.ok) setClockOpen(answer.value.open)
    })
    return () => {
      live = false
    }
  }, [anyone, me, store.api])

  // A sign-in that must choose a new PIN: the one just typed is the current one (with a badge alone, ask it).
  useEffect(() => {
    if (changing && step.kind !== 'change') setStep({ kind: 'change', stage: held.current.pin ? 'new' : 'current' })
  }, [changing, step.kind])

  const send = async (credentials: Credentials) => {
    setBusy(true)
    setProblem(null)
    const route: SignInRoute = switching ? 'switch' : adding ? 'crew-join' : member && me ? 'crew-switch' : 'sign-in'
    const isLate = watchLate()
    const answer = await signIn(store.api, credentials, route)
    // A refusal is told to who pressed. A yes is always taken: the server holds that sign-in on this tablet now.
    if (isLate() && !answer.ok) return
    setBusy(false)
    if (!answer.ok) {
      // owr-s5-ov-c3b-web (C23): a team leader's join on a full crew — the window; the credentials wait in the ref for its Add a person.
      const warnings = route === 'crew-join' && store.online ? crewAnywayOf(answer.error) : null
      if (warnings) {
        feedback('warning')
        held.current.pin = undefined
        heldJoin.current = credentials
        return setAnyway({ warnings, busy: false })
      }
      feedback('error')
      // A refused PIN keeps the pad (the same badge or name, a new try); a refused badge alone goes back to the scan.
      held.current.pin = undefined
      setProblem(onCrew && answer.problem === 'operatorActive' ? 'crew' : problemOf(answer.problem))
      if (credentials.pin === undefined) {
        held.current = member ? { workerId: member.workerId, name: member.name } : {}
        if (!member) setStep({ kind: 'badge' })
      }
      return
    }
    feedback('success')
    if (!answer.value.pinMustChange) held.current = {}
    const from = me?.worker.displayName ?? null
    if (onCrew || member) store.crewDone(adding)
    else store.arrive()
    store.setMe(answer.value)
    // The app's gate sends the person on: the notice when due, the welcome cards, else Home.
    if (switching && from) store.completeSwitch(from, answer.value.worker.displayName)
  }

  /** owr-s5-ov-c3b-web (C23): Cancel / Esc / any close — the kept join goes, nothing is sent; the next badge is scanned. */
  const dropJoin = () => {
    heldJoin.current = null
    held.current = {}
    setAnyway(null)
    setProblem(null)
    setStep({ kind: 'badge' })
  }

  /** owr-s5-ov-c3b-web (C23): the window's Add a person — the SAME join again with the reason (online only); the window closes FIRST. */
  const joinAnyway = async (override: OverrideInput) => {
    const credentials = heldJoin.current
    if (!credentials || !anyway || anyway.busy) return
    if (!store.online) {
      dropJoin()
      return setProblem('unavailable')
    }
    setAnyway({ ...anyway, busy: true })
    const isLate = watchLate()
    const answer = await signIn(store.api, credentials, 'crew-join', override)
    heldJoin.current = null
    if (isLate() && !answer.ok) return
    held.current = {}
    setAnyway(null)
    if (!answer.ok) {
      feedback('error')
      setProblem(answer.problem === 'operatorActive' ? 'crew' : problemOf(answer.problem))
      return setStep({ kind: 'badge' })
    }
    feedback('success')
    store.crewDone(true)
    store.setMe(answer.value)
  }

  // A member's badge works with the PIN pad on screen (design: "tap a chip, then badge scan or PIN").
  useWedgeScans((code) => {
    if (!isBadgeCode(code)) return
    held.current = { ...held.current, badgeCode: code, workerId: undefined }
    if (device?.signIn.badgeOnly) void send({ badgeCode: code })
  }, step.kind === 'pin' && member !== null)

  /** A badge whose person has no PIN yet chooses it here (the pad stands meanwhile: a badge with a PIN waits for nothing). LATE: somebody
   *  scanned or went back since, so this answer is for nobody any more. */
  const asksFirstPin = async (code: string): Promise<'FIRST' | 'NONE' | 'LATE'> => {
    const turn = turns.current.begin()
    const first = await badgeChoosesPin(store.api, code)
    if (!turns.current.isNow(turn)) return 'LATE'
    if (!first) return 'NONE'
    held.current = { badgeCode: code }
    setChangeProblem(null)
    setStep({ kind: 'change', stage: 'new', first })
    return 'FIRST'
  }
  const firstStep = step.kind === 'change' && step.first !== undefined
  // The next badge takes the pad over: it never chooses a PIN for the person who scanned before.
  useWedgeScans((code) => (isBadgeCode(code) && !busy && !switching ? void onAction({ type: 'badge', code }) : undefined), firstStep)
  // Left alone, the pad goes back to the badge.
  const leave = useRef<() => void>(() => undefined)
  leave.current = () => (busy ? undefined : void onAction({ type: 'back' }))
  const alone = goesBackAlone(step)
  useEffect(() => (alone ? whenLeftAlone(window, () => leave.current()) : undefined), [alone, step.kind])
  const nextBadge = switching ? store.pendingSwitch : null
  useEffect(() => {
    if (nextBadge) void asksFirstPin(nextBadge)
    // One check for each badge scanned on a signed-in tablet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextBadge])

  const onAction = async (action: SignInAction) => {
    switch (action.type) {
      case 'badge':
        held.current = { badgeCode: action.code }
        setProblem(null)
        if (device?.signIn.badgeOnly) return (await asksFirstPin(action.code)) === 'NONE' ? send({ badgeCode: action.code }) : undefined
        setStep({ kind: 'pin', forName: null })
        return void asksFirstPin(action.code)
      case 'names':
        turns.current.begin()
        setProblem(null)
        return setStep({ kind: 'names', letter: null })
      case 'letter':
        return setStep({ kind: 'names', letter: action.letter })
      case 'name': {
        if (!mayPickName(movedAt.current, Date.now())) return
        const worker = device?.roster.find((entry) => entry.id === action.workerId)
        held.current = { workerId: action.workerId, name: worker?.displayName }
        setProblem(null)
        return setStep({ kind: 'pin', forName: worker?.displayName ?? null })
      }
      case 'pin': {
        const { badgeCode, workerId } = held.current
        if (switching && store.pendingSwitch) return send({ badgeCode: store.pendingSwitch, pin: action.pin })
        if (!badgeCode && !workerId) return setStep({ kind: 'badge' })
        held.current.pin = action.pin
        return send(badgeCode ? { badgeCode, pin: action.pin } : { workerId: workerId!, pin: action.pin })
      }
      case 'back':
        turns.current.begin()
        held.current = {}
        setProblem(null)
        if (switching) return store.cancelSwitch()
        setStep({ kind: 'badge' })
        if (crewStep) store.closeCrew()
        return
      case 'clock':
        return router.push('/floor/clock')
      case 'forgot':
        return setForgot(action.open)
      case 'cancel-switch':
        return store.cancelSwitch()
      case 'change':
        return choosePin(action.pin)
      case 'crewAnyway':
        return joinAnyway(action.override)
      case 'crewAnywayClose':
        return anyway?.busy ? undefined : dropJoin()
    }
  }

  const choosePin = async (pin: string) => {
    if (step.kind !== 'change') return
    setChangeProblem(null)
    if (step.stage === 'current') {
      held.current.pin = pin
      return setStep({ kind: 'change', stage: 'new' })
    }
    if (step.stage === 'new') {
      // Fix round 21 Dec (FR-5, R3 #13): the API's own rules on the FIRST typing (repeat, run, mirror, common, the employee number) name
      // the reason at once; and the office's PIN again (the API refuses it) says so — never "too easy to guess" after a second typing.
      const rule = newPinProblem(pin, me?.worker.employeeCode)
      if (rule && rule !== 'length') {
        feedback('warning')
        return setChangeProblem(rule)
      }
      if (held.current.pin !== undefined && pin === held.current.pin) {
        feedback('warning')
        return setChangeProblem('same')
      }
      held.current.newPin = pin
      return setStep({ kind: 'change', stage: 'repeat', first: step.first })
    }
    if (pin !== held.current.newPin) {
      feedback('warning')
      held.current.newPin = undefined
      setChangeProblem('mismatch')
      return setStep({ kind: 'change', stage: 'new', first: step.first })
    }
    if (step.first) return firstPin(pin)
    setBusy(true)
    const isLate = watchLate()
    const answer = await changePin(store.api, held.current.pin ?? '', pin)
    // Their sign-in has ended meanwhile: the new PIN stands, if it was taken, and nobody is signed in by it.
    if (isLate()) return
    setBusy(false)
    if (!answer.ok) {
      feedback('error')
      held.current.newPin = undefined
      if (answer.problem === 'pinRefused') {
        setChangeProblem('refused')
        return setStep({ kind: 'change', stage: 'new' })
      }
      // A wrong "current PIN" (the office's): start again from it.
      held.current.pin = undefined
      setChangeProblem('wrong')
      return setStep({ kind: 'change', stage: 'current' })
    }
    feedback('success')
    held.current = {}
    store.setMe(answer.value)
  }

  /** The first PIN is stored, then the badge and the PIN sign in as every day (the switch and the crew too). */
  const firstPin = async (pin: string) => {
    const badgeCode = held.current.badgeCode
    if (!badgeCode) return setStep({ kind: 'badge' })
    setBusy(true)
    const isLate = watchLate()
    const answer = await chooseFirstPin(store.api, badgeCode, pin)
    if (isLate()) return
    setBusy(false)
    held.current.newPin = undefined
    if (answer.ok) {
      held.current.pin = pin
      setStep(afterFirstPin(step.kind === 'change' ? (step.first?.name ?? null) : null))
      return send({ badgeCode, pin })
    }
    feedback('error')
    if (answer.problem === 'pinRefused') {
      setChangeProblem('refused')
      return setStep({ kind: 'change', stage: 'new', first: step.kind === 'change' ? step.first : undefined })
    }
    // Somebody chose it a moment ago, or the badge stopped: the badge is scanned again.
    held.current = {}
    setProblem(problemOf(answer.problem))
    if (switching) return store.cancelSwitch()
    setStep({ kind: 'badge' })
  }

  // owr-s5-ov-c3b-web (C23): while the window is open, Esc is its Cancel (the window's own), never Back.
  useFloorKeys({ escape: !anyway && !own && (step.kind === 'pin' || step.kind === 'names') ? () => void onAction({ type: 'back' }) : firstStep ? () => void onAction({ type: 'back' }) : null })

  return (
    <SignInView
      model={{
        frame,
        step,
        badgeOnly: Boolean(device?.signIn.badgeOnly),
        roster: (device?.roster ?? []).map((entry) => ({ id: entry.id, name: entry.displayName })),
        site: device?.site.name ?? null,
        online: store.online,
        phoneFirst: phone && device?.roster.length === 0,
        problem,
        changeProblem,
        busy,
        signedOut: store.signedOut,
        own: own?.name ?? null,
        switchingFrom: switching ? (me?.worker.displayName ?? null) : null,
        forgotOpen: forgot,
        crewStep: me || member ? (crewStep?.kind ?? null) : null,
        clock: !me && anyone ? { closed: clockOpen === false } : null,
        anyway,
      }}
      onFrame={onFrame}
      onAction={(action) => void onAction(action)}
      camera={phone ? zxingCamera : undefined}
    />
  )
}
