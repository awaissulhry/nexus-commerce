'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../lib/api/client'
import { askedCall } from '../calls/use-calls'
import { comeAlone, readAlone, type AloneCall } from './api'

export interface AloneNotice {
  readonly call: AloneCall
  readonly busy: boolean
  readonly failed: boolean
  readonly press: (move: 'ON_THE_WAY' | 'HERE') => void
}

const BEAT_MS = 10_000
/** The second tap of one press was meant for the button that stood there before. */
const PAUSE_MS = 1_000

/**
 * A touched notice where nobody is signed in: the phone lay in a pocket, and the site's idle minutes signed its person out. The call stands there
 * with its place and one button, before the PIN. Null: no notice was touched, or the call did not ring on this phone.
 */
export function useAloneNotice(input: { readonly api: ApiClient; readonly active: boolean; readonly online: boolean }): AloneNotice | null {
  const { api, active, online } = input
  const [callId, setCallId] = useState<string | null>(null)
  const [call, setCall] = useState<AloneCall | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const said = useRef(0)
  // Read once, before the sign-in page takes the address.
  useEffect(() => {
    const id = askedCall()
    if (id) setCallId(id)
  }, [])
  const read = useCallback(async () => {
    if (!callId) return
    const answer = await readAlone(api, callId)
    if (answer.ok) setCall(answer.value.call)
  }, [api, callId])
  useEffect(() => {
    if (!active || !online || !callId) return
    void read()
    const beat = window.setInterval(() => (document.visibilityState === 'visible' ? void read() : undefined), BEAT_MS)
    return () => window.clearInterval(beat)
  }, [active, online, callId, read])
  const press = useCallback(
    (move: 'ON_THE_WAY' | 'HERE') => {
      if (!callId || busy || Date.now() - said.current < PAUSE_MS) return
      setBusy(true)
      setFailed(false)
      void comeAlone(api, callId, move)
        .then((answer) => {
          if (!answer.ok) return setFailed(true)
          said.current = Date.now()
          setCall(answer.value.call)
        })
        .catch(() => setFailed(true))
        .finally(() => setBusy(false))
    },
    [api, callId, busy],
  )
  return active && call ? { call, busy, failed, press } : null
}
