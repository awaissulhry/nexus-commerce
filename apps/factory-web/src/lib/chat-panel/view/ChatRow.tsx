'use client'

import type { ReactElement, ReactNode } from 'react'
import { Camera, History, Mic, Paperclip } from 'lucide-react'
import type { ReadPictures } from '../../record-picture/cache'
import type { ChatDoor } from '../door'
import type { ListRow, PreviewIcon } from '../model'
import { ChatPicture } from './ChatPicture'

const ICON: Readonly<Record<PreviewIcon, typeof Mic>> = { mic: Mic, camera: Camera, paperclip: Paperclip, history: History }

/**
 * owr-s1-4 step 4.1 (prototype chat.js `chatList` row, css v2.css `.cd-row`, `.cd-r1`, `.cd-r2`, `.cd-time`, `.cd-un`) — one chat of the
 * list, a button: the picture 40 · the title (cut with "…") · the time (green and bold while unread) · the last line ("Bianca: …",
 * "You: …", a voice / photo / file with its icon, a quiet line with the history icon; "No message yet" muted) · the @ badge (web B's
 * slot) · the green count. The count is said in words for a screen reader ("2 new messages"); its pill is decorative.
 */
export function ChatRow({ row, door, noMessage, newWords, read, badge, onPick }: { row: ListRow; door: ChatDoor; noMessage: string; newWords: string | null; read?: ReadPictures | null; badge?: ReactNode; onPick: (row: ListRow) => void }): ReactElement {
  const preview = row.preview
  const Icon = preview?.icon ? ICON[preview.icon] : null
  return (
    <button type="button" className={row.unread > 0 ? 'fw-cp-row is-unread' : 'fw-cp-row'} data-chat={row.key} onClick={() => onPick(row)}>
      <ChatPicture picture={row.picture} door={door} title={row.title} read={read ?? null} />
      <span className="fw-cp-rt">
        <span className="fw-cp-r1">
          <b className="fw-cp-ell">{row.title}</b>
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
