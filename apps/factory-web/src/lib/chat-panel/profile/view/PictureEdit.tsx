'use client'

import { StoreImage } from '../../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useRef } from 'react'
import { Upload } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import type { GroupIcon, GroupTone } from '../../index'
import { GROUP_ICONS, GROUP_TONES } from '../../schemas'
import { CHAT_PROFILE_NS, doorKey, type ChatDoor } from '../model'
import { GROUP_ICON } from './FaceTile'
import '../profile.css'

/**
 * owr-s1-6 step 6.2 — the group's PICTURE EDIT (chat.js:160-162, v2.css:706-708), under the hero while the camera is pressed: "Colour"
 * — 8 round swatches 30 (the DS group tones blue · emerald · orange · pink · violet · cyan · yellow · red); "Picture" — 8 square icons 34
 * (Users MessageSquare Layers Image Package Flag Tag Factory); "Or a photo" — "Load a photo…" (the S1 lead: a group photo is a file, not a
 * person; the prototype's "In the real app you load your own photo here." is a prototype note, never built). Each swatch and icon is a
 * button with a name and `aria-pressed`; the pressed one has a 2 px primary ring. A choice of tone or icon drops a photo (as the
 * prototype's `topicPic`).
 */

export interface PictureEditModel {
  readonly door: ChatDoor
  readonly tone: GroupTone
  readonly icon: GroupIcon
  /** The group's photo now (its small preview), or null. */
  readonly photo: { readonly fileId: string; readonly url: string | null } | null
  readonly busy: boolean
  /** The host can upload a photo (./host.tsx `uploadGroupPhoto`): "Load a photo…" shows only then. */
  readonly canLoad: boolean
}

export interface PictureEditActions {
  readonly onTone?: (tone: GroupTone) => void
  readonly onIcon?: (icon: GroupIcon) => void
  readonly onPhoto?: (file: File) => void
}

export function PictureEdit({ model, actions = {} }: { readonly model: PictureEditModel; readonly actions?: PictureEditActions }) {
  const t = useT(CHAT_PROFILE_NS)
  const input = useRef<HTMLInputElement | null>(null)
  const held = model.busy ? t('info.busy') : null
  return (
    <div className="fw-cpp-picedit" role="group" aria-label={t(doorKey(model.door, 'info', 'picture'))}>
      <p className="fw-cpp-picedit-h" id="fw-cpp-tone-h">
        {t('info.colour')}
      </p>
      <div className="fw-cpp-sw-row" role="group" aria-labelledby="fw-cpp-tone-h">
        {GROUP_TONES.map((tone) => (
          <button
            key={tone}
            type="button"
            className={`fw-cpp-sw fw-cpp-t-${tone}`}
            aria-pressed={!model.photo && model.tone === tone}
            aria-label={t('info.colourOf', { tone: t(`info.tones.${tone}`) })}
            title={t(`info.tones.${tone}`)}
            aria-disabled={model.busy || undefined}
            onClick={() => !model.busy && actions.onTone?.(tone)}
          />
        ))}
      </div>
      <p className="fw-cpp-picedit-h" id="fw-cpp-icon-h">
        {t('info.icon')}
      </p>
      <div className="fw-cpp-sw-row" role="group" aria-labelledby="fw-cpp-icon-h">
        {GROUP_ICONS.map((icon) => {
          const Icon = GROUP_ICON[icon]
          return (
            <button
              key={icon}
              type="button"
              className="fw-cpp-swi"
              aria-pressed={!model.photo && model.icon === icon}
              aria-label={t('info.iconOf', { icon: t(`info.icons.${icon}`) })}
              title={t(`info.icons.${icon}`)}
              aria-disabled={model.busy || undefined}
              onClick={() => !model.busy && actions.onIcon?.(icon)}
            >
              <Icon size={17} aria-hidden />
            </button>
          )
        })}
      </div>
      {model.canLoad || model.photo ? <p className="fw-cpp-picedit-h">{t('info.photo')}</p> : null}
      <div className="fw-cpp-sw-row">
        {model.photo ? (
          <span className="fw-cpp-swp is-on" role="img" aria-label={t('info.photoNow')}>
            {model.photo.url ? <StoreImage src={model.photo.url} alt="" /> : null}
          </span>
        ) : null}
        {model.canLoad ? (
          <>
            <Button size="sm" heldReason={held} onClick={() => input.current?.click()}>
              <Upload size={14} aria-hidden />
              <span>{t(doorKey(model.door, 'info', 'loadPhoto'))}</span>
            </Button>
            <input
              ref={input}
              className="fw-cpp-file"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (file) actions.onPhoto?.(file)
              }}
            />
          </>
        ) : null}
      </div>
    </div>
  )
}
