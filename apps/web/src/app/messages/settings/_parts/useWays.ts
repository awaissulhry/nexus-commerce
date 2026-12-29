'use client'

/** Messages › Settings — the switches of the channels: reading them, asking what starts with one, and the press. Every answer is the line as it stands now. */
import { useCallback, useEffect, useState } from 'react'
import type { MessageWay, WayAsk, WayView } from '@nexus/shared/messages'
import { useToast } from '@/design-system/components'
import { useAuth } from '@/lib/auth/AuthProvider'
import { get, messagesPath, send } from '../../_lib/api'
import { pressedWords } from './waysModel'

export interface Ways {
  ways: WayView[] | null
  error: string | null
  busy: MessageWay | null
  reload: () => Promise<void>
  ask: (way: MessageWay) => Promise<{ ask: WayAsk | null; error: string | null }>
  /** Answers why it did not work; null = it did. */
  press: (way: WayView, on: boolean, readAt?: string) => Promise<{ error: string; old: boolean } | null>
}
const ROOT = '/ways'

/** `onChanged`: the first press makes the row the other settings stand in too, so the page reads them again. */
export function useWays(onChanged?: () => Promise<void>): Ways {
  const { status } = useAuth()
  const { toast } = useToast()
  const [ways, setWays] = useState<WayView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<MessageWay | null>(null)
  const reload = useCallback(async () => {
    const answer = await get<{ ways: WayView[] }>(messagesPath(ROOT))
    if (answer.data) setWays(answer.data.ways)
    setError(answer.error)
  }, [])
  useEffect(() => { if (status === 'authed') void reload() }, [status, reload])

  const ask = useCallback<Ways['ask']>(async (way) => {
    const answer = await get<WayAsk>(messagesPath(`${ROOT}/${way}`))
    return { ask: answer.data, error: answer.error }
  }, [])
  const press = useCallback<Ways['press']>(async (way, on, readAt) => {
    setBusy(way.way)
    const answer = await send<{ way: WayView; back: number }>('POST', messagesPath(`${ROOT}/${way.way}`), { on, ...(readAt ? { readAt } : {}) })
    setBusy(null)
    if (!answer.data) { void reload(); return { error: answer.error, old: answer.code === 'VERSION' } }
    const { way: fresh, back } = answer.data
    setWays((now) => (now ?? []).map((row) => (row.way === fresh.way ? fresh : row)))
    toast(pressedWords(fresh, back), fresh.isOn ? 'success' : 'warning', { duration: 8_000 })
    void onChanged?.()
    return null
  }, [reload, toast, onChanged])
  return { ways, error, busy, reload, ask, press }
}
