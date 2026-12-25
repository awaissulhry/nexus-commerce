'use client'

import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { HAND_NS, type HandChip } from '../model'
import '../hand.css'

/** `state` null: what they do now is not known. */
type Chip = Omit<HandChip, 'state'> & { readonly state: HandChip['state'] | null }

/**
 * S5 N25 (picture office-basket, "Give it to"): the people a basket may go to, each one button — the face, the name and what they do now
 * (Has it · Working · Given · Free · Not signed in). A person who has it already is marked and cannot be given it again.
 */
export function PersonChips<P extends Chip>({ people, label, held, onGive }: { readonly people: readonly P[]; readonly label: string; readonly held: string | null; readonly onGive: (person: P) => void }) {
  const t = useT(HAND_NS)
  return (
    <div className="fw-handw-people" role="group" aria-label={label}>
      {people.map((person) => (
        <Button key={person.key} size="sm" variant="secondary" className="fw-handw-person" title={person.name} aria-pressed={person.state === 'HAS'} heldReason={person.state === 'HAS' ? t('basket.has', { name: person.label }) : held} onClick={() => onGive(person)}>
          <PeoplePicture source={{ name: person.name, who: 'person' }} size="sm" nameBeside />
          <bdi>{person.label}</bdi>
          {person.state ? <span className={`fw-handw-st is-${person.state.toLowerCase()}`}>{t(`state.${person.state}`)}</span> : null}
        </Button>
      ))}
    </div>
  )
}
