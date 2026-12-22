'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { Camera, Check, ChevronLeft, Pencil, Search, ShoppingBag, Trash2, X } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../i18n/provider'
import type { ChatInfoAnswer } from '../../index'
import { CHAT_PANEL_NS } from '../../door'
import { alsoReadsLine, CHAT_PROFILE_NS, doorKey, heroOf, infoTitleKey, type ChatDoor } from '../model'
import { HeroPicture } from './FaceTile'
import { MediaTabs, type MediaTabsActions, type MediaTabsModel } from './MediaTabs'
import { PeopleList, type PeopleListActions, type PeopleListModel } from './PeopleList'
import { PictureEdit, type PictureEditActions } from './PictureEdit'
import '../profile.css'

/**
 * owr-s1-6 step 6.2 — the CHAT INFO (the panel's view `info`; prototype chat.js:146-172 `chatProfile`, css v2.css:698-711; walks 18, 22,
 * 23; look rows r16 r17 r18 r22 r23). Head: back "Back to the chat" · "Order chat info" / "Group info" / "Chat info" · close. Hero: the
 * picture 92 (+ the camera 32 "Change the picture" with `may.picture`) · the title (+ the pencil "Change the name" with `may.rename`: a
 * field + ✓ "Save the name"; Enter saves, Esc cancels) · the sub · the acts (small buttons 30): "Search", "Open the order"
 * (`may.openOrder`), "Delete the group" (danger, `may.delete` — the window is owr-s1-5's `GroupDeleteWindow`). Then the picture edit
 * (a group, while the camera is pressed), the PEOPLE (never on the floor) and the PHOTOS, FILES AND VOICE. The info scrolls; the head
 * stays. Every button follows the answer's `may` (the server refuses anyway).
 */

export interface ChatInfoModel {
  readonly door: ChatDoor
  /** It stands beside its chat (the big view): no head, no Search, the picture of the order bigger. */
  readonly beside?: boolean
  readonly state: 'loading' | 'error' | 'ready'
  /** The error line's words key ("Chat not found." for a 404, else "The chat info could not be read."). */
  readonly errorKey: string | null
  readonly info: ChatInfoAnswer | null
  /** The group photo's small preview, when it has one. */
  readonly photoUrl: string | null
  /** The order's picture as the panel draws it (web A's ChatPicture at 92), when the host hands it. */
  readonly orderPicture?: ReactNode
  readonly rename: { readonly open: boolean; readonly value: string; readonly busy: boolean }
  readonly picEditOpen: boolean
  readonly picBusy: boolean
  /** The last outcome or refusal, in words (a status line under the acts). */
  readonly notice: { readonly key: string; readonly bad: boolean } | null
  readonly people: PeopleListModel
  /** Session 5 N23, the office on a chat with the floor: its floor people by their real names (lib/chat-panel/bridge FloorInside). */
  readonly floorPart?: ReactNode
  readonly media: MediaTabsModel
  /** Which doors the host wired: a button shows only when its door works (honest UI). */
  readonly doors: { readonly search: boolean; readonly openOrder: boolean; readonly photo: boolean }
}

export interface ChatInfoActions extends PeopleListActions, PictureEditActions, MediaTabsActions {
  readonly onBack?: () => void
  readonly onClose?: () => void
  readonly onReload?: () => void
  readonly onSearch?: () => void
  readonly onOpenOrder?: () => void
  readonly onDeleteGroup?: () => void
  readonly onPicEdit?: () => void
  readonly onRenameOpen?: () => void
  readonly onRenameChange?: (value: string) => void
  readonly onRenameSave?: () => void
  readonly onRenameCancel?: () => void
}

