'use client'

import { useEffect, useRef, useState } from 'react'
import { Camera, Mic, Paperclip, Search, User, X, type LucideIcon } from 'lucide-react'
import { Button, Select } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import { CHAT_PANEL_NS, type ChatDoor } from '../../door'
import { subOf, titleOf, type ConversationRow } from '../../model'
import { ChatPicture } from '../../view/ChatPicture'
import { CHAT_SEARCH_NS, doorKey, hitsHeadKey, kindKey, kindsFor, peopleNamed, type FromPick, type SearchCriteria, type SearchHit, type SearchKind } from '../model'
import type { SearchRun } from '../use-chat-search'
import { HitRow, Marked } from './HitRow'
import '../search.css'

/**
 * owr-s1-7 step 7.1 — the SEARCH (prototype chat.js:92-103 `chatSearchBar` + `chatResults`; css v2.css:690-694, :976; walk 22): the field
 * (radius 18, height 36; "Search a chat, a word, a file, a person" in the list, "Search in this chat" in one chat; × "Clear the search" while
 * searching) and, once somebody looks (the field in use, a search on, one chat's search), "Stop" and the chips of what to find (28 high: All · Photos · Files · Voice · "@ You", never "@ You" on the floor) · the "From" select ("From
 * anybody", then the people who wrote in scope; aria "From which person"). The results: the list — "People · n" (a name typed: a press
 * shows what they wrote), "Chats · n" (rows that open the chat) then "Messages · n"; one chat — "Found · n"; a hit opens its chat at the message. "Nothing found. Try another word, person or kind.";
 * the cap line when the server searched only the 500 newest chats.
 */

export interface ChatSearchModel {
  readonly door: ChatDoor
  readonly inChat: boolean
  readonly criteria: SearchCriteria
  readonly fromOptions: readonly FromPick[]
  readonly run: SearchRun
  /** fileId → a photo's small preview (null: locked or none). */
  readonly thumbs: Readonly<Record<string, string | null>>
  readonly today: string
  /** One chat's search opens with the focus in its field. */
  readonly focus: boolean
}

export interface ChatSearchActions {
  readonly onWords?: (q: string) => void
  readonly onClear?: () => void
  readonly onKind?: (kind: SearchKind) => void
  readonly onFrom?: (key: string | null) => void
  /** A person found by name: everything they wrote. */
  readonly onPerson?: (key: string) => void
  readonly onOpenChat?: (row: ConversationRow) => void
  readonly onOpenHit?: (hit: SearchHit) => void
  readonly onMore?: () => void
  readonly onRetry?: () => void
}

/** chat.js:13 KIND_F's icons: search · camera · paperclip · mic · user — owr-s1-11 (look r3 r24 r25): "@ You" is the person icon, never a second @. */
const KIND_ICON: Readonly<Record<SearchKind, LucideIcon>> = { ALL: Search, PHOTO: Camera, FILE: Paperclip, VOICE: Mic, MENTIONS: User }

