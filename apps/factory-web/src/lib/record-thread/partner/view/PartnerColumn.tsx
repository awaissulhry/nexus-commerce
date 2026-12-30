'use client'

import type { NowOrder, TalkBefore, TalkTarget } from '../../talk/model'
import { NowOrderLine, TalkBeforeLine } from '../../talk/view/Talk'
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Clock, Mail } from 'lucide-react'
import { isFloorFaceKey, PAPER_WAITS_WORDS } from '@nexus/factory-domain/threads/chat/floor-bridge' // session 5 N23
import { FLOOR_KIND_WORDS } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import { Banner } from '@nexus/ui/components'
import { useLocale, useT } from '../../../i18n/provider'
import { excerptOf } from '../../card/model'
import { FootIcon, MessageRow } from '../../card/view/MessageRow'
import { NotSentLine, UndoFoot } from '../../card/view/WaitFoot'
import { offersOk } from '../../oks'
import { feedRows } from '../../feed/model'
import { useFeedShell } from '../../feed/use-feed-shell'
import { dayText, DayRow, FeedEmpty, FeedFailed, FeedLoading, FeedShell, UnreadRow } from '../../feed/view/FeedShell'
import { PinnedBar } from '../../head/view/PinnedBar'
import { THREAD_NAMESPACES, ThreadMessages } from '../../parts/ThreadMessages'
import { dayOf, timeOf } from '../../parts/time'
import { tonesFor } from '../../parts/tones'
import { faceTonesOf, ListTonesSinkContext } from '../../parts/list-tones' // owr-s1-21 (L5)
import { quietLineOf } from '../quiet' // owb-po6.4
import { partnerFeedOf, partnerMenuOf, partnerPinsOf, partnerRowOf, partnerUnreadOf, partnerWho, type PartnerFeedMessage, type PartnerKind, type PartnerNames, type PortalPin, type PortalThreadMessage } from '../model'
import type { PartnerCards as PartnerCardsModel } from '../cards'
import { PartnerCards, type PartnerCardsActions } from './PartnerCards'
import { PartnerComposer, type PartnerComposerActions, type PartnerComposerModel } from './PartnerComposer'
import { PartnerHead, type PartnerWidth } from './PartnerHead'
import { KindTag } from '../../parts/FloorMarks' // session 5 N24
import { usePanelPlace } from '../../head/panel-place' // owr-s1-5: the profile door in the chat panel
import '../../record-thread.css'
import '../partner.css'

/** The face's catalogues: the thread's own, the head's, the partner's. */
const PARTNER_NS = [...THREAD_NAMESPACES, 'record-thread-head', 'record-thread-partner']

export interface PartnerColumnModel {
  /** record: a record's messages; account: the account's; link: a link's guest (no Reply, no quote, the "+" of shared files). */
  readonly kind: PartnerKind
  readonly state: 'loading' | 'error' | 'ready'
  /** The head's title, the host's ("Messages", "Ask us a question"). */
  readonly title: string
  /** What the column is named by ("Your order 142", the account's name). */
  readonly recordName: string
  /** Our company: its name on our unnamed messages and beside our people's. */
  readonly companyName: string
  /** Oldest first. */
  readonly messages: readonly PortalThreadMessage[]
  /** Older messages exist (the top of the list reads the next page as the person scrolls up), and how that read goes. */
  readonly more?: boolean | undefined
  readonly older?: 'idle' | 'loading' | 'failed' | undefined
  /** The reader's own reading on arrival: the band above the first new message, the list opening there. */
  readonly reading?: { readonly firstNewId: string | null; readonly newCount: number } | null | undefined
  /** The row a jump lights up (the host's: `seq` restarts it). */
  readonly flash?: { readonly id: string; readonly seq: number } | null | undefined
  readonly pins?: readonly PortalPin[] | undefined
  /** What waits for the reader's answer in this chat, and what they just said yes to: at the end of the list. */
  readonly cards?: PartnerCardsModel | undefined
  /** The box; null: a page that only reads. */
  readonly composer: Omit<PartnerComposerModel, 'reply'> | null
  /** The talk before this order; and, on a sent order that is an order now, that order (then nothing new is written here). */
  readonly before?: TalkBefore | undefined
  readonly nowOrder?: NowOrder | undefined
  /** The message the box answers (its bar), or null. */
  readonly replyTo?: string | null | undefined
  /** The host's long sentences for the ⓘ ("You can also answer our emails…", the designer's rule, price talk). */
  readonly help?: readonly string[] | undefined
  /** The last act failed, in the host's words (the box keeps its text). */
  readonly notice?: string | null | undefined
  /** The frame's width chooser; absent: the ⋮ is not drawn (A11). */
  readonly width?: PartnerWidth | null | undefined
  /** "Now" for the day pills (ISO); absent: the clock. */
  readonly now?: string | undefined
}

