'use client'

import { createContext, forwardRef, useContext, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ForwardedRef, type KeyboardEvent, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, AtSign, EyeOff } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { Textarea } from '../../../i18n/ds-parts'
import { useT } from '../../../i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { completeMention, insertMention, MAX_MENTIONS, mentionAt, mentionCandidates, mentionsIn, mentionSuggestions, mentionWarnings, SUGGESTIONS_MAX, type MentionPerson } from '../model'
import { ComposerTopContext } from '../../composer/view/ComposerRow'
import '../helpers.css'

export const HELPERS_NS = 'record-thread-helpers'

export interface MentionInputProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'role'> {
  value: string
  onChange: (text: string) => void
  /** Who a note may mention (GET /threads/<type>/<id>/people, through `withMentionTags`). */
  people: readonly MentionPerson[]
  /**
   * Mentions belong to office notes: in a reply to the customer the box offers none. owr-s1-7b: `chat` — a message the customer reads,
   * written in the chat panel, names the people of THAT chat (`chat`, the host's ChatMentions; never anybody outside it).
   */
  mode: 'note' | 'reply' | 'chat'
  /** The box's name for screen readers ("Office note"). */
  label: string
  /** The DS counter's limit (factory-domain MAX_BODY_LENGTH). */
  limit?: number
  /** The DS Textarea sizes from `rows` (no 168 px floor): the composer at rest is two rows. */
  honourRows?: boolean
  /** owr-s1-7b: the chat's @ (mode `chat` only): its people and the panel's parts that draw them. */
  chat?: ChatMentions | null
  /** owr-s1-7b: the @ list opened or closed (the writing row's @ button is pressed while it is open). */
  onListOpen?: (open: boolean) => void
}

/** What the composer may ask of the box: the "@" button starts a mention at the caret. */
export interface MentionInputHandle {
  focus: () => void
  startMention: () => void
  /** owr-s1-7b: closes the @ list (the @ button pressed again); the text stays. */
  closeMention: () => void
}

/**
 * owr-s1-7b (S1-contract § 4 "Mentions"; prototype chat.js:132-138) — the @ of a SHARED message in the chat panel: the people of the chat a
 * message may name and the panel's parts that draw them (web B's MentionPicker, cp/search — rt/ never imports the panel). The host
 * provides it around the panel; a box uses it only inside the panel (`usePanelPlace`) and only for THIS chat (`chatMentionsFor`).
 */
export interface ChatMentions {
  /** The chat it is for: a box of another record never uses it. */
  readonly chat: { readonly recordType: string; readonly recordId: string }
  /** The people of the chat a message may name (`mentionable`: never the writer, never a hidden face); empty: nobody else yet. */
  readonly people: readonly MentionPerson[]
  /** The writing row's round @ button. */
  readonly button: (props: { readonly pressed: boolean; readonly onPress: () => void }) => ReactNode
  /** One person in the list: face, name, what they do. */
  readonly option: (person: MentionPerson) => ReactNode
  /** The list's name for a screen reader. */
  readonly listLabel: string
  /** The list when the chat has nobody else ("Nobody else is in this chat yet."). */
  readonly empty: ReactNode
  /** The list's end: the lock note ("Not in the list? Add the person first."). */
  readonly foot: ReactNode
  /** Under the box: "You mention:" and one chip per person named, each with its ×. */
  readonly chips: (props: { readonly people: readonly MentionPerson[]; readonly onDrop: (person: MentionPerson) => void }) => ReactNode
}

export const ChatMentionContext = createContext<ChatMentions | null>(null)

/** The chat's @ the host provides around this box (null: none). */
export function useChatMentions(): ChatMentions | null {
  return useContext(ChatMentionContext)
}

/** The chat's @ for one record's box: only when the host's chat IS that record (a record page's other pick keeps today's box). */
export function chatMentionsFor(chat: ChatMentions | null, record: { readonly type: string; readonly id: string | null | undefined }): ChatMentions | null {
  return chat && record.id && chat.chat.recordType === record.type && chat.chat.recordId === record.id ? chat : null
}

/** The people of the chat a text names, in the order written (`mentionsIn`: whole names, at most 20). */
export function chatMentionsIn(text: string, chat: ChatMentions): MentionPerson[] {
  return mentionsIn(text, chat.people).flatMap((id) => chat.people.filter((person) => person.id === id))
}

/**
 * MentionInput (B-TH-208, T8-F01; picture 6 drawn to the approved pictures' look): the composer's text box with @
 * suggestions as you type in an office note — ↑ / ↓ pick, Enter or Tab inserts, Esc closes — office people who may read
 * the record only, tagged people first with their tag beside the name; a person who cannot read the record is shown with
 * that warning and cannot be picked, and a typed @Name nobody of them carries is said under the box. Never a checkbox list,
 * never @everyone, at most 20 mentions. A DS Textarea (the counter's words in the page's language) as an ARIA combobox.
 * owr-s1-7b: a third mode, `chat` — a message the customer reads, written in the chat panel: the same keys over the chat's people (the
 * host's ChatMentions draw each row, the empty line and the lock note), no warnings (the people read is the server's own list).
 */
