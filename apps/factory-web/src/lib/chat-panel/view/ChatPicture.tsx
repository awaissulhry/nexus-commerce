'use client'

import type { ReactElement } from 'react'
import { Factory, Flag, Image as ImageIcon, Layers, MessageSquare, Package, Tag, Users } from 'lucide-react'
import type { ReadPictures } from '../../record-picture/cache'
import type { PictureSource } from '../../record-picture/model'
import { RecordPicture } from '../../record-picture/view/RecordPicture'
import type { ChatDoor } from '../door'
import type { ChatPicture as ChatPictureModel } from '../model'
import { generalLetter } from '../profile/model'

/**
 * owr-s1-4 step 4.1 (prototype chat.js `threadInfo` pictures, css v2.css `.cav`, `.cav.tn`, `.cav.gen`, `.cd-row .pic`) — a chat's picture,
 * 40 round, ONE left edge: an order's style picture (lib/record-picture's RecordPicture, S2's part: used, never edited; cropped round
 * here), a group's tile (its colour + icon; its photo comes with web B's picture editor, owr-s1-6), General's letters, the floor's
 * "Floor · everybody" factory tile (S5). Decorative: the row's words name the chat.
 */
const GROUP_ICON = { users: Users, msg: MessageSquare, layers: Layers, image: ImageIcon, package: Package, flag: Flag, tag: Tag, factory: Factory } as const

/** The picture source of an order chat for a door (the office's batch routes, the portal's own). */
export function pictureSourceOf(recordType: 'SalesOrder' | 'PortalOrderRequest', door: ChatDoor): PictureSource {
  if (door === 'portal') return recordType === 'SalesOrder' ? 'customerOrder' : 'customerRequest'
  return recordType === 'SalesOrder' ? 'order' : 'portalOrder'
}

export function ChatPicture({ picture, door, title, read, floor = false }: { picture: ChatPictureModel | null; door: ChatDoor; title: string; read?: ReadPictures | null; floor?: boolean }): ReactElement {
  if (floor) {
    return (
      <span className="fw-cp-pic is-general" aria-hidden="true">
        <Factory aria-hidden />
      </span>
    )
  }
  if (!picture) {
    return (
      <span className="fw-cp-pic is-general" aria-hidden="true">
        <MessageSquare aria-hidden />
      </span>
    )
  }
  if (picture.kind === 'ORDER') {
    return (
      <span className="fw-cp-pic is-order" aria-hidden="true">
        <RecordPicture source={pictureSourceOf(picture.recordType, door)} recordId={picture.recordId} number={title} size="message" read={read ?? null} />
      </span>
    )
  }
  if (picture.kind === 'GROUP') {
    const Icon = GROUP_ICON[picture.icon]
    return (
      <span className={`fw-cp-pic is-group fw-cp-tone-${picture.tone}`} aria-hidden="true">
        <Icon aria-hidden />
      </span>
    )
  }
  // owr-s1-11 (look r3 r4 r5 cv-C5; prototype chat.js:26 `c.name.slice(0, 1)`, the portal's "S"): General's picture is ONE letter.
  return (
    <span className="fw-cp-pic is-general" aria-hidden="true">
      {generalLetter(picture.letters)}
    </span>
  )
}
