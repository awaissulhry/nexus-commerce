'use client'

import type { ReactElement } from 'react'
import { Eye, Plus, X } from 'lucide-react'
import { Menu, type MenuItemDef } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import type { Face } from '../../model'
import { FaceTile } from '../../profile/view/FaceTile'
import { CHAT_BRIDGE_NS, floorPlaceOf, floorToAdd, shownNameBad, SHOWN_NAME_MAX, type FloorPick, type PickedFloor } from '../model'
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

export interface AddFloorProps {
  /** The team leaders to pick from; null while they are read; 'failed' when they could not be read. */
  readonly pick: readonly FloorPick[] | null | 'failed'
  /** The ones in the chat or in the window already. */
  readonly inside: readonly { readonly workerId: string }[]
  readonly onAdd: (person: FloorPick) => void
}

/** "+ Add a floor person": the team leaders of the customer's company, each with their team and place. */
export function AddFloorPerson({ pick, inside, onAdd }: AddFloorProps): ReactElement {
  const t = useT(CHAT_BRIDGE_NS)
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
  const items: MenuItemDef[] = floorToAdd(pick, inside).map((person) => ({
    id: person.workerId,
    label: person.name,
    description: [floorPlaceOf(person), person.department].filter(Boolean).join(' · '),
    onSelect: () => onAdd(person),
  }))
  if (items.length === 0) return <p className="fw-cpb-quiet">{t('new.allFloor')}</p>
  return (
    <Menu
      className="fw-cpb-add"
      items={items}
      triggerProps={{ className: 'nds-btn quiet' }}
      label={
        <>
          <Plus size={15} aria-hidden /> {t('new.addFloor')}
        </>
      }
    />
  )
}
