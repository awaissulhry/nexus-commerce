'use client'

import { useEffect, useState } from 'react'
import type { ChatInfoAnswer, ChatPanelApi, ChatTarget } from '../../../lib/chat-panel'
import { chatKeyOf, keyOf } from '../../../lib/chat-panel/model'

/**
 * A chat on screen that the list does not hold (an older one, further down than its first page; opened from Today or from a notice): its name and its
 * customer, asked of the server behind the chat's own wall (GET /chat/threads/…/info). Null while it is read, while the list holds it, or for no chat.
 */
export function useUnlisted(api: ChatPanelApi, target: ChatTarget | null, unlisted: boolean): ChatInfoAnswer | null {
  const [found, setFound] = useState<{ readonly key: string; readonly info: ChatInfoAnswer } | null>(null)
  const key = target && unlisted && chatKeyOf(target) ? keyOf(target) : null
  useEffect(() => {
    const at = key?.indexOf(':') ?? -1
    const chat = key ? chatKeyOf({ type: key.slice(0, at), id: key.slice(at + 1) }) : null
    if (!key || !chat) return
    const control = new AbortController()
    // Not answered: the conversation itself says why it does not open.
    api.info(chat, control.signal).then((info) => setFound({ key, info })).catch(() => undefined)
    return () => control.abort()
  }, [api, key])
  return found && found.key === key ? found.info : null
}
