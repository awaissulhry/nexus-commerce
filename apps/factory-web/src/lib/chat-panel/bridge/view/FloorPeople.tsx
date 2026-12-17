'use client'

import { useState, type ReactElement } from 'react'
import { Eye, Plus, X } from 'lucide-react'
import { DetailPopover } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { ListboxPanel } from '../../../i18n/ds-parts'
import { useT } from '../../../i18n/provider'
import type { Face } from '../../model'
import { FaceTile } from '../../profile/view/FaceTile'
import { CHAT_BRIDGE_NS, floorOptionsOf, floorToAdd, shownNameBad, SHOWN_NAME_MAX, type FloorPick, type PickedFloor } from '../model'
import '../bridge.css'

/**
 * Session 5 of the Owner round 2026-12-17 (N23; picture office-bridge-new) — the floor people of a chat before they go in: one row for each
 * (who it is at the left, the name the customer will read at the right, ×) and "+ Add a floor person". The new-chat window and the chat's
 * info ("Add people" of the floor) draw the same rows.
 */

/** A floor person's letters on slate (no id on the face: no person colour, as every floor face). */
export const floorTileOf = (name: string): Pick<Face, 'userId' | 'hidden' | 'letters'> => ({
  userId: null,
  hidden: false,
  letters: name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0] ?? '')
    .join(''),
})

export interface FloorPeopleRowsProps {
  readonly floor: readonly PickedFloor[]
  readonly onShown: (workerId: string, shownName: string) => void
  readonly onOut: (workerId: string) => void
}

export function FloorPeopleRows({ floor, onShown, onOut }: FloorPeopleRowsProps): ReactElement | null {
  const t = useT(CHAT_BRIDGE_NS)
  if (floor.length === 0) return null
  return (
    <ul className="fw-cpb-floor">
      {floor.map((person) => (
        <li key={person.workerId}>
          <FaceTile face={floorTileOf(person.name)} px={26} />
          <span className="fw-cpb-who">
            <b>{person.name}</b>
            <span>{person.sub}</span>
          </span>
          <Input
            value={person.shownName}
            maxLength={SHOWN_NAME_MAX}
            leadingIcon={<Eye size={15} aria-hidden />}
            fieldClassName="fw-cpb-shown"
            aria-label={t('new.shownOf', { name: person.name })}
            aria-invalid={shownNameBad(person.shownName) || undefined}
            onChange={(event) => onShown(person.workerId, event.currentTarget.value)}
          />
          <Button variant="quiet" className="icon" aria-label={t('new.out', { name: person.name })} title={t('new.out', { name: person.name })} onClick={() => onOut(person.workerId)}>
            <X size={16} aria-hidden />
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** So many people are read at one glance (two lines each); a longer list has the search field. */
const SHORT_LIST = 5

export interface AddFloorProps {
  /** The floor people to pick from (the team leaders first); null while they are read; 'failed' when they could not be read. */
  readonly pick: readonly FloorPick[] | null | 'failed'
  /** The ones in the chat or in the window already. */
  readonly inside: readonly { readonly workerId: string }[]
  readonly onAdd: (person: FloorPick) => void
}

/**
 * "+ Add a floor person": the floor people of the customer's company — the ones who lead a team first, then everybody else — each with
 * their team, place and department. More than five have the DS search field (names, teams, departments). The list closes with a pick; Esc
 * and Tab go back to the button (the list is drawn over the window, outside its Tab order).
 */
export function AddFloorPerson({ pick, inside, onAdd }: AddFloorProps): ReactElement {
  const t = useT(CHAT_BRIDGE_NS)
  const [open, setOpen] = useState(false)
  if (pick === null)
    return (
      <p className="fw-cpb-quiet" role="status">
        {t('new.readingFloor')}
      </p>
    )
  if (pick === 'failed')
    return (
      <p className="fw-cpb-quiet is-bad" role="alert">
        {t('new.floorFailed')}
      </p>
    )
  if (pick.length === 0) return <p className="fw-cpb-quiet">{t('new.noFloor')}</p>
  const people = floorToAdd(pick, inside)
  if (people.length === 0) return <p className="fw-cpb-quiet">{t('new.allFloor')}</p>
  return (
    <DetailPopover
      open={open}
      onOpenChange={setOpen}
      hoverDelay={0}
      trigger={
        <span className="fw-cpb-add-words">
          <Plus size={15} aria-hidden /> {t('new.addFloor')}
        </span>
      }
      triggerLabel={t('new.addFloor')}
      triggerClassName="nds-btn quiet fw-cpb-add"
      label={t('new.addFloor')}
      panelClassName="fw-cpb-pick"
    >
      {({ close }) => (
        <div
          className="fw-cpb-pick-in"
          onKeyDown={(event) => {
            if (event.key !== 'Tab') return
            event.preventDefault()
            event.stopPropagation()
            close({ returnFocus: true })
          }}
        >
          <ListboxPanel
            options={floorOptionsOf(people, t)}
            ariaLabel={t('new.addFloor')}
            searchable={people.length > SHORT_LIST}
            searchPlaceholder={t('new.findFloor')}
            style={{ position: 'relative', width: '100%' }}
            onCommit={(workerId) => {
              const person = people.find((one) => one.workerId === workerId)
              close({ returnFocus: true })
              if (person) onAdd(person)
            }}
            onCancel={() => close({ returnFocus: true })}
          />
        </div>
      )}
    </DetailPopover>
  )
}