export function ChatSearchView({ model, actions = {} }: { readonly model: ChatSearchModel; readonly actions?: ChatSearchActions }) {
  const t = useT(CHAT_SEARCH_NS)
  const panelT = useT(CHAT_PANEL_NS)
  const life = useT('order-life')
  const field = useRef<HTMLInputElement | null>(null)
  const { door, inChat, criteria, run } = model
  const floor = door === 'floor'
  // The field is as narrow as a phone's panel: a short hint in it, the whole sentence for a screen reader and on hover.
  const label = t(doorKey(door, inChat ? 'chat' : 'list'))
  const hint = inChat ? label : t(doorKey(door, 'hint'))
  const searching = criteria.q.trim() !== '' || criteria.kind !== 'ALL' || criteria.from !== null
  // What to look for stands there once somebody looks: the field in use, or a search on.
  const [inUse, setInUse] = useState(false)
  const looking = searching || inUse || inChat || floor
  const stop = () => {
    setInUse(false)
    actions.onClear?.()
    field.current?.blur()
  }
  useEffect(() => {
    // Once, when the search opens (one chat's search: the field first).
    if (model.focus) field.current?.focus()
  }, [model.focus])

  // A name somebody types finds the person too: a press shows what they wrote.
  const people = inChat || floor || criteria.from ? [] : peopleNamed(model.fromOptions, criteria.q)

  const results = (() => {
    if (!searching) return null
    const shown = run.chats.length > 0 || run.hits.length > 0 || people.length > 0
    if (!shown && (run.state === 'loading' || run.state === 'idle')) {
      return (
        <p className="fw-cps-quiet" role="status">
          {run.state === 'loading' ? t('search.reading') : t(doorKey(door, 'short'))}
        </p>
      )
    }
    if (!shown && run.state === 'error') {
      return (
        <p className="fw-cps-quiet" role="alert">
          {t('search.failed')}{' '}
          <Button size="xs" variant="link" inline onClick={() => actions.onRetry?.()}>
            {t(doorKey(door, 'retry'))}
          </Button>
        </p>
      )
    }
    if (!shown) {
      return (
        <div className="fw-cps-empty">
          <Search size={22} aria-hidden />
          <div>{t(doorKey(door, 'none'))}</div>
          {run.capped ? <p className="fw-cps-quiet">{t(doorKey(door, 'capped'))}</p> : null}
        </div>
      )
    }
    return (
      <div className="fw-cps-list" aria-busy={run.state === 'loading' || undefined}>
        {people.length > 0 ? (
          <>
            <h3 className="fw-cps-sech">{t('search.people', { count: people.length })}</h3>
            {people.map((person) => (
              <button key={person.key} type="button" className="fw-cps-hit" onClick={() => actions.onPerson?.(person.key)}>
                <span className="fw-cps-thumb" aria-hidden>
                  <User size={18} />
                </span>
                <span className="fw-cps-text">
                  <span className="fw-cps-r1">
                    <b>
                      <Marked text={person.name} q={criteria.q} />
                    </b>
                  </span>
                  <span className="fw-cps-r2">
                    <span>{t('search.allOf')}</span>
                  </span>
                </span>
              </button>
            ))}
          </>
        ) : null}
        {!inChat && run.chats.length > 0 ? (
          <>
            <h3 className="fw-cps-sech">{t('search.chats', { count: run.chats.length })}</h3>
            {run.chats.map((row) => {
              const title = titleOf(row, door, panelT)
              return (
                <button key={`${row.key.recordType}:${row.key.recordId}`} type="button" className="fw-cps-hit" onClick={() => actions.onOpenChat?.(row)}>
                  <ChatPicture picture={row.picture} door={door} title={title} />
                  <span className="fw-cps-text">
                    <span className="fw-cps-r1">
                      <b>
                        <Marked text={title} q={criteria.q} />
                      </b>
                    </span>
                    <span className="fw-cps-r2">
                      <span>{subOf(row, door, { t: panelT, life })}</span>
                    </span>
                  </span>
                </button>
              )
            })}
          </>
        ) : null}
        {run.hits.length > 0 ? (
          <>
            <h3 className="fw-cps-sech">{t(hitsHeadKey(inChat), { count: run.hits.length })}</h3>
            {run.hits.map((hit) => (
              <HitRow
                key={`${hit.message.id}:${hit.message.file?.id ?? ''}`}
                model={{ door, inChat, hit, q: criteria.q, today: model.today, ...(hit.message.file ? { thumb: model.thumbs[hit.message.file.id] } : {}) }}
                {...(actions.onOpenHit ? { onOpen: actions.onOpenHit } : {})}
              />
            ))}
          </>
        ) : null}
        {run.cursor ? (
          <div className="fw-cps-more">
            <Button size="sm" heldReason={run.loadingMore ? t('search.reading') : null} onClick={() => actions.onMore?.()}>
              {t(doorKey(door, 'more'))}
            </Button>
          </div>
        ) : null}
        {run.capped ? <p className="fw-cps-quiet">{t(doorKey(door, 'capped'))}</p> : null}
      </div>
    )
  })()

  return (
    <div className={`fw-cps${floor ? ' is-floor' : ''}`} role="search">
      <div className="fw-cps-find">
        <div className="fw-cps-qrow">
        <label className="fw-cps-q">
          <Search size={15} aria-hidden />
          <input
            ref={field}
            type="text"
            enterKeyHint="search"
            value={criteria.q}
            placeholder={hint}
            aria-label={label}
            title={label}
            maxLength={100}
            onChange={(event) => actions.onWords?.(event.currentTarget.value)}
            onFocus={() => setInUse(true)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && (searching || (inUse && !inChat))) {
                event.preventDefault()
                event.stopPropagation()
                if (searching) actions.onClear?.()
                else stop()
              }
            }}
          />
          {searching ? (
            <button type="button" className="fw-cps-clear" onClick={() => actions.onClear?.()} aria-label={t(doorKey(door, 'clear'))} title={t(doorKey(door, 'clear'))}>
              <X size={13} aria-hidden />
            </button>
          ) : null}
        </label>
        {looking && !inChat && !floor ? (
          <Button size="sm" onClick={stop}>
            {t('search.stop')}
          </Button>
        ) : null}
        </div>
        {looking ? (
        <div className="fw-cps-fk" role="group" aria-label={t('search.findIn')}>
          {kindsFor(door).map((kind) => {
            const Icon = KIND_ICON[kind]
            return (
              <button key={kind} type="button" className="fw-cps-chip" aria-pressed={criteria.kind === kind} onClick={() => actions.onKind?.(kind)}>
                <Icon size={13} aria-hidden />
                <span>{t(kindKey(kind))}</span>
              </button>
            )
          })}
          <span className="fw-cps-from">
            <Select size="xs" aria-label={t('search.fromLabel')} value={criteria.from?.key ?? ''} onChange={(event) => actions.onFrom?.(event.currentTarget.value || null)}>
              <option value="">{t('search.from')}</option>
              {model.fromOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.name}
                </option>
              ))}
            </Select>
          </span>
        </div>
        ) : null}
      </div>
      {results}
    </div>
  )
}
