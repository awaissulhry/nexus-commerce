import { StoreImage } from '../../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useContext, type ReactNode } from 'react'
import { Factory, Flag, Image as ImageIcon, Layers, MessageSquare, Package, Shirt, Tag, Users, type LucideIcon } from 'lucide-react'
import type { GroupIcon } from '../../index'
import type { ChatPicture, Face } from '../../model'
import { ChatTonesContext } from '../../../record-thread/parts/list-tones'
import { faceLetters, faceToneClass, generalLetter, type ToneFace } from '../model'
import '../../../record-thread/parts/parts.css'
import '../profile.css'

/**
 * owr-s1-6 — a person's tile (no photo, D13): the server's letters on the person's ONE colour, the same as their name in the bubbles
 * (`faceTone`: `senderTone('USER:' + userId)`, the S1 lead's settle; owr-s1-17 F1: the reader's own face — `you` — in the shell's person
 * tone, as the top bar's letters); "F" on slate for a hidden face ("The factory"). Decorative: the
 * name stands in words beside it. Sizes of the design: 18 (an @ chip, owr-s1-7b), 22 (a chip), 24 (the band), 26 (the @ list), 38 (a
 * people row), 40 (a search hit, a table's person), 44 (a person card), 88 (a profile).
 */
export function FaceTile({ face, px }: { readonly face: ToneFace & Pick<Face, 'letters'>; readonly px: 18 | 22 | 24 | 26 | 38 | 40 | 44 | 88 }) {
  // owr-s1-21 (L5): in the chat panel, the colour the shown chat's bubbles gave this person (none outside the panel: the key's own).
  const chatTones = useContext(ChatTonesContext)
  return (
    <span className={`fw-cpp-face is-${px} ${faceToneClass(face, chatTones)}`} aria-hidden="true">
      {faceLetters(face)}
    </span>
  )
}

/** The eight group icons (chat.js:10 GROUP_ICONS), lucide. */
export const GROUP_ICON: Readonly<Record<GroupIcon, LucideIcon>> = {
  users: Users,
  msg: MessageSquare,
  layers: Layers,
  image: ImageIcon,
  package: Package,
  flag: Flag,
  tag: Tag,
  factory: Factory,
}

/**
 * The chat's picture in the info hero, 92 px round (chat.js:166, v2.css:699): a group — its tone and icon, or its photo (`photoUrl`, the
 * small preview the thumbnails read gave); General — its letters; an order — the panel's own order picture when the host hands it
 * (`orderPicture`, web A's ChatPicture), else a neutral shirt.
 */
export function HeroPicture({ picture, photoUrl, orderPicture, px = 92 }: { readonly picture: ChatPicture; readonly photoUrl?: string | null; readonly orderPicture?: ReactNode; readonly px?: 92 | 40 }) {
  const size = px === 40 ? ' is-40' : ''
  const icon = px === 40 ? 18 : 40
  if (picture.kind === 'GROUP') {
    const Icon = GROUP_ICON[picture.icon] ?? Users
    return (
      <span className={`fw-cpp-cav is-group fw-cpp-t-${picture.tone}${size}`} aria-hidden="true">
        {picture.photoFileId && photoUrl ? <StoreImage src={photoUrl} alt="" /> : <Icon size={icon} aria-hidden />}
      </span>
    )
  }
  // owr-s1-11 (look cv-C4 b; prototype chat.js:26): General's picture is ONE letter, as in the list and the head.
  if (picture.kind === 'GENERAL') {
    return (
      <span className={`fw-cpp-cav${size}`} aria-hidden="true">
        {generalLetter(picture.letters)}
      </span>
    )
  }
  // The order's own picture as the panel's head draws it (round, its own size): drawn as it is, never stretched.
  if (orderPicture) return <span className="fw-cpp-ordpic">{orderPicture}</span>
  return (
    <span className={`fw-cpp-cav is-order${size}`} aria-hidden="true">
      <Shirt size={icon} aria-hidden />
    </span>
  )
}
