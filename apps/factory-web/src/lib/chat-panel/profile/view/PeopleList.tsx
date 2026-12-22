'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { AlertTriangle, Eye, Lock, Plus, Users, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../i18n/provider'
import { isFloorFaceKey } from '@nexus/factory-domain/threads/chat/floor-bridge'
import type { Face } from '../../model'
import {
  CHAT_PROFILE_NS,
  doorKey,
  everybodyKey,
  faceName,
  faceSub,
  peopleHeadKey,
  pickOnlyKey,
  rowEnd,
  sideFlag,
  type ChatDoor,
  type ChatKind,
  type PersonRow,
} from '../model'
import { FaceTile } from './FaceTile'
import '../profile.css'

/**
 * owr-s1-6 step 6.2 — the chat info's PEOPLE (chat.js:151-158, v2.css:702-705): "{n} people on this order" / "{n} people" + "Add people"
 * ↔ "Close" (only with `may.addPeople`); the add box (dashed primary on primary-soft): the pick list minus the members, each "+ Add",
 * "Everybody you can pick is here already.", the lock note (the office owner: + "People by customer"); then the members — face 38 (a
 * button to the person's profile), name (+ "(you)", + "added" in green for a moment), role · company, the side flag, "made it" or × "Take
 * <name> out"; "Nobody yet." (+ " Add the people who work on it."); General: everybody, no Add people, its note. The office order: the
 * problem line (C-row `info.problem`). One people read: the band's faces read the same answer.
 */

export interface PeopleListModel {
  readonly door: ChatDoor
  readonly kind: ChatKind
  readonly state: 'loading' | 'error' | 'ready'
  readonly people: readonly PersonRow[]
  readonly everybody: boolean
  readonly mayAdd: boolean
  readonly addOpen: boolean
  /** The add box's candidates (pick list − members); null while the pick list is read; 'failed' when it could not be read. */
  readonly candidates: readonly Face[] | null | 'failed'
  /** The person being added or taken out now (their buttons wait). */
  readonly busy: string | null
  /** The person just added: their row says "added" for a moment. */
  readonly justAdded: string | null
  /** Office, an order with a basket's problem flag on. */
  readonly problem: boolean
  /** The office owner's link to People by customer; null: no link. */
  readonly peopleByCustomerHref: string | null
  /** "Also reads it: …" (../model alsoReadsLine): who may open the chat without being in the list; null: nobody else. */
  readonly alsoReads?: string | null
  /** The designer's wall (office): a factory designer's contact with this chat's customer, with its small menu; null or absent: nothing on that row. */
  readonly contactOf?: (person: PersonRow) => ReactNode
}

export interface PeopleListActions {
  readonly onToggleAdd?: () => void
  readonly onAdd?: (userId: string) => void
  readonly onTakeOut?: (userId: string) => void
  readonly onPerson?: (faceKey: string) => void
  readonly onPeopleRetry?: () => void
}