export const MentionInput = forwardRef<MentionInputHandle, MentionInputProps>(function MentionInput(props, ref) {
  return (
    <WithMessages namespaces={[HELPERS_NS]}>
      <Box {...props} handle={ref} />
    </WithMessages>
  )
})

function Box({ value, onChange, people, mode, label, limit, handle, onKeyDown, chat = null, onListOpen, ...rest }: MentionInputProps & { handle: ForwardedRef<MentionInputHandle> }) {
  const t = useT(HELPERS_NS)
  const listId = useId()
  const warnId = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState(value.length)
  const [active, setActive] = useState(0)
  const [dismissedAt, setDismissedAt] = useState<number | null>(null)
  // owr-s1-11 (look r27; prototype app.js:107 `chatAt`: the @ button opens the list and types nothing — the box keeps "Write a message"
  // and the mic): the caret where the @ button opened the chat's list; null: closed (typing closes it, "@" typed opens the list as before).
  const [opened, setOpened] = useState<number | null>(null)
  const pendingCaret = useRef<number | null>(null)
  // owr-s1-11 (look r27; prototype chat.js:133-139 `.cd-at` the first part of `.cd-comp`, css v2.css:795): the chat's list is drawn in
  // the composer's top place (ComposerRow's ComposerTopContext), a card the composer's whole width — never a popup as narrow as the box.
  // No place (the box alone: a design case, a unit render): the list stays over the box.
  const slot = useContext(ComposerTopContext)

  // owr-s1-7b: a shared message in the chat panel offers the chat's people (all of them, the list scrolls); its list opens on "@" even
  // when nobody matches (the lock note says how a person gets in); 20 named: nobody more is offered.
  const inChat = mode === 'chat' && chat ? chat : null
  const candidates = useMemo(() => (inChat ? inChat.people.filter((person) => person.name.trim() !== '') : mentionCandidates(people)), [inChat, people])
  const chosen = useMemo(() => mentionsIn(value, candidates), [value, candidates])
  const at = mode === 'note' || inChat ? mentionAt(value, caret) : null
  // owr-s1-13 (look r8, r9; prototype chat.js:141 `rbtn atb`): in a composer (its top place given) an Office note's @ button works as the
  // chat's — it opens today's office list in the composer's top place and types nothing. A box alone (a window's note) types "@" as before.
  const buttonOpens = inChat !== null || (mode === 'note' && slot !== null)
  const byButton = buttonOpens && opened !== null && chosen.length < MAX_MENTIONS
  const listed = byButton || (at !== null && dismissedAt !== at.start && (!inChat || chosen.length < MAX_MENTIONS))
  const suggestions = byButton ? (inChat ? mentionSuggestions('', candidates, chosen, Number.POSITIVE_INFINITY) : mentionSuggestions('', candidates, chosen, SUGGESTIONS_MAX)) : at && listed ? mentionSuggestions(at.query, candidates, chosen, inChat ? Number.POSITIVE_INFINITY : SUGGESTIONS_MAX) : []
  const open = inChat ? listed : suggestions.length > 0
  const current = open && suggestions.length > 0 ? Math.min(active, suggestions.length - 1) : -1
  const warnings = mode === 'note' ? mentionWarnings(value, candidates) : []

  // The list the @ button opened starts with no row picked (plain rows, as the design; ↓ picks the first); a typed "@" picks the first.
  useEffect(() => setActive(byButton ? -1 : 0), [at?.query, byButton])
  const toldOpen = useRef(onListOpen)
  toldOpen.current = onListOpen
  useEffect(() => toldOpen.current?.(open), [open])
  // owr-s1-11: the list the @ button opened closes when the text changes (typed, sent, a name picked); a typed "@" opens it again.
  useEffect(() => setOpened(null), [value])
  useEffect(() => {
    if (pendingCaret.current === null || !box.current) return
    box.current.setSelectionRange(pendingCaret.current, pendingCaret.current)
    setCaret(pendingCaret.current)
    pendingCaret.current = null
  }, [value])

  const insert = (person: MentionPerson) => {
    if (person.canRead === false) return
    const next = byButton && opened !== null ? insertMention(value, opened, person) : completeMention(value, caret, person)
    setOpened(null)
    pendingCaret.current = next.caret
    onChange(next.text)
    box.current?.focus()
  }

  useImperativeHandle(handle, () => ({
    focus: () => box.current?.focus(),
    startMention: () => {
      const element = box.current
      const at = element ? element.selectionStart ?? value.length : value.length
      if (inChat) {
        // owr-s1-11: the chat's @ button opens the list at the caret and types nothing.
        setOpened(at)
        setDismissedAt(null)
        element?.focus()
        return
      }
      if (buttonOpens) {
        // owr-s1-13: an Office note's @ button in a composer the same way — today's office list in the top place, nothing typed.
        setOpened(at)
        setDismissedAt(null)
        element?.focus()
        return
      }
      const before = value.slice(0, at)
      const glue = before === '' || /\s$/.test(before) ? '' : ' '
      pendingCaret.current = at + glue.length + 1
      setDismissedAt(null)
      onChange(`${before}${glue}@${value.slice(at)}`)
      element?.focus()
    },
    closeMention: () => {
      setOpened(null)
      const now = mentionAt(value, box.current?.selectionStart ?? caret)
      if (now) setDismissedAt(now.start)
      box.current?.focus()
    },
  }))

  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (suggestions.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        setActive((index) => (index < 0 && event.key === 'ArrowUp' ? suggestions.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length))
        return
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
        const person = suggestions[current]
        if (person && person.canRead !== false) {
          event.preventDefault()
          insert(person)
          return
        }
      }
      if (event.key === 'Escape' && (at || byButton)) {
        // Closes the suggestions only: the dock or window around stays open.
        event.preventDefault()
        event.stopPropagation()
        setOpened(null)
        if (at) setDismissedAt(at.start)
        return
      }
    }
    onKeyDown?.(event)
  }

  return (
    <div className="fw-rtm">
      <Textarea
        {...rest}
        ref={box}
        value={value}
        {...(limit ? { limit } : {})}
        aria-label={label}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && current >= 0 ? `${listId}-${current}` : undefined}
        aria-describedby={warnings.length > 0 ? warnId : undefined}
        onChange={(event) => {
          onChange(event.target.value)
          setCaret(event.target.selectionStart ?? event.target.value.length)
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? value.length)}
        onKeyDown={keys}
      />
      {open && inChat && (() => {
        // owr-s1-7b: the chat's list (prototype chat.js:132-138): its people (the panel draws each), "Nobody else is in this chat yet.",
        // then the lock note. A press inside keeps the caret in the box (the note's link still answers its click). owr-s1-11: drawn in
        // the composer's top place above its bar and row (ComposerTopContext) when the composer gives one, else over the box.
        const list = (
          <div className="fw-rtm-list is-chat" onMouseDown={(event) => event.preventDefault()}>
            <ul id={listId} className="fw-rtm-options" role="listbox" aria-label={inChat.listLabel}>
              {suggestions.map((person, index) => (
                <li key={person.id} id={`${listId}-${index}`} role="option" aria-selected={index === current} className={`fw-rtm-option is-chat${index === current ? ' is-active' : ''}`} onClick={() => insert(person)}>
                  {inChat.option(person)}
                </li>
              ))}
            </ul>
            {inChat.people.length === 0 ? inChat.empty : null}
            {inChat.foot}
          </div>
        )
        return slot ? createPortal(list, slot) : list
      })()}
      {open && !inChat && (() => {
        // owr-s1-13: today's office list, drawn in the composer's top place (web B's ComposerTopContext) like the chat's, else over the box.
        const list = (
        <ul id={listId} className="fw-rtm-list" role="listbox" aria-label={t('mention.list')}>
          {suggestions.map((person, index) => (
            <li
              key={person.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === current}
              aria-disabled={person.canRead === false || undefined}
              className={`fw-rtm-option${index === current ? ' is-active' : ''}${person.canRead === false ? ' is-held' : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(person)}
            >
              <span className="fw-rtm-avatar" aria-hidden>
                {initials(person.name)}
              </span>
              <span className="fw-rtm-name">{person.name}</span>
              {person.tag && <Tag tone="info">{person.tag}</Tag>}
              {person.canRead === false && (
                <span className="fw-rtm-warn">
                  <EyeOff size={12} aria-hidden /> {t('mention.cannotReadShort')}
                </span>
              )}
            </li>
          ))}
        </ul>
        )
        return slot ? createPortal(list, slot) : list
      })()}
      {warnings.length > 0 && (
        <ul id={warnId} className="fw-rtm-warnings" role="status">
          {warnings.map((warning) => (
            <li key={`${warning.key}:${String(warning.params.name ?? '')}`}>
              <AlertTriangle size={12} aria-hidden /> {t(warning.key, warning.params)}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The person's initials as the thread's avatar draws them (Avatar comes with TH-1b's parts/; drawn here meanwhile). */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')).toLocaleUpperCase()
}

/** The composer's "@" button: starts a mention at the caret (office notes only). */
export function MentionButton({ onClick, held = null }: { onClick: () => void; held?: string | null }) {
  return (
    <WithMessages namespaces={[HELPERS_NS]}>
      <MentionTrigger onClick={onClick} held={held} />
    </WithMessages>
  )
}

function MentionTrigger({ onClick, held }: { onClick: () => void; held: string | null }) {
  const t = useT(HELPERS_NS)
  return (
    <Button size="sm" className="icon" aria-label={t('mention.button')} heldReason={held} onClick={onClick}>
      <AtSign size={16} aria-hidden />
    </Button>
  )
}
