'use client'

import type { ReactElement, ReactNode } from 'react'
import { Camera, History, Mic, Paperclip, Users } from 'lucide-react'
import type { ReadPictures } from '../../record-picture/cache'
import type { ChatDoor } from '../door'
import type { ListRow, PreviewIcon } from '../model'
import { ChatPicture } from './ChatPicture'

const ICON: Readonly<Record<PreviewIcon, typeof Mic>> = { mic: Mic, camera: Camera, paperclip: Paperclip, history: History, users: Users /* owr-s1-c4b */ }

/**
 * owr-s5-3 (lead 68, decision A; additive): what a row draws — the office's and the portal's ListRow fits as it is; the floor's Chat page
 * passes its own row (its keys are "everybody" / a basket's id, no ChatKey), its own `picture` (the basket's) and the chat open (`current`:
 * `is-on` + aria-current, the prototype's `cd-row on`). Without `picture` and `current` the row draws exactly as before.
 */
export type ChatRowLike = Pick<ListRow, 'key' | 'title' | 'time' | 'timeOn' | 'preview' | 'unread'> & { readonly picture: ListRow['picture'] | null; /** Beside the name, muted: its number, whose it is. */ readonly ref?: string }

/**
 * owr-s1-4 step 4.1 (prototype chat.js `chatList` row, css v2.css `.cd-row`, `.cd-r1`, `.cd-r2`, `.cd-time`, `.cd-un`) — one chat of the
 * list, a button: the picture 40 · the name, and beside it muted its number and whose it is (cut first) · the time (green and bold while unread) · the last line ("Bianca: …",
 * "You: …", a voice / photo / file with its icon, a quiet line with the history icon; "No message yet" muted) · the @ badge (web B's
 * slot) · the green count. The count is said in words for a screen reader ("2 new messages"); its pill is decorative.
 */
export function ChatRow<R extends ChatRowLike>({
  row,
  door,
  noMessage,
  newWords,
  read,
  badge,
  picture,
  current = false,
  onPick,
}: {
  row: R
  door: ChatDoor
  noMessage: string
  newWords: string | null
  read?: ReadPictures | null
  badge?: ReactNode
  /** Drawn in place of ChatPicture (the floor: the basket's picture, the factory tile). */
  picture?: ReactNode
  /** The chat open beside the list. */
  current?: boolean
  onPick: (row: R) => void
}): ReactElement {
  const preview = row.preview
  const Icon = preview?.icon ? ICON[preview.icon] : null
  const cls = ['fw-cp-row', row.unread > 0 ? 'is-unread' : '', current ? 'is-on' : ''].filter(Boolean).join(' ')
  return (
    <button type="button" className={cls} aria-current={current ? 'true' : undefined} data-chat={row.key} onClick={() => onPick(row)}>
      {picture ?? <ChatPicture picture={row.picture} door={door} title={row.title} read={read ?? null} />}
      <span className="fw-cp-rt">
        <span className="fw-cp-r1">
          <span className="fw-cp-ell fw-cp-name">
            <b>{row.title}</b>
            {row.ref ? <span className="fw-cp-ref">{row.ref}</span> : null}
          </span>
          {row.time ? <span className={row.timeOn ? 'fw-cp-time is-on' : 'fw-cp-time'}>{row.time}</span> : null}
        </span>
        <span className="fw-cp-r2">
          <span className="fw-cp-ell fw-cp-prev">
            {preview ? (
              <>
                {preview.who ? <b>{preview.who}:</b> : null}
                {preview.who ? ' ' : null}
                {Icon ? <Icon aria-hidden /> : null}
                {preview.text}
              </>
            ) : (
              <span className="fw-cp-muted">{noMessage}</span>
            )}
          </span>
          {badge}
          {row.unread > 0 ? (
            <span className="fw-cp-un" aria-hidden="true">
              {row.unread > 99 ? '99+' : row.unread}
            </span>
          ) : null}
          {newWords ? <span className="nds-vh">{newWords}</span> : null}
        </span>
      </span>
    </button>
  )
}