export function ChatInfoView({ model, actions = {} }: { readonly model: ChatInfoModel; readonly actions?: ChatInfoActions }) {
  const t = useT(CHAT_PROFILE_NS)
  const panelT = useT(CHAT_PANEL_NS)
  const life = useT('order-life')
  const locale = useLocale()
  const field = useRef<HTMLInputElement | null>(null)
  const { door, info } = model
  useEffect(() => {
    if (model.rename.open) field.current?.focus()
  }, [model.rename.open])

  const head = model.beside ? null : (
    <div className="fw-cpp-head">
      <button type="button" className="fw-cpp-ibtn" onClick={() => actions.onBack?.()} aria-label={t(doorKey(door, 'info', 'back'))} title={t(doorKey(door, 'info', 'back'))}>
        <ChevronLeft size={18} aria-hidden />
      </button>
      <h2 className="fw-cpp-head-title">{info ? t(infoTitleKey(info.kind)) : t('info.chat')}</h2>
      {door === 'floor' ? null : (
        <button type="button" className="fw-cpp-ibtn" onClick={() => actions.onClose?.()} aria-label={t(doorKey(door, 'info', 'closeChat'))} title={t(doorKey(door, 'info', 'closeChat'))}>
          <X size={18} aria-hidden />
        </button>
      )}
    </div>
  )

  if (model.state !== 'ready' || !info) {
    return (
      <div className={`fw-cpp${door === 'floor' ? ' is-floor' : ''}${model.beside ? ' is-beside' : ''}`}>
        {head}
        <div className="fw-cpp-body">
          {/* owr-s1-11 (look r16): the panel's own state lines (the chat list's `.fw-cp-state`): 16 × 14, grey; Try again a button. */}
          {model.state === 'loading' ? (
            <p className="fw-cpp-state" role="status">
              {t('info.reading')}
            </p>
          ) : (
            <div className="fw-cpp-state" role="alert">
              <span>{t(model.errorKey ?? 'info.failed')}</span>
              {model.errorKey !== 'info.notFound' ? (
                <Button size="sm" onClick={() => actions.onReload?.()}>
                  {t(doorKey(door, 'info', 'retry'))}
                </Button>
              ) : null}
            </div>
          )}
        </div>
      </div>
    )
  }

  const hero = heroOf(info, door, model.people.state === 'ready' ? model.people.people.length : null, { t: panelT, life })
  const group = info.kind === 'GROUP'
  const mayPicture = group && info.may.picture && door !== 'floor'
  const mayRename = group && info.may.rename && door !== 'floor'

  return (
    <div className={`fw-cpp${door === 'floor' ? ' is-floor' : ''}${model.beside ? ' is-beside' : ''}`}>
      {head}
      <div className="fw-cpp-body">
        <div className="fw-cpp-hero">
          <span className="fw-cpp-pic">
            {/* The prototype draws an order's picture at its head size (40, r22 r23); a group's and General's at 92. */}
            <HeroPicture picture={info.picture} photoUrl={model.photoUrl} orderPicture={model.orderPicture} px={info.picture.kind === 'ORDER' && !model.beside ? 40 : 92} />
            {mayPicture ? (
              <button
                type="button"
                className="fw-cpp-pic-edit"
                aria-pressed={model.picEditOpen}
                onClick={() => actions.onPicEdit?.()}
                aria-label={t(doorKey(door, 'info', 'picture'))}
                title={t(doorKey(door, 'info', 'picture'))}
              >
                <Camera size={15} aria-hidden />
              </button>
            ) : null}
          </span>
          {mayRename && model.rename.open ? (
            <div className="fw-cpp-rename">
              <Input
                ref={field}
                value={model.rename.value}
                maxLength={60}
                aria-label={t('info.nameLabel')}
                onChange={(event) => actions.onRenameChange?.(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    actions.onRenameSave?.()
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    actions.onRenameCancel?.()
                  }
                }}
              />
              <Button size="sm" heldReason={model.rename.busy ? t('info.busy') : null} onClick={() => actions.onRenameSave?.()} aria-label={t(doorKey(door, 'info', 'saveName'))} title={t(doorKey(door, 'info', 'saveName'))}>
                <Check size={14} aria-hidden />
              </Button>
            </div>
          ) : (
            <h3 className="fw-cpp-title">
              <span>{hero.title}</span>
              {mayRename ? (
                <button type="button" className="fw-cpp-ibtn" onClick={() => actions.onRenameOpen?.()} aria-label={t(doorKey(door, 'info', 'rename'))} title={t(doorKey(door, 'info', 'rename'))}>
                  <Pencil size={16} aria-hidden />
                </button>
              ) : null}
            </h3>
          )}
          <p className="fw-cpp-sub">{hero.sub}</p>
          <div className="fw-cpp-acts">
            {model.doors.search && !model.beside ? (
              <Button size="sm" onClick={() => actions.onSearch?.()}>
                <Search size={14} aria-hidden />
                <span>{t(doorKey(door, 'info', 'search'))}</span>
              </Button>
            ) : null}
            {info.may.openOrder && model.doors.openOrder ? (
              <Button size="sm" onClick={() => actions.onOpenOrder?.()}>
                <ShoppingBag size={14} aria-hidden />
                <span>{t(doorKey(door, 'info', 'openOrder'))}</span>
              </Button>
            ) : null}
            {group && info.may.delete ? (
              <Button size="sm" variant="danger" onClick={() => actions.onDeleteGroup?.()}>
                <Trash2 size={14} aria-hidden />
                <span>{t(doorKey(door, 'info', 'delete'))}</span>
              </Button>
            ) : null}
          </div>
          {model.notice ? (
            <p className={`fw-cpp-status${model.notice.bad ? ' is-bad' : ''}`} role={model.notice.bad ? 'alert' : 'status'}>
              {t(model.notice.key)}
            </p>
          ) : null}
        </div>

        {mayPicture && model.picEditOpen && info.picture.kind === 'GROUP' ? (
          <PictureEdit
            model={{
              door,
              tone: info.picture.tone,
              icon: info.picture.icon,
              photo: info.picture.photoFileId ? { fileId: info.picture.photoFileId, url: model.photoUrl } : null,
              busy: model.picBusy,
              canLoad: model.doors.photo,
            }}
            actions={actions}
          />
        ) : null}

        {door === 'floor' ? null : <PeopleList model={{ ...model.people, alsoReads: alsoReadsLine(info, door, locale === 'it' ? 'it' : 'en', t) }} actions={actions} />}
        {model.floorPart ?? null}
        <MediaTabs model={model.media} actions={actions} />
      </div>
    </div>
  )
}