export interface PartnerColumnActions extends PartnerComposerActions, PartnerCardsActions {
  /** Reply on a message (its menu, or R on it): the box answers it. */
  readonly onReply?: ((messageId: string) => void) | undefined
  /** A quote or a pin: to the message (the host reads older pages if it must, then lights the row). */
  readonly onJump?: ((messageId: string) => void) | undefined
  /** The next older page (the top of the list as the person scrolls up), and its Retry. */
  readonly onOlder?: (() => void) | undefined
  /** The read failed: Try again. */
  readonly onRetry?: (() => void) | undefined
  readonly onDismissNotice?: (() => void) | undefined
  /** A file of a message: the host opens it its own way (the link page's); absent: its download address in a new tab. */
  readonly onOpenFile?: ((fileId: string) => void) | undefined
  /** owr-s1-5 (5.4): the bin on a message — the host opens "Delete this message?"; `mayDelete` says on which (own for everyone, any for me). */
  readonly onDelete?: ((messageId: string) => void) | undefined
  /** One tap under a message: "OK", "Later", or taken back (null). */
  readonly onOk?: ((messageId: string, word: 'OK' | 'LATER' | null) => void) | undefined
  /** "Undo" in a message's ten seconds, or "Back to the box" on one that could not go. */
  readonly onUndo?: ((messageId: string) => void) | undefined
  readonly mayDelete?: ((message: PortalThreadMessage) => boolean) | undefined
  /** Opens the talk before this order, or the order's chat from it. */
  readonly onTalk?: ((talk: TalkTarget) => void) | undefined
}

/**
 * pt-w2 W2.2 (lane pt-, S1, S6–S8; 10-design §1 – §8): THE partner face — the office's thread with fewer things, drawn from the SAME
 * parts: ONE card (`section.fw-rt-column`) with ONE head row (title · ⓘ · ⋮ only with a width chooser), the pinned bar (shared pins,
 * never who pinned), the list (the shared list shell: day pills, the ONE unread band, open at it or at the newest, older pages on
 * scroll, the round down button with its count, J / K, R, the jump's flash) of shared rows (MessageRow: tile, bubble, name, the quote
 * from the message's own link, files, words, the foot with the time and a mail icon on emails), the one-row composer (ComposerRow).
 * No office note, no audience chip, no "read by", no who pinned: the model has none of them. owr-s1-5 (C3): the reader's own messages carry the
 * grey ticks (they only say "sent": never blue, no read state); in the chat panel a face and a coloured name open the writer's profile. Every customer, supplier,
 * workshop, accountant and link guest reads this one card; a `kind` picks its word set (and Reply, quotes, the "+").
 */
export function PartnerColumn({ model, actions }: { model: PartnerColumnModel; actions?: PartnerColumnActions | undefined }): ReactNode {
  return (
    <PartnerMessages>
      <Column model={model} actions={actions} />
    </PartnerMessages>
  )
}

/** The face's catalogues added to the page's, in its language (as ThreadMessages does for the office's parts). */
function PartnerMessages({ children }: { children?: ReactNode }): ReactNode {
  return <ThreadMessages namespaces={PARTNER_NS}>{children}</ThreadMessages>
}

