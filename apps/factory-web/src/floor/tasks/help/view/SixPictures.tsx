'use client'

import type { ReactNode } from 'react'
import { ClipboardPen, Eye, Hand, Layers, Mic, Shirt, Wrench } from 'lucide-react'
import { FloorButton, FloorList, FloorListRow } from '@nexus/ui/floor'
import { departmentToneClass } from '../../../../lib/department/model'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useT } from '../../../../lib/i18n/provider'
import { PICTURE_TONE, type Picture, type PictureTile, type CallOffer } from '../six'
import { HurtButton } from './HurtButton'
import '../../../../lib/department/department.css'
import '../../../../lib/dept-solid/dept-solid.css'
import '../help.css'

/**
 * "What is wrong?" as every door of Help draws it (the page Help, and the window over a basket): "Someone is hurt" big and red, the six
 * pictures, then the site's other calls by their names. A picture whose call is open or still on this device says so in its place. Draws;
 * the container sends.
 */
const ICON: Readonly<Record<Picture, ReactNode>> = { machine: <Wrench />, material: <Layers />, piece: <Shirt />, design: <Eye />, leader: <Hand />, other: <Mic /> }

export interface MoreCall {
  readonly typeId: string
  readonly name: string
  /** The same in English, small beside it, where the page is in another alphabet; absent: none. */
  readonly english?: string | null
  readonly icon: ReactNode
  /** Its open call's state, in words; null: none. */
  readonly state: string | null
}

export function SixPictures({ six, more, online, stateOf, hurtState, onHurt, onDanger, onPicture, onMore, onBasket }: {
  readonly six: readonly PictureTile<CallOffer>[]
  readonly more: readonly MoreCall[]
  /** The office can be reached now. */
  readonly online: boolean
  /** What is known of the call behind a picture ("Seen", "Saved on this tablet"); null: nothing yet. */
  readonly stateOf: (typeId: string) => string | null
  /** The call for a person hurt waits here: not sent yet; null: none waits. */
  readonly hurtState?: string | null
  /** A person is hurt: the call goes out with this press. */
  readonly onHurt: () => void
  /** A danger, a near miss, an accident to write down: no call. */
  readonly onDanger: () => void
  readonly onPicture: (tile: PictureTile<CallOffer>) => void
  readonly onMore: (typeId: string) => void
  /** What is about a basket: scan it first. Absent: the basket is known, or nothing here is about one. */
  readonly onBasket?: (() => void) | undefined
}) {
  const t = useT('floor-help')
  const fw = useFloorWords('floor-help')
  return (
    <div className="fw-floor-stack">
      <HurtButton online={online} onPress={onHurt} state={hurtState} />
      {six.length > 0 || onBasket ? (
        <div className="fw-six" role="group" aria-label={t('six.title')}>
          {six.map((tile) => {
            const state = tile.type ? stateOf(tile.type.id) : null
            return (
              <FloorButton key={tile.picture} size="lg" variant="secondary" className={`fw-six-tile ${departmentToneClass(PICTURE_TONE[tile.picture])}`} data-picture={tile.picture} icon={ICON[tile.picture]} onClick={() => onPicture(tile)}>
                <span className="fw-six-word">{fw(`six.${tile.picture}`)}</span>
                {state ? <span className="fw-six-state">{state}</span> : null}
              </FloorButton>
            )
          })}
          {onBasket ? (
            <FloorButton size="lg" variant="secondary" className={`fw-six-tile ${departmentToneClass('pink')}`} data-picture="basket" icon={<Shirt />} onClick={onBasket}>
              <span className="fw-six-word">{fw('six.basket')}</span>
            </FloorButton>
          ) : null}
        </div>
      ) : (
        <p className="fw-floor-lead">{t('tiles.none')}</p>
      )}
      {/* Quiet, under the pictures: to write a danger down calls nobody. */}
      <FloorButton size="md" variant="quiet" block icon={<ClipboardPen />} onClick={onDanger}>
        {fw('six.danger')}
      </FloorButton>
      {more.length > 0 ? (
        <FloorList label={t('six.more')}>
          {more.map((call) => (
            <FloorListRow key={call.typeId} icon={call.icon} title={call.name} meta={[call.english, call.state ?? t('tiles.oneTap')].filter(Boolean).join(' · ')} onPress={() => onMore(call.typeId)} />
          ))}
        </FloorList>
      ) : null}
    </div>
  )
}
