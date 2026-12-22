'use client'

import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ClipboardPen, Eye, Hand, Layers, Mic, Shirt, TriangleAlert, Wrench } from 'lucide-react'
import { FloorButton, FloorList, FloorListRow } from '@nexus/ui/floor'
import { departmentToneClass } from '../../../../lib/department/model'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useFloorLanguage } from '../../../../lib/floor-words/provider'
import { useT } from '../../../../lib/i18n/provider'
import { PICTURE_TONE, type Picture, type PictureTile, type CallOffer } from '../six'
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
  readonly icon: ReactNode
  /** Its open call's state, in words; null: none. */
  readonly state: string | null
}

export function SixPictures({ six, more, stateOf, hurtState, onHurt, onDanger, onPicture, onMore }: {
  readonly six: readonly PictureTile<CallOffer>[]
  readonly more: readonly MoreCall[]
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
}) {
  const t = useT('floor-help')
  const fw = useFloorWords('floor-help')
  const rtl = useFloorLanguage() === 'ur'
  return (
    <div className="fw-floor-stack">
      <FloorButton size="lg" variant="danger" block className="fw-six-hurt" icon={<TriangleAlert />} onClick={onHurt}>
        <span className="fw-six-hurt-words">
          <span className="fw-six-hurt-title">{fw('six.hurt')}</span>
          <span className="fw-six-hurt-line">{hurtState ?? t('six.hurtLine')}</span>
        </span>
        {rtl ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </FloorButton>
      {six.length > 0 ? (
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
            <FloorListRow key={call.typeId} icon={call.icon} title={call.name} meta={call.state ?? t('tiles.oneTap')} onPress={() => onMore(call.typeId)} />
          ))}
        </FloorList>
      ) : null}
    </div>
  )
}
