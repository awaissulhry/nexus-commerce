'use client'

/**
 * Messages › Settings — reply time, who answers, signature, keeping. A change stands on the screen at once and is saved by
 * itself, one after the other (each save names the version it saw). When somebody else was faster, or the server says no,
 * the page reads again and says why.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MessageSettingsView, PersonView } from '@nexus/shared/messages'
import { useToast } from '@/design-system/components'
import { useAuth } from '@/lib/auth/AuthProvider'
import { get, messagesPath, send } from '../../_lib/api'

type Change = Partial<Omit<MessageSettingsView, 'version'>>
export interface Settings { settings: MessageSettingsView | null; people: PersonView[]; error: string | null; reload: () => Promise<void>; save: (change: Change) => void }

const PATH = messagesPath('/settings')

export function useSettings(): Settings {
  const { status } = useAuth()
  const { toast } = useToast()
  const [settings, setSettings] = useState<MessageSettingsView | null>(null)
  const [people, setPeople] = useState<PersonView[]>([])
  const [error, setError] = useState<string | null>(null)
  const version = useRef(0)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const open = useRef(0)

  const stand = useCallback((next: MessageSettingsView) => { version.current = next.version; setSettings(next) }, [])
  const reload = useCallback(async () => {
    const [own, team] = await Promise.all([get<{ settings: MessageSettingsView }>(PATH), get<{ people: PersonView[] }>(messagesPath('/people'))])
    if (own.data) stand(own.data.settings)
    if (team.data) setPeople(team.data.people)
    setError(own.error ?? team.error)
  }, [stand])
  useEffect(() => { if (status === 'authed') void reload() }, [status, reload])

  const save = useCallback((change: Change) => {
    setSettings((now) => (now ? { ...now, ...change } : now))
    open.current++
    queue.current = queue.current.then(async () => {
      const answer = await send<{ settings: MessageSettingsView }>('PUT', PATH, { ...change, version: version.current })
      open.current--
      if (!answer.data) {
        toast(`Not saved. ${answer.error}`, 'danger', { duration: 8_000 })
        await reload()
        return
      }
      version.current = answer.data.settings.version
      // While another change waits, the screen already shows it: only the last answer is drawn.
      if (open.current === 0) { stand(answer.data.settings); toast('Saved.', 'success', { duration: 2_000 }) }
    })
  }, [reload, stand, toast])

  return { settings, people, error, reload, save }
}
