'use client'

import type { ReactElement } from 'react'
import { Tag } from '@nexus/ui/primitives'
import { Avatar } from '../../../../../lib/record-thread/parts/Avatar'
import { useFlowWords } from '../../record/flow-words'
import type { RequestBand } from '../../record/band/api'
import '../../record/view/overview/flow-parts.css' // the face chips' look

/**
 * owr-s2-4 step 5 (O14; prototype chat.js people list) — the People window of a Draft / Sent order: each follower once, letters (never a
 * photo), the name, and whose person it is (the factory's or the customer's). Never a floor worker (the server's followers are office
 * people and the customer's own). "Nobody is on this order yet." when none.
 */
export function RequestPeople({ people }: { readonly people: NonNullable<RequestBand['people']> }): ReactElement {
  const f = useFlowWords()
  if (people.length === 0) return <p className="fw-so-hint">{f('lm.people.nobody')}</p>
  return (
    <ul className="fw-flow-ppl" aria-label={f('owr.band.people')}>
      {people.map((person) => (
        <li key={person.id} className="fw-flow-ppl-chip">
          <Avatar name={person.name} size="sm" />
          <span className="fw-flow-ppl-said">
            <b>{person.name}</b>
            <small>{person.customer ? f('owr.band.customer') : f('owr.band.factory')}</small>
          </span>
        </li>
      ))}
    </ul>
  )
}
