'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { COMMON_EMERGENCY_NUMBER } from '@nexus/factory-domain/safety/incidents/emergency'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { useLiveBus } from '../../../../shell/live/use-live'
import { comeToCall, listCalls, type Call } from '../api'
import { elapsedOf, hurtAlarmOf, nextTurn, type Turn } from './model'
import { startSiren } from './siren'
import { useOnTop } from './use-on-top'
import { HurtScreenView } from './view/HurtScreenView'

/** Asked again on this beat while the page is open: a live hint can be missed, and then nobody would know. */
const BEAT_MS = 30_000

/**
 * On every page of the office, for who may answer calls for help: a person is hurt and nobody has answered. It covers the page, sounds until
 * somebody comes, and has one big button. Everybody else has nothing of it, not even a read.
 */
export function HurtScreen() {
  const session = useOfficeSession()
  if (!session.permissions.includes('production.calls.answer') || !session.permissions.includes('production.calls.view')) return null
  return <Watch prefix={companyPrefix(session.company?.code ?? '')} />
}

function Watch({ prefix }: { prefix: string }) {
  const api = useOfficeApi()
  const router = useRouter()
  const [calls, setCalls] = useState<readonly Call[]>([])
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [silent, setSilent] = useState(false)
  const reads = useRef(0)

  const read = useCallback(async () => {
    const own = ++reads.current
    try {
      // A person who is hurt comes first in the list, so one short page has them all.
      const answer = await listCalls(api, { siteId: null, view: 'open', tile: null, kind: null, limit: 20 })
      if (own !== reads.current) return
      setCalls(answer.calls)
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

  const { alarm, lookAt } = useMemo(() => hurtAlarmOf(calls, closed, new Date(now)), [calls, closed, now])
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

  if (!alarm) return null
  const { call } = alarm
  const close = () => setClosed((before) => new Set([...before, alarm.key]))
  const come = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await comeToCall(api, call)
      close()
      router.push(`${prefix}/production/calls?open=${encodeURIComponent(call.id)}`)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
      void read()
    }
  }
  return (
    <WithMessages namespaces={['office-hurt-alarm', 'ds-words']}>
      <HurtScreenView
        key={opened}
        model={{ key: `${call.id}:${alarm.nobodyThere ? 'there' : 'first'}`, place: call.saidPlace ? call.saidPlace.name : `${call.station.name} · ${call.station.code}`, who: call.calledBy ?? null, elapsed: elapsedOf(call.sentAt, now), number: call.emergency ?? COMMON_EMERGENCY_NUMBER, another: turn.current?.another ?? false, nobodyThere: alarm.nobodyThere, mayCome: !alarm.nobodyThere, busy, failed, silent }}
        actions={{
          onCome: () => void come(),
          onOpen: () => {
            close()
            router.push(`${prefix}/production/calls?open=${encodeURIComponent(call.id)}`)
          },
          onClose: close,
        }}
      />
    </WithMessages>
  )
}
