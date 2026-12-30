'use client'

import { Lock, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../i18n/provider'
import type { MentionPerson } from '../../../record-thread/helpers/model'
import { formOf, type ChatDoor } from '../../door'
import { CHAT_PROFILE_NS, faceSub, firstNameOf } from '../../profile/model'
import { FaceTile } from '../../profile/view/FaceTile'
import type { MentionFace } from '../mentions'
import { CHAT_SEARCH_NS } from '../model'
import '../../../record-thread/voice/voice.css'
import '../search.css'

/**
 * owr-s1-7b step 7.2 (prototype chat.js:132-138, css v2.css:795-800, :803) — the parts of the chat's @ the composer draws through the host's
 * ChatMentions (rt/helpers/view/MentionInput keeps the list's keys: ↑ ↓, Enter picks, Esc closes). Views only: the container
 * (../containers.tsx `MentionPicker`) reads the chat's people and hands them here. Door words: the office "tu", the portal "voi".
 */

/** The writing row's round 40 "@" (bold): pressed while the list is open or a person is named. */
export function MentionAtButton({ door, pressed, onPress }: { readonly door: ChatDoor; readonly pressed: boolean; readonly onPress: () => void }) {
  const t = useT(CHAT_SEARCH_NS)
  const words = t(`at.${formOf(door)}.button`)
  return (
    <Button size="sm" variant="secondary" className="fw-rt-roundbtn fw-cps-atbtn" active={pressed} aria-pressed={pressed} aria-label={words} title={words} onClick={onPress}>
      <span aria-hidden="true">@</span>
    </Button>
  )
}

/** One person of the list: the face (26, the person's ONE colour, as in the bubbles), the name bold, what they do muted. */
export function MentionOption({ face, door }: { readonly face: MentionFace; readonly door: ChatDoor }) {
  const t = useT(CHAT_PROFILE_NS)
  const locale = useLocale()
  const sub = faceSub(face, door, locale === 'it' ? 'it' : 'en', t('info.factoryOffice'))
  return (
    <>
      <FaceTile face={face} px={26} />
      <span className="fw-cps-atwho">
        <span className="fw-cps-atname">{face.name}</span>
        {sub ? <span className="fw-cps-atsub">{sub}</span> : null}
      </span>
    </>
  )
}

/** The list when the chat has nobody else. */
export function MentionEmpty() {
  const t = useT(CHAT_SEARCH_NS)
  return <p className="fw-cps-atempty">{t('at.nobody')}</p>
}

/**
 * The list's end, the lock note: "You mention the people of this chat." then — for a reader who may add people — "Not in the list?" and
 * the link "Add the person first." (the chat's info with Add people open); else "Not in the list? A person who manages the chat adds
 * them first." A mention never opens a chat to a person outside it.
 */
export function MentionNote({ door, onAddFirst }: { readonly door: ChatDoor; readonly onAddFirst: (() => void) | null }) {
  const t = useT(CHAT_SEARCH_NS)
  const form = formOf(door)
  return (
    <p className="fw-cps-atnote">
      <Lock size={13} aria-hidden />
      <span>
        {t(`at.${form}.note`)}{' '}
        {onAddFirst ? (
          <>
            {t('at.notListed')}{' '}
            <button type="button" className="fw-cps-atlink" onClick={onAddFirst}>
              {t(`at.${form}.addFirst`)}
            </button>
          </>
        ) : (
          t('at.askManager')
        )}
      </span>
    </p>
  )
}

/** Under the box: "You mention:" and one chip per person named — face 18 · "@First" · × "Do not mention <First>". */
export function MentionChips({ door, people, onDrop }: { readonly door: ChatDoor; readonly people: readonly { readonly person: MentionPerson; readonly face: MentionFace }[]; readonly onDrop: (person: MentionPerson) => void }) {
  const t = useT(CHAT_SEARCH_NS)
  const form = formOf(door)
  if (people.length === 0) return null
  return (
    <div className="fw-cps-atchips">
      <span className="fw-cps-atcap">{t(`at.${form}.youMention`)}</span>
      {people.map(({ person, face }) => {
        const first = firstNameOf(person.name)
        const drop = t(`at.${form}.drop`, { name: first })
        return (
          <span key={person.id} className="fw-cps-atchip">
            <FaceTile face={face} px={18} />
            <span>{`@${first}`}</span>
            <button type="button" className="fw-cps-atchip-x" aria-label={drop} title={drop} onClick={() => onDrop(person)}>
              <X size={12} aria-hidden />
            </button>
          </span>
        )
      })}
    </div>
  )
}
