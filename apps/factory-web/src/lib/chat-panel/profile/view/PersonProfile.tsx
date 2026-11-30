'use client'

import type { ReactNode } from 'react'
import { ChevronLeft, Lock, MessageSquare, Search, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../i18n/provider'
import { CHAT_PANEL_NS } from '../../door'
import type { PersonAnswer } from '../../index'
import type { ConversationRow } from '../../model'
import { CHAT_PROFILE_NS, chatKeyText, doorKey, faceName, faceSub, firstNameOf, personShows, rowWordsOf, type ChatDoor } from '../model'
import { FaceTile, HeroPicture } from './FaceTile'
import '../profile.css'

/**
 * owr-s1-6 step 6.3 — a PERSON's profile (the panel's view `person`; prototype chat.js:174-181 `personProfile`; look rows r19 r20 r21):
 * head back "Back" · "Profile" · close; the face 88 · the name (+ "(you)") · role · company; "All messages of <first name>" (only
 * `mayFindMessages`: the list search with `from` = the face's key, owr-s1-7) · "{n} chats with this person" + the rows (a press opens
 * that chat) · "No group and no order together yet." A hidden face ("The factory", C1): no button, no chats, only the lock note "The
 * factory writes with one name. The people the owner gave to your brand show their own name." Opened from a bubble's face or name (the
 * panel place's `onPerson`, owr-s1-4) and from a people row.
 */

export interface PersonProfileModel {
  readonly door: ChatDoor
  readonly state: 'loading' | 'error' | 'ready'
  /** "Chat not found." for a 404, else "The profile could not be read." */
  readonly errorKey: string | null
  readonly answer: PersonAnswer | null
  /** A row's picture as the panel's list draws it (web A's ChatPicture at 40); absent: this part's own. */
  readonly rowPicture?: (row: ConversationRow) => ReactNode
  /** The search door is wired (owr-s1-7): "All messages of …" shows only then. */
  readonly canFind: boolean
}

export interface PersonProfileActions {
  readonly onBack?: () => void
  readonly onClose?: () => void
  readonly onReload?: () => void
  readonly onFindMessages?: (faceKey: string) => void
  readonly onOpenChat?: (row: ConversationRow) => void
}

export function PersonProfileView({ model, actions = {} }: { readonly model: PersonProfileModel; readonly actions?: PersonProfileActions }) {
  const t = useT(CHAT_PROFILE_NS)
  const panelT = useT(CHAT_PANEL_NS)
  const life = useT('order-life')
  const locale = useLocale()
  const { door, answer } = model
  const head = (
    <div className="fw-cpp-head">
      <button type="button" className="fw-cpp-ibtn" onClick={() => actions.onBack?.()} aria-label={t('person.back')} title={t('person.back')}>
        <ChevronLeft size={18} aria-hidden />
      </button>
      <h2 className="fw-cpp-head-title">{t('person.title')}</h2>
      {door === 'floor' ? null : (
        <button type="button" className="fw-cpp-ibtn" onClick={() => actions.onClose?.()} aria-label={t(doorKey(door, 'info', 'closeChat'))} title={t(doorKey(door, 'info', 'closeChat'))}>
          <X size={18} aria-hidden />
        </button>
      )}
    </div>
  )
  if (model.state !== 'ready' || !answer) {
    return (
      <div className={`fw-cpp${door === 'floor' ? ' is-floor' : ''}`}>
        {head}
        <div className="fw-cpp-body">
          {/* owr-s1-11 (look r16): the panel's own state lines (the chat list's `.fw-cp-state`): 16 × 14, grey; Try again a button. */}
          {model.state === 'loading' ? (
            <p className="fw-cpp-state" role="status">
              {t('person.reading')}
            </p>
          ) : (
            <div className="fw-cpp-state" role="alert">
              <span>{t(model.errorKey ?? 'person.failed')}</span>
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

  const { face } = answer
  const shows = personShows(answer)
  const name = faceName(face, t('faces.factory'))
  const lang = locale === 'it' ? 'it' : 'en'
  return (
    <div className={`fw-cpp${door === 'floor' ? ' is-floor' : ''}`}>
      {head}
      <div className="fw-cpp-body">
        <div className="fw-cpp-hero">
          <span className="fw-cpp-pic">
            <FaceTile face={face} px={88} />
          </span>
          <h3 className="fw-cpp-title">
            <span>
              {name}
              {face.you ? <span className="fw-cpp-you"> {t(doorKey(door, 'info', 'you'))}</span> : null}
            </span>
          </h3>
          <p className="fw-cpp-sub">{faceSub(face, door, lang, t('info.factoryOffice'))}</p>
          <div className="fw-cpp-acts">
            {shows.findMessages && model.canFind ? (
              <Button size="sm" onClick={() => actions.onFindMessages?.(face.key)}>
                <Search size={14} aria-hidden />
                <span>{t('person.all', { name: firstNameOf(name) })}</span>
              </Button>
            ) : null}
          </div>
        </div>
        {shows.lockNote ? (
          <section className="fw-cpp-sec">
            <p className="fw-cpp-note">
              <Lock size={13} aria-hidden />
              <span>{t('person.hidden')}</span>
            </p>
          </section>
        ) : (
          <section className="fw-cpp-sec" aria-labelledby="fw-cpp-chats-h">
            <div className="fw-cpp-sec-h">
              <span id="fw-cpp-chats-h">
                <MessageSquare size={15} aria-hidden />
                {t('person.chats', { count: answer.chats.length })}
              </span>
            </div>
            {answer.chats.length === 0 ? (
              <p className="fw-cpp-quiet">{t('person.none')}</p>
            ) : (
              <div>
                {answer.chats.map((row) => {
                  const words = rowWordsOf(row, door, { t: panelT, life })
                  return (
                    <button key={chatKeyText(row.key)} type="button" className="fw-cpp-hit" onClick={() => actions.onOpenChat?.(row)}>
                      <span className="fw-cpp-hit-pic is-chat">{model.rowPicture ? model.rowPicture(row) : <HeroPicture picture={row.picture} px={40} />}</span>
                      <span className="fw-cpp-hit-text">
                        <span className="fw-cpp-hit-r1">
                          <b>{words.title}</b>
                        </span>
                        <span className="fw-cpp-hit-r2">{words.sub}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
