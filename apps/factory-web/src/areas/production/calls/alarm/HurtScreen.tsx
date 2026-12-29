'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { usePathname, useRouter } from 'next/navigation'
import { COMMON_EMERGENCY_NUMBER } from '@nexus/factory-domain/safety/incidents/emergency'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { useLiveBus } from '../../../../shell/live/use-live'
import { comeToCall, listCalls, solveCall, type Call } from '../api'
import { useTopLines } from '../../../../shell/office/top-lines'
import { useAside } from './aside'
import { watchMade, wouldLose } from './leaving'
import { callKeyOf, elapsedOf, goingNow, hurtAlarmOf, loudAtOf, isForgotten, nextTurn, placeOf, stillComing, stillOpen, waitedOf, type Going, type HurtAlarm, type Turn, type LoudAt } from './model'
import { startSiren } from './siren'
import { useOnTop } from './use-on-top'
import { rest } from './use-stray'
import { ComingView, type ComingCall } from './view/ComingView'
import { HurtLinesView, type HurtLine } from './view/HurtLines'
import { HurtScreenView } from './view/HurtScreenView'
import { RestLine } from './view/RestLine'

/** Asked again on this beat while the page is open: a live hint can be missed, and then nobody would know. */
const BEAT_MS = 30_000
const WORDS = ['office-hurt-alarm', 'ds-words'] as const

/**
 * On every page of the office, for who may answer calls for help: a person is hurt and nobody has answered. It covers the page, sounds until
 * somebody comes, and has one big button. Put aside by this person it is a red line at the top of every page, until somebody comes, it is over, or it
 * rings anew: then it covers the page again. Everybody else has nothing of it, not even a read.
 */
export function HurtScreen() {
  const session = useOfficeSession()
  if (!session.permissions.includes('production.calls.answer') || !session.permissions.includes('production.calls.view')) return null
  return <Watch key={session.user.id} person={session.user.id} prefix={companyPrefix(session.company?.code ?? '')} />
}

const numberOf = (call: Call) => call.emergency ?? COMMON_EMERGENCY_NUMBER

