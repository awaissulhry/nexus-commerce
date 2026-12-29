'use client'

/**
 * Under a message that did not go out, or that nobody is sure about: who refused it, the channel's own words, the one thing
 * to do, then the next step. "Not sure" asks a plain yes or no and never sends a second time by itself.
 */
import { CircleHelp, Copy, ExternalLink, Send, TriangleAlert } from 'lucide-react'
import { channelName, type ComposerState, type MessageView } from '@nexus/shared/messages'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { calledAs, calledFirst } from '../_lib/chatModel'
import { messagesHref } from '../_lib/messagesRoutes'
import s from './failedNote.module.css'

export interface FailedNoteProps {
  message: MessageView
  buyer: string
  channel: string
  /** "23 h left": the clock runs on. */
  clock: string | null
  composer: ComposerState
  /** Our address that the channel must know. */
  address: string | null
  busy: boolean
  canSend: boolean
  onAgain: () => void
  onOutside: () => void
  onEdit: () => void
  onCopyAddress: (address: string) => void
  onAnswer: (went: boolean) => void
}

/** Meta says no to this app until it has checked it: sending again ends the same way, so the other button is the main one. */
const UNTIL_CHECKED = ['HUMAN_AGENT', 'APP_REVIEW']
const REFUSED_SENDER = /permitted sender|approved sender|sender address/i

export function FailedNote({ message, buyer, channel, clock, composer, address, busy, canSend, onAgain, onOutside, onEdit, onCopyAddress, onAnswer }: FailedNoteProps) {
  const failed = message.failed
  if (!failed) return null
  const who = calledAs(buyer)
  const name = channelName(channel)
  const wait = busy ? 'One moment…' : canSend ? null : 'You can read. Ask an owner for the right to send.'
  if (failed.needsYesOrNo) {
    const copied = message.isDraft
    return (
      <section className={s.box} data-tone="warning" aria-label={copied ? 'Did you send it?' : 'Did it go out?'}>
        <div className={s.head}><h3 className={s.title}><CircleHelp size={16} aria-hidden />{copied ? `Did you send it to ${who} on ${name}?` : `Nexus is not sure that ${who} got this.`}</h3>{clock && <span className={s.left}>The clock goes on: <b>{clock}</b></span>}</div>
        <p className={s.words}>{copied ? 'The text is on your clipboard. Paste it there, send it, then say so here: the clock stops.' : `Look at the chat on ${name} first. Nexus never sends it a second time by itself.`}</p>
        <div className={s.acts}>
          <Button variant="primary" heldReason={wait} onClick={() => onAnswer(true)}>{copied ? 'Yes, I sent it' : 'Yes, it went out'}</Button>
          <Button heldReason={wait} onClick={() => onAnswer(false)}>{copied ? 'No, not yet' : 'No, it did not'}</Button>
          {composer.open && <Button variant="quiet" asChild><a href={composer.open.url} target="_blank" rel="noopener noreferrer">{composer.open.words}<ExternalLink size={14} aria-hidden /></a></Button>}
        </div>
      </section>
    )
  }
  const off = message.status === 'DRY_RUN'
  const sender = REFUSED_SENDER.test(failed.channelWords ?? '')
  const held = wait ?? composer.held
  const refused = failed.code === 'REFUSED' || failed.code === 'REFUSED_LATER'
  // Words of our own that carry the channel's words in quotation marks: no second pair round them, and not "Messenger's words".
  const ours = !!failed.channelWords?.includes('“')
  const outside = !!composer.held || UNTIL_CHECKED.includes(failed.code ?? '')
  return (
    <section className={s.box} data-tone={off ? 'warning' : 'danger'} aria-label="This answer was not sent">
      <div className={s.head}><h3 className={s.title}><TriangleAlert size={16} aria-hidden />{off ? `Sending is off. ${calledFirst(buyer)} did not get it.` : refused ? `${name} refused this answer. ${calledFirst(buyer)} did not get it.` : `This did not go out. ${calledFirst(buyer)} did not get it.`}</h3>{clock && <span className={s.left}>The clock goes on: <b>{clock}</b></span>}</div>
      {failed.channelWords && <p className={s.words}><span>{refused && !ours ? `${name}’s words:` : 'Why:'}</span> {ours ? failed.channelWords : <q lang="en">{failed.channelWords}</q>}</p>}
      {sender && address && (
        <div className={s.fix}>
          <span><b>One time:</b> add our address on {name}.</span>
          <Button size="xs" onClick={() => onCopyAddress(address)}><Copy size={12} aria-hidden />{address}</Button>
          <Button size="xs" asChild><Link href={messagesHref('settings')}>Show the steps</Link></Button>
        </div>
      )}
      {composer.held && !wait && <p className={s.held}>{composer.held}</p>}
      <div className={s.acts}>
        {failed.canSendAgain && <Button variant={outside ? 'secondary' : 'primary'} heldReason={held} onClick={onAgain}><Send size={14} aria-hidden />Send again</Button>}
        {composer.open && <Button variant={outside ? 'primary' : 'secondary'} heldReason={busy ? 'One moment…' : null} onClick={onOutside}>Copy and answer on {name}<ExternalLink size={14} aria-hidden /></Button>}
        <Button variant="quiet" onClick={onEdit}>Change the text</Button>
      </div>
    </section>
  )
}