export function PeopleList({ model, actions = {} }: { readonly model: PeopleListModel; readonly actions?: PeopleListActions }) {
  const t = useT(CHAT_PROFILE_NS)
  const locale = useLocale()
  const firstAdd = useRef<HTMLButtonElement | null>(null)
  const { door } = model
  const factory = t('faces.factory')
  const office = t('info.factoryOffice')
  const lang = locale === 'it' ? 'it' : 'en'
  // The add box opens: the focus goes to its first "Add" (the brief's keyboard rule).
  useEffect(() => {
    if (model.addOpen && Array.isArray(model.candidates)) firstAdd.current?.focus()
  }, [model.addOpen, model.candidates])

  /** `contact`: a designer's contact with the customer stands in the flag's place (the line under the name says already whose person it is). */
  const row = (face: Face, end: ReactNode, isNew: boolean, extraName: ReactNode = null, contact: ReactNode = null) => {
    const name = faceName(face, factory)
    const flag = sideFlag(face, door)
    return (
      <li key={face.key} className={`fw-cpp-p${isNew ? ' is-new' : ''}${contact ? ' has-contact' : ''}`}>
        {isFloorFaceKey(face.key) ? (
          // Session 5 N23: a floor person has no profile (the server answers 404): the face alone, no button.
          <FaceTile face={face} px={38} />
        ) : (
          <button type="button" className="fw-cpp-avb" onClick={() => actions.onPerson?.(face.key)} aria-label={t(doorKey(door, 'person', 'open'), { name })} title={name}>
            <FaceTile face={face} px={38} />
          </button>
        )}
        <span className="fw-cpp-p-text">
          <span className="fw-cpp-p-name">
            {name}
            {face.you ? <span className="fw-cpp-you"> {t(doorKey(door, 'info', 'you'))}</span> : null}
            {extraName}
          </span>
          <span className="fw-cpp-p-sub">{faceSub(face, door, lang, office)}</span>
        </span>
        {/* As the prototype's row (flex, wrapping): the flag, then the end — a candidate's "+ Add" falls under the row at 400 px. */}
        {contact ?? <span className={`fw-cpp-flag fw-cpp-t-${flag.tone}`}>{t(flag.key)}</span>}
        {end}
      </li>
    )
  }

  const count = model.people.length
  return (
    <section className="fw-cpp-sec" aria-labelledby="fw-cpp-people-h">
      <div className="fw-cpp-sec-h">
        <span id="fw-cpp-people-h">
          <Users size={15} aria-hidden />
          {t(peopleHeadKey(model.kind), { count })}
        </span>
        {model.mayAdd && !model.everybody ? (
          <Button size="sm" variant={model.addOpen ? 'secondary' : 'primary'} aria-pressed={model.addOpen} aria-expanded={model.addOpen} onClick={() => actions.onToggleAdd?.()}>
            {model.addOpen ? <X size={14} aria-hidden /> : <Plus size={14} aria-hidden />}
            <span>{model.addOpen ? t(doorKey(door, 'info', 'close')) : t(doorKey(door, 'info', 'add'))}</span>
          </Button>
        ) : null}
      </div>

      {model.problem ? (
        <p className="fw-cpp-note is-warn" role="note">
          <AlertTriangle size={13} aria-hidden />
          <span>{t('info.problem')}</span>
        </p>
      ) : null}

      {model.addOpen && model.mayAdd ? (
        <div className="fw-cpp-add" role="group" aria-label={t(doorKey(door, 'info', 'add'))}>
          {model.candidates === null ? (
            <p className="fw-cpp-quiet" role="status">
              {t('info.readingPick')}
            </p>
          ) : model.candidates === 'failed' ? (
            <p className="fw-cpp-quiet" role="alert">
              {t('info.pickFailed')}
            </p>
          ) : model.candidates.length === 0 ? (
            <p className="fw-cpp-quiet">{t('info.allHere')}</p>
          ) : (
            <ul className="fw-cpp-rows">
              {model.candidates.map((face, index) =>
                row(
                  face,
                  <Button
                    ref={index === 0 ? firstAdd : undefined}
                    size="sm"
                    variant="primary"
                    heldReason={model.busy !== null ? t('info.busy') : null}
                    onClick={() => face.userId && actions.onAdd?.(face.userId)}
                    aria-label={`${t(doorKey(door, 'info', 'addOne'))} · ${faceName(face, factory)}`}
                  >
                    <Plus size={14} aria-hidden />
                    <span>{t(doorKey(door, 'info', 'addOne'))}</span>
                  </Button>,
                  false,
                ),
              )}
            </ul>
          )}
          <p className="fw-cpp-note">
            <Lock size={13} aria-hidden />
            <span>
              {t(pickOnlyKey(door))}
              {door === 'office' && model.peopleByCustomerHref ? (
                <>
                  {' '}
                  <a className="fw-cpp-link" href={model.peopleByCustomerHref}>
                    {t('info.peopleByCustomer')}
                  </a>
                </>
              ) : null}
            </span>
          </p>
        </div>
      ) : null}

      {model.state === 'loading' ? (
        <p className="fw-cpp-quiet" role="status">
          {t('info.readingPeople')}
        </p>
      ) : model.state === 'error' ? (
        <p className="fw-cpp-quiet" role="alert">
          {t('info.peopleFailed')}{' '}
          <button type="button" className="fw-cpp-link" onClick={() => actions.onPeopleRetry?.()}>
            {t(doorKey(door, 'info', 'retry'))}
          </button>
        </p>
      ) : count === 0 ? (
        <p className="fw-cpp-quiet">
          {t('info.nobody')}
          {model.mayAdd && !model.everybody ? t(doorKey(door, 'info', 'nobodyMay')) : null}
        </p>
      ) : (
        <ul className="fw-cpp-rows">
          {model.people.map((person) => {
            const end = rowEnd(person)
            const isNew = model.justAdded !== null && person.userId === model.justAdded
            const name = faceName(person, factory)
            return row(
              person,
              end === 'madeIt' ? (
                <span className="fw-cpp-made">{t('info.madeIt')}</span>
              ) : end === 'takeOut' && person.userId ? (
                <button
                  type="button"
                  className="fw-cpp-ibtn"
                  onClick={() => model.busy === null && person.userId && actions.onTakeOut?.(person.userId)}
                  aria-label={t(doorKey(door, 'info', 'takeOut'), { name })}
                  title={t(doorKey(door, 'info', 'takeOut'), { name })}
                  aria-disabled={model.busy !== null || undefined}
                >
                  <X size={16} aria-hidden />
                </button>
              ) : null,
              isNew,
              isNew ? <span className="fw-cpp-added">{t('info.added')}</span> : null,
              model.contactOf?.(person) ?? null,
            )
          })}
        </ul>
      )}

      {model.alsoReads && model.state !== 'loading' ? (
        <p className="fw-cpp-note">
          <Eye size={13} aria-hidden />
          <span>{model.alsoReads}</span>
        </p>
      ) : null}
      {model.everybody ? (
        <p className="fw-cpp-note">
          <Users size={13} aria-hidden />
          <span>{t(everybodyKey(door))}</span>
        </p>
      ) : null}
    </section>
  )
}
