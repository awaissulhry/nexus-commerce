'use client'

import { Users } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import { bandFaces, CHAT_PROFILE_NS, doorKey, type ChatDoor, type PersonRow } from '../model'
import { FaceTile } from './FaceTile'
import '../profile.css'
import { FirstRead } from '../../../stand-still/FirstRead'
import { Place } from '../../../stand-still/Place'

/**
 * owr-s1-6 step 6.4 — the band's PEOPLE button (prototype chat.js:38 `peopleBtn`, css v2.css:711; walk 23; look rows r11 r22 r23): up to
 * four faces 24 overlapping (−4 px, a 2 px ring in the button's surface inside the 24: v2.css:711 + :1394, owr-s1-21) + "{n} people", or the people icon + "Add people"; title "The people who work on
 * this order"; a press opens the panel at that chat's info (`app.js:119` `chatPeople`). ONE read — the chat's people read (owr-s1-1),
 * the same answer as the info's people list, so the band and the chat never disagree. Never a floor person; on the portal a factory
 * person not given to the brand is "The factory" (F on slate). Nothing is drawn while the read runs or when it fails (the band stays as
 * it was), nor when nobody is in the chat and the reader may add nobody (the screen never offers what the server would refuse).
 */

export interface PeopleFacesModel {
  readonly door: ChatDoor
  readonly state: 'loading' | 'error' | 'ready'
  readonly people: readonly PersonRow[]
  readonly mayAdd: boolean
}

export function PeopleFacesView({ model, onOpen, controls, className }: { readonly model: PeopleFacesModel; readonly onOpen?: () => void; readonly controls?: string; readonly className?: string }) {
  const t = useT(CHAT_PROFILE_NS)
  // The head of a record takes a second line for them.
  if (model.state === 'loading') {
    const place = (
      <Place>
        <Button className="fw-cpp-pbtn" tabIndex={-1}>
          <Users size={16} aria-hidden />
          <span>{t(doorKey(model.door, 'faces', 'add'))}</span>
        </Button>
      </Place>
    )
    return (
      <>
        <FirstRead head />
        {className ? <span className={className}>{place}</span> : place}
      </>
    )
  }
  if (model.state !== 'ready') return null
  const { faces, count } = bandFaces(model.people)
  if (count === 0 && !model.mayAdd) return null
  const title = t('faces.title')
  const button = (
    <Button className="fw-cpp-pbtn" onClick={() => onOpen?.()} title={title} aria-controls={controls} data-people-faces="">
      {count > 0 ? (
        <>
          <span className="fw-cpp-stack" aria-hidden="true">
            {faces.map((face) => (
              <FaceTile key={face.key} face={face} px={24} />
            ))}
          </span>
          <span>{t('faces.people', { count })}</span>
        </>
      ) : (
        <>
          <Users size={16} aria-hidden />
          <span>{t(doorKey(model.door, 'faces', 'add'))}</span>
        </>
      )}
    </Button>
  )
  return className ? <span className={className}>{button}</span> : button
}