function Column({ model, actions }: { model: PartnerColumnModel; actions?: PartnerColumnActions | undefined }): ReactNode {
  const words = useT('record-thread-partner')
  const card = useT('record-thread-card')
  const feedWords = useT('record-thread-feed')
  const locale = useLocale()
  const column = useRef<HTMLElement>(null)
  const [copied, setCopied] = useState('')
  // owr-s1-5 (r19, r20; prototype chat.js chatWho): in the chat panel the writer's face and coloured name open its profile (the server's
  // `authorFaceKey`; none: no button); the floor door draws no buttons.
  const panelPlace = usePanelPlace()
  const onPerson = panelPlace && panelPlace.door !== 'floor' ? panelPlace.onPerson : null
  // owr-s1-14 (look cv-C1): + "The factory" for our writer the reader may not name (the server's hidden author).
  const names: PartnerNames = useMemo(() => ({ you: words('you'), yourTeam: words('yourTeam'), company: model.companyName, factory: words('factory') }), [words, model.companyName])
  const quotes = model.kind !== 'link'
  const canReply = quotes && model.composer !== null && model.composer.held === null
  const feed = useMemo(() => partnerFeedOf(model.messages, names, { quotes }), [model.messages, names, quotes])
  // tw- fx2 (G-7): one colour per person inside this list (side + name: the read has no person id).
  const tones = useMemo(() => tonesFor(feed.map((message) => message.senderKey)), [feed])
  // owr-s1-21 (L5): in the chat panel the list tells the colours it drew, by face key (the server's `authorFaceKey`) — that chat's
  // info and profiles take them (the portal's sender keys are side + name: the face key is the only bridge).
  const sinkTones = useContext(ListTonesSinkContext)
  useEffect(() => {
    if (sinkTones) sinkTones(faceTonesOf(feed.map((message) => ({ senderKey: message.senderKey, authorFaceKey: message.source.authorFaceKey })), tones))
  }, [sinkTones, feed, tones])
  // pt-fx1 F-2: the reader's own messages are never unread — the band above the first new one that is not theirs, counted without them.
  // owb-po6.4: a quiet line is never unread (the server's rule too): the count reads the messages only.
  const unread = useMemo(() => partnerUnreadOf(model.messages.filter((message) => !message.event), model.reading), [model.messages, model.reading])
  const firstNewId = unread.firstNewId
  const newSince = unread.newCount
  // …and one of their own that arrives always shows (the list follows it; it never adds to the down button's count).
  const shellMessages = useMemo(() => feed.map((message) => (message.mine ? { ...message, outbox: true } : message)), [feed])
  const offered = useMemo(() => (canReply && actions?.onOk ? offersOk(feed.map((message) => ({ id: message.id, mine: message.mine, quiet: Boolean(message.source.event || message.source.deleted || message.source.erased), oks: message.source.oks }))) : null), [canReply, actions?.onOk, feed])
  const rows = useMemo(() => (model.state === 'ready' ? feedRows({ messages: feed, events: [], firstNewId, newCount: newSince }) : []), [model.state, feed, firstNewId, newSince])
  const today = dayOf(model.now ?? new Date().toISOString())
  const shell = useFeedShell(
    { state: model.state, messages: shellMessages, context: {}, more: model.more === true, older: model.older ?? 'idle', newSince, flash: model.flash ?? null },
    rows,
    { onOlder: actions?.onOlder, onReply: actions?.onReply ? (id) => reply(id) : undefined },
    () => canReply,
  )
  const focusBox = () => requestAnimationFrame(() => column.current?.querySelector<HTMLTextAreaElement>('textarea.fw-rt-cx-text')?.focus())
  const reply = (messageId: string) => {
    actions?.onReply?.(messageId)
    focusBox()
  }
  const open = (fileId: string) => {
    if (actions?.onOpenFile) return actions.onOpenFile(fileId)
    const href = model.messages.flatMap((message) => message.attachments ?? []).find((file) => file.id === fileId)?.href
    if (href) window.open(href, '_blank', 'noopener,noreferrer')
  }
  const copy = (message: PartnerFeedMessage) => {
    void navigator.clipboard
      ?.writeText(message.source.body)
      .then(() => setCopied(words('copied')))
      .catch(() => undefined)
  }

  const pins = useMemo(() => partnerPinsOf(model.pins ?? [], names, new Set(model.messages.filter((message) => message.author.mine).map((message) => message.id))), [model.pins, names, model.messages])
  const pinned = useMemo(() => new Set(pins.filter((pin) => !pin.removed).map((pin) => pin.messageId)), [pins])
  // The reply bar: the message the box answers, said as its quote would say it (the author rule, one line, the person's colour).
  const target = model.replyTo ? feed.find((message) => message.id === model.replyTo) : undefined
  const replyBar = target ? { who: partnerWho(target.source, names), line: target.source.erased ? card('quote.removed') : excerptOf(target.source.body), tone: tones.get(target.senderKey) ?? 'slate', at: target.at } : null

  const cards = model.cards && (model.cards.cards.length > 0 || model.cards.said) ? model.cards : null
  const label = words(`kind.${model.kind}`, { record: model.recordName })
  const body =
    model.state === 'loading' ? (
      <FeedLoading />
    ) : model.state === 'error' ? (
      <FeedFailed onRetry={actions?.onRetry} />
    ) : (
      <FeedShell
        shell={shell}
        model={{ more: model.more === true, older: model.older ?? 'idle' }}
        empty={model.messages.length === 0 && !cards ? <FeedEmpty /> : null}
        end={cards ? <PartnerCards model={cards} actions={actions} /> : null}
        rows={rows.map((row) => {
          if (row.kind === 'day') return <DayRow key={row.key} words={dayText(row.day, today, locale, feedWords)} />
          if (row.kind === 'new') return <UnreadRow key={row.key} count={row.count} t={feedWords} />
          if (row.kind !== 'message') return null
          const message = row.message
          const time = timeOf(message.at, locale)
          // owb-po6.4: a quiet line — a small line in the middle with its time: no bubble, no face, no menu; an unknown key draws nothing.
          if (message.source.event) {
            const said = quietLineOf(message.source.event, words, locale) // owr-s1-c6: a line's days in the reader's language
            return said ? (
              <div key={row.key} className="fw-rt-feed-item fw-rtp-quiet" role="note" data-day={dayText(dayOf(message.at), today, locale, feedWords)}>
                <span className="fw-rtp-quiet-words">{said}</span>
                <time className="fw-rtp-quiet-time" dateTime={message.at}>
                  {time}
                </time>
              </div>
            ) : null
          }
          const who = partnerWho(message.source, names)
          const email = message.source.channel === 'email'
          const unsent = message.source.unsent
          return (
            <div key={row.key} className="fw-rt-feed-item" data-day={dayText(dayOf(message.at), today, locale, feedWords)}>
              <MessageRow
                message={partnerRowOf(message, { names, tones, label: words(email ? 'row.labelEmail' : 'row.label', { who, time }), pinned: pinned.has(message.id), locale /* owr-s1-c2 */, seenWord: card('foot.seen', { party: names.company }), offerOk: offered === message.id })}
                context={{ tones }}
                actions={{ onJump: quotes ? actions?.onJump : undefined, onOpenFile: open, ...(actions?.onOk && canReply ? { onOk: actions.onOk } : {}), ...(onPerson && message.source.authorFaceKey && !isFloorFaceKey(message.source.authorFaceKey) /* session 5 N23: no profile */ ? { onFace: () => onPerson(message.source.authorFaceKey as string) } : {}) }}
                run={row.run}
                flash={shell.flashOf(message.id)}
                // Session 5 (N23 N24; picture portal-bridge): what a floor post is, and a paper of theirs that waits for the office.
                top={message.source.floorKind ? <KindTag kind={message.source.floorKind} label={FLOOR_KIND_WORDS[message.source.floorKind][locale === 'it' ? 'it' : 'en']} /> : null}
                {...(message.source.fileWaits
                  ? {
                      lines: {
                        words: [],
                        end: [
                          {
                            key: 'waits',
                            draw: (foot: ReactNode) => (
                              <p className="fw-rt-bline is-quiet is-waits" role="note">
                                <Clock size={13} aria-hidden />
                                <span>{PAPER_WAITS_WORDS.portal[locale === 'it' ? 'it' : 'en']}</span>
                                {foot}
                              </p>
                            ),
                          },
                        ],
                      },
                    }
                  : unsent?.state === 'failed'
                    ? { lines: { words: [], end: [{ key: 'failed', draw: (foot: ReactNode) => <NotSentLine reason={unsent.reason} onBack={() => actions?.onUndo?.(message.id)} foot={foot} /> }] } }
                    : message.source.byHand && !message.source.deleted
                      ? {
                          // Their own mail, that the factory put into the chat: said, without a name.
                          lines: {
                            words: [],
                            end: [
                              {
                                key: 'byHand',
                                draw: (foot: ReactNode) => (
                                  <p className="fw-rt-bline is-quiet" role="note">
                                    <Mail size={13} aria-hidden />
                                    <span>{words('byHand')}</span>
                                    {foot}
                                  </p>
                                ),
                              },
                            ],
                          },
                        }
                      : {})}
                menu={{ rows: unsent ? [] : partnerMenuOf(message.source, { reply: canReply && Boolean(actions?.onReply), delete: Boolean(actions?.onDelete) && (actions?.mayDelete?.(message.source) ?? false) }), onPick: (action) => (action === 'reply' ? reply(message.id) : action === 'copyText' ? copy(message) : action === 'delete' ? actions?.onDelete?.(message.id) : undefined) }}
                // The portal's foot: a mail on an email only — never a lock, a globe or a tick (everything here is in the portal).
                foot={{ marks: email ? <FootIcon word={card('foot.email')} icon={<Mail size={13} aria-hidden />} /> : null, ...(unsent?.state === 'waiting' ? { time: <UndoFoot until={unsent.until} onUndo={actions?.onUndo ? () => actions.onUndo?.(message.id) : undefined} done={<span>{card('outbox.sending')}</span>} /> } : unsent?.state === 'sending' ? { time: <span>{card('outbox.sending')}</span> } : {}) }}
              />
            </div>
          )
        })}
      />
    )

  return (
    <section ref={column} className="fw-rt-column is-docked fw-rtp" data-kind={model.kind} aria-label={label}>
      <PartnerHead title={model.title} label={label} help={model.help ?? []} quotes={quotes} width={model.width} />
      {model.state === 'ready' && pins.length > 0 ? <PinnedBar pins={pins} onJump={quotes ? actions?.onJump : undefined} /> : null}
      {model.notice ? (
        <div className="fw-rt-notice" role="alert">
          <Banner tone="danger" onDismiss={actions?.onDismissNotice}>
            {model.notice}
          </Banner>
        </div>
      ) : null}
      {model.state === 'ready' ? <TalkBeforeLine before={model.before} onOpen={actions?.onTalk ?? null} /> : null}
      {body}
      {model.nowOrder ? <NowOrderLine now={model.nowOrder} unsent={model.composer?.value ?? ''} files={(model.composer?.files ?? []).length} onOpen={actions?.onTalk ?? null} /> : model.composer ? (
        <PartnerComposer
          model={{ ...model.composer, reply: replyBar, ...(model.now ? { now: model.now } : {}) }}
          actions={{
            ...actions,
            onEscape: () => {
              actions?.onEscape?.()
              column.current?.querySelector<HTMLElement>('.fw-rt-feed')?.focus()
            },
          }}
        />
      ) : null}
      <p className="fw-rt-sr" aria-live="polite">
        {copied}
      </p>
    </section>
  )
}