function Watch({ person, prefix }: { person: string; prefix: string }) {
  const api = useOfficeApi()
  const router = useRouter()
  const [calls, setCalls] = useState<readonly Call[]>([])
  const aside = useAside(person)
  /** The one this tab was opened for: it lies over no page of this tab, and over every other one. */
  const [own, setOwn] = useState<string | null>(null)
  const closed = useMemo(() => new Set([...aside.keys, ...(own === null ? [] : [own])]), [aside.keys, own])
  const topLines = useTopLines()
  const [now, setNow] = useState(() => Date.now())
  /** The calls that an answer is on its way for, and the one whose answer did not go. */
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const [failed, setFailed] = useState<string | null>(null)
  const [silent, setSilent] = useState(false)
  /** The calls this person goes to, said on a page that stays as it is. */
  const [coming, setComing] = useState<readonly ComingCall[]>([])
  /** This tab was opened for this call: its own window has the same buttons, so the page does not lie over it at once. */
  const openedFor = useRef(typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('open'))
  const reads = useRef(0)
  /** When each call covers the page at the latest. */
  const loudAt = useRef<LoudAt>(new Map())
  /** What this person made on the page they are on: a move would take it away. */
  const made = useRef(false)
  const path = usePathname()
  useEffect(() => {
    made.current = false
    return watchMade(window, () => void (made.current = true))
  }, [path])

  const read = useCallback(async () => {
    const turn = ++reads.current
    try {
      // A person who is hurt comes first in the list, so one short page has them all.
      const answer = await listCalls(api, { siteId: null, view: 'open', tile: null, kind: null, limit: 20 })
      if (turn !== reads.current) return
      const its = answer.calls.find((call) => call.id === openedFor.current)
      openedFor.current = null
      if (its) setOwn(callKeyOf(its))
      loudAt.current = loudAtOf(loudAt.current, answer.calls, Date.now())
      setCalls(answer.calls)
      setComing((before) => stillOpen(before, answer.calls))
      setNow(Date.now())
    } catch {
      // The next beat asks again; what is shown stays.
    }
  }, [api])
  useEffect(() => {
    void read()
    const timer = window.setInterval(() => void read(), BEAT_MS)
    return () => window.clearInterval(timer)
  }, [read])
  useLiveBus({ onChange: (change) => (change.type.startsWith('help_call.') ? void read() : undefined), onReconnect: () => void read() })

  const { alarm, lines, lookAt } = useMemo(() => hurtAlarmOf(calls, closed, new Date(now), loudAt.current), [calls, closed, now])
  const shown = alarm !== null
  const turn = useRef<Turn | null>(null)
  turn.current = nextTurn(turn.current, alarm?.call.id ?? null)
  // By the clock: when the half minute is over, and the seconds while it is shown.
  useEffect(() => {
    const wait = shown ? 1_000 : lookAt === null ? null : Math.max(0, lookAt - Date.now()) + 50
    if (wait === null) return
    const timer = window.setTimeout(() => setNow(Date.now()), wait)
    return () => window.clearTimeout(timer)
  }, [shown, lookAt, now])
  useEffect(() => (shown ? startSiren(setSilent) : undefined), [shown])
  const opened = useOnTop(shown)
  // Another person is hurt: that page looks after its own presses, and none of them may be lost to the rest after the one before.
  const resting = useRef<(() => void) | null>(null)
  const [waits, setWaits] = useState(false)
  /** Whose page stands there at this moment, also while an answer is on its way. */
  const showing = useRef<string | null>(null)
  showing.current = alarm?.call.id ?? null
  const page = alarm?.key ?? null
  useEffect(() => {
    if (page !== null) resting.current?.()
  }, [page])

  const callsPath = `${prefix}/production/calls`
  const hrefOf = (call: Call) => `${callsPath}?open=${encodeURIComponent(call.id)}`
  const comingOf = (call: Call): ComingCall => ({ id: call.id, place: placeOf(call), who: call.calledBy ?? null, number: numberOf(call), href: hrefOf(call) })
  const addComing = (one: ComingCall) => setComing((before) => [...before.filter((other) => other.id !== one.id), one])
  // They said that they come, and are on another page before anybody could read the call's own window: it is said there, with the way back.
  const going = useRef<(Going & { readonly call: ComingCall }) | null>(null)
  const known = useRef(calls)
  known.current = calls
  useEffect(() => {
    const now = going.current
    if (now === null) return
    const where = goingNow(now, path, callsPath, Date.now())
    if (where === 'NOT_YET') return
    going.current = where === 'THERE' ? { ...now, since: now.since ?? Date.now() } : null
    if (where !== 'UNREAD') return
    // A moment later: a window that opens while the browser goes back is closed by that same step back (lib/window-shell/back-closes.ts).
    window.setTimeout(() => (stillComing(known.current, now.call.id) ? addComing(now.call) : undefined), 0)
  }, [path, callsPath])
  const close = (one: HurtAlarm) => aside.put(one.key)
  const free = (id: string) => setBusy((before) => new Set([...before].filter((other) => other !== id)))
  const come = async (one: HurtAlarm) => {
    const { call } = one
    setBusy((before) => new Set([...before, call.id]))
    setFailed(null)
    try {
      await comeToCall(api, call)
      // Hands that go on typing: nothing under the page gets it, and nothing in the call's window. When the page of another person stands there
      // already, it looks after its own presses.
      if (showing.current === null || showing.current === call.id) resting.current = rest(window, setWaits)
      close(one)
      // Words that are typed, or a window that is open: the page stays, and says where to go.
      if (wouldLose(made.current)) addComing(comingOf(call))
      else {
        going.current = { call: comingOf(call), from: path, since: path === callsPath ? Date.now() : null }
        router.push(hrefOf(call))
      }
    } catch {
      setFailed(call.id)
    } finally {
      free(call.id)
      void read()
    }
  }
  /** "It is over", on a line: `version` of the press, so a call whose person pressed again since is not ended by it. */
  const end = async (id: string, version: number) => {
    setBusy((before) => new Set([...before, id]))
    setFailed(null)
    try {
      await solveCall(api, { id, version }, {})
    } catch {
      setFailed(id)
    } finally {
      free(id)
      void read()
    }
  }
  const openCall = (one: HurtAlarm) => {
    const { call } = one
    // Straight from the press, or the browser opens no tab; the page stays here until somebody comes.
    if (wouldLose(made.current)) return void window.open(hrefOf(call), '_blank', 'noopener')
    resting.current = rest(window, setWaits)
    close(one)
    router.push(hrefOf(call))
  }
  /** The list of all calls, from the lines at the top. */
  const openAll = () => (wouldLose(made.current) ? void window.open(callsPath, '_blank', 'noopener') : router.push(callsPath))
  // Its words are part of the page from the first moment, so the alarm never waits for the network.
  if (!alarm && lines.length === 0 && coming.length === 0 && !waits) return <WithMessages namespaces={WORDS} />
  const lineOf = ({ call, nobodyThere, key }: HurtAlarm): HurtLine => ({ key, id: call.id, version: call.version, place: placeOf(call), who: call.calledBy ?? null, waited: waitedOf(call.sentAt, now), href: hrefOf(call), nobodyThere, old: call.old ?? false, forgotten: isForgotten(call, now), busy: busy.has(call.id), failed: failed === call.id })
  const onLine = (act: (one: HurtAlarm) => void) => (id: string) => {
    const one = lines.find((line) => line.call.id === id)
    if (one) act(one)
  }
  return (
    <WithMessages namespaces={WORDS}>
      {topLines && lines.length > 0
        ? createPortal(<HurtLinesView lines={lines.map(lineOf)} callsHref={callsPath} actions={{ onCome: onLine((one) => void come(one)), onOpen: onLine(openCall), onOver: (id, version) => void end(id, version), onAll: openAll }} />, topLines)
        : null}
      {alarm ? (
        <HurtScreenView
          key={opened}
          model={{
            key: `${alarm.call.id}:${alarm.nobodyThere ? 'there' : 'first'}`,
            place: placeOf(alarm.call),
            who: alarm.call.calledBy ?? null,
            elapsed: elapsedOf(alarm.call.sentAt, now),
            number: numberOf(alarm.call),
            another: turn.current?.another ?? false,
            nobodyThere: alarm.nobodyThere,
            mayCome: !alarm.nobodyThere,
            busy: busy.has(alarm.call.id),
            failed: failed === alarm.call.id,
            silent,
          }}
          actions={{ onCome: () => void come(alarm), onOpen: () => openCall(alarm), onClose: () => close(alarm) }}
        />
      ) : coming.length > 0 ? (
        <ComingView calls={coming} onClose={() => setComing([])} />
      ) : null}
      {waits ? <RestLine /> : null}
    </WithMessages>
  )
}
