'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { browserVoiceEnv, startVoice, type VoiceEnv, type VoiceSession, type VoiceStage, type VoiceTake } from './voice-core'

/** owr-s1-5 step 5.1 — the ONE recorder as a React hook (the core: voice-core.ts). */
/** The recorder as a part sees it. */
export interface VoiceRecorder {
  readonly stage: VoiceStage
  /** While recording: when it stops by itself (ms since the epoch). */
  readonly until: number | null
  /** The note taken (its object URL for listening); null before. */
  readonly take: VoiceTake | null
  readonly url: string | null
  readonly start: () => Promise<void>
  readonly stop: () => void
  /** Stop and delete (nothing kept), back to idle. */
  readonly cancel: () => void
  /** Record again: the note taken is let go. */
  readonly reset: () => void
}

/** The ONE recorder hook (every door): `maxSeconds` is the door's own limit (chat 120; the floor's machine page 60). */
export function useVoiceRecorder({ maxSeconds, env }: { readonly maxSeconds: number; readonly env?: VoiceEnv }): VoiceRecorder {
  const [stage, setStage] = useState<VoiceStage>('idle')
  const [until, setUntil] = useState<number | null>(null)
  const [take, setTake] = useState<VoiceTake | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const session = useRef<VoiceSession | null>(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      session.current?.cancel()
      session.current = null
    }
  }, [])
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])

  const start = useCallback(async () => {
    session.current?.cancel()
    session.current = await startVoice(env ?? browserVoiceEnv(), {
      maxSeconds,
      onStart: (at) => {
        if (!alive.current) return
        setUntil(at)
        setStage('recording')
      },
      onDone: (done) => {
        session.current = null
        if (!alive.current) return
        setTake(done)
        setUrl(URL.createObjectURL(done.blob))
        setStage('done')
      },
      onFailed: () => {
        if (alive.current) setStage('failed')
      },
    })
  }, [env, maxSeconds])
  const stop = useCallback(() => session.current?.stop(), [])
  const cancel = useCallback(() => {
    session.current?.cancel()
    session.current = null
    setTake(null)
    setUrl(null)
    setUntil(null)
    setStage('idle')
  }, [])
  const reset = useCallback(() => {
    setTake(null)
    setUrl(null)
    setUntil(null)
    setStage('idle')
  }, [])
  return { stage, until, take, url, start, stop, cancel, reset }
}
