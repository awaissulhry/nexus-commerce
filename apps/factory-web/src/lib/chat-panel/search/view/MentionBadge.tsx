'use client'

import { useT } from '../../../i18n/provider'
import { formOf, type ChatDoor } from '../../door'
import { CHAT_SEARCH_NS } from '../model'
import '../search.css'

/**
 * owr-s1-7 step 7.2 (the part outside rt/) — a list row's amber round "@" (prototype chat.js:106 `cd-atb`, css v2.css:798): an unread
 * message of the chat names the reader (`ConversationRow.mentioned`, contract § 1). Its title says so; the row's own name carries the
 * words for a screen reader too. Nothing when the row is not mentioned.
 */
export function MentionBadgeView({ mentioned, door }: { readonly mentioned: boolean; readonly door: ChatDoor }) {
  const t = useT(CHAT_SEARCH_NS)
  if (!mentioned) return null
  const words = t(`at.${formOf(door)}.badge`)
  return (
    <span className="fw-cps-atb" title={words} role="img" aria-label={words}>
      @
    </span>
  )
}
