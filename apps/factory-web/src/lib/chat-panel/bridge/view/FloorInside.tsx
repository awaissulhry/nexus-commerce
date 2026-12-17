'use client'

import type { ReactElement } from 'react'
import { Eye, Factory, Plus, Shield, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import { FaceTile } from '../../profile/view/FaceTile'
import { CHAT_BRIDGE_NS, type FloorMember, type FloorPick, type PickedFloor } from '../model'
import { AddFloorPerson, FloorPeopleRows, floorTileOf } from './FloorPeople'
import '../../profile/profile.css'
import '../bridge.css'

/**
 * Session 5 of the Owner round 2026-12-17 (N23; brief W3 point 2) — the FLOOR part of a chat's info, the office's door only: who of the floor
 * is in the chat by their real name and the name the customer reads, × takes one out, "Add people" adds a floor person with the name the
 * customer will read (the same rows as the new-chat window). Draws its model; the container is bridge/containers.tsx `FloorInside`.
 */
export interface FloorInsideModel {
  readonly people: readonly FloorMember[]
  readonly mayChange: boolean
  readonly addOpen: boolean
  readonly pick: readonly FloorPick[] | null | 'failed'
  /** The ones picked now, before "Add". */
  readonly picked: readonly PickedFloor[]
  /** Why "Add" waits; null: it adds. */
  readonly held: string | null
  /** The member taken out now, or 'add'; null: nothing on its way. */
  readonly busy: string | null
  readonly refusal: string | null
}

export interface FloorInsideActions {
  readonly onToggleAdd: () => void
  readonly onPick: (person: FloorPick) => void
  readonly onShown: (workerId: string, shownName: string) => void
  readonly onUnpick: (workerId: string) => void
  readonly onAdd: () => void
  readonly onTakeOut: (memberId: string) => void
}

export function FloorInsideView({ model, actions }: { readonly model: FloorInsideModel; readonly actions: FloorInsideActions }): ReactElement {
  const t = useT(CHAT_BRIDGE_NS)
  return (
    <section className="fw-cpp-sec fw-cpb-inside" aria-labelledby="fw-cpb-floor-h">
      <div className="fw-cpp-sec-h">
        <span id="fw-cpb-floor-h">
          <Factory size={15} aria-hidden />
          {t('info.floor', { count: model.people.length })}
        </span>
        {model.mayChange ? (
          <Button size="sm" variant={model.addOpen ? 'secondary' : 'primary'} aria-expanded={model.addOpen} onClick={actions.onToggleAdd}>
            {model.addOpen ? <X size={14} aria-hidden /> : <Plus size={14} aria-hidden />}
            <span>{t(model.addOpen ? 'info.close' : 'info.add')}</span>
          </Button>
        ) : null}
      </div>

      {model.mayChange && model.addOpen ? (
        <div className="fw-cpp-add" role="group" aria-label={t('info.add')}>
          <FloorPeopleRows floor={model.picked} onShown={actions.onShown} onOut={actions.onUnpick} />
          <AddFloorPerson pick={model.pick} inside={[...model.people, ...model.picked]} onAdd={actions.onPick} />
          {model.picked.length > 0 ? (
            <Button variant="primary" size="sm" heldReason={model.held ? t(model.held) : null} onClick={actions.onAdd}>
              <Plus size={14} aria-hidden />
              <span>{t('info.addToChat')}</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      {model.refusal ? (
        <p className="fw-cpb-quiet is-bad" role="alert">
          {t(model.refusal)}
        </p>
      ) : null}

      {model.people.length === 0 ? (
        <p className="fw-cpp-quiet">{t('info.nobody')}</p>
      ) : (
        <ul className="fw-cpp-rows">
          {model.people.map((person) => (
            <li key={person.memberId} className="fw-cpp-p">
              <FaceTile face={floorTileOf(person.name)} px={38} />
              <span className="fw-cpp-p-text">
                <span className="fw-cpp-p-name">{person.name}</span>
                <span className="fw-cpp-p-sub fw-cpb-shownas">
                  <Eye size={13} aria-hidden />
                  {t('info.shownAs', { shown: person.shownName })}
                </span>
              </span>
              {model.mayChange ? (
                <button type="button" className="fw-cpp-ibtn" aria-label={t('new.out', { name: person.name })} title={t('new.out', { name: person.name })} aria-disabled={model.busy !== null || undefined} onClick={() => (model.busy === null ? actions.onTakeOut(person.memberId) : undefined)}>
                  <X size={16} aria-hidden />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="fw-cpp-note">
        <Shield size={13} aria-hidden />
        <span>{t('info.note')}</span>
      </p>
    </section>
  )
}
