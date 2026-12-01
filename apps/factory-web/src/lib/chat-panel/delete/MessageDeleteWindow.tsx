'use client'

import type { ReactElement } from 'react'
import { Eye, Trash2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../i18n/ds-parts'
import { useT } from '../../i18n/provider'
import { Avatar, type AvatarProps } from '../../record-thread/parts/Avatar'
import { WithMessages } from '../../../record-panels/i18n'
import { CHAT_PANEL_NS, formOf, type ChatDoor } from '../door'
import { lineKeyOf, type DeleteFor, type DeleteScope } from './model'
import './delete.css'

/** The message as the window's card shows it: its writer ("You" for the reader), the time, its words or a word for its files. */
export interface DeleteCard {
  readonly who: string | null
  readonly you: boolean
  readonly time: string
  readonly words: { readonly text: string } | { readonly key: string }
  readonly tone?: AvatarProps['tone']
}

/**
 * owr-s1-5 step 5.4 (prototype chat.js `chatModal` delmsg; look rows r28 – r30) — "Delete this message?": a centred DS window (Trash2
 * tile) — the message card (avatar 36 · "You · 10:41" / "<name> · 10:41" · the words, "Voice message", "Photo") · the muted line ("For
 * everyone" leaves "This message was deleted" in the chat… / You can take it out of your own view…) · Cancel · Delete for me (Eye) ·
 * Delete for everyone (Trash2, danger). The buttons the reader may use only (the server refuses anyway). Focus is trapped and given back.
 * owr-s1-10 (look r28): the design's window width (`modalShell`, base.css:219 `--mw` 560 = the DS `md`), so the three buttons stand in
 * ONE row on a PC (at 440 "Delete for everyone" wrapped); the card is the design's `.bcard` (white, the grey start bar) with the writer's
 * face in the writer's colour (`tone`, the bubble's).
 */
export function MessageDeleteWindow(props: { open: boolean; door: ChatDoor; card: DeleteCard | null; scope: DeleteScope; busy?: boolean; problem?: string | null; onCancel: () => void; onDelete: (forWhom: DeleteFor) => void }): ReactElement | null {
  if (!props.open || !props.card) return null
  return (
    <WithMessages namespaces={[CHAT_PANEL_NS]}>
      <Window {...props} card={props.card} />
    </WithMessages>
  )
}

function Window({ door, card, scope, busy = false, problem = null, onCancel, onDelete }: { door: ChatDoor; card: DeleteCard; scope: DeleteScope; busy?: boolean; problem?: string | null; onCancel: () => void; onDelete: (forWhom: DeleteFor) => void }) {
  const t = useT(CHAT_PANEL_NS)
  const form = formOf(door)
  return (
    <Modal
      open
      size="md"
      icon={Trash2}
      tone="red"
      title={t('del.title')}
      onClose={onCancel}
      busy={busy}
      footer={
        <>
          <Button onClick={onCancel}>{t(`${form}.cancel`)}</Button>
          {scope.forMe ? (
            <Button onClick={() => onDelete('ME')} disabled={busy}>
              <Eye size={14} aria-hidden /> {t(`${form}.forMe`)}
            </Button>
          ) : null}
          {scope.forAll ? (
            <Button variant="danger" onClick={() => onDelete('EVERYONE')} disabled={busy}>
              <Trash2 size={14} aria-hidden /> {t(`${form}.forAll`)}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="fw-cp-delcard">
        {/* owr-s1-17 (look r28, F1): the reader's own message shows the reader's own face in the shell's person tone (the top bar's). */}
        <Avatar name={card.who} px={36} {...(card.you ? { tone: 'own' as const } : card.tone ? { tone: card.tone } : {})} />
        <div className="fw-cp-delcard-text">
          <span className="fw-cp-delcard-who">{`${card.you ? t('row.you') : (card.who ?? t('row.factory'))} · ${card.time}`}</span>
          <span className="fw-cp-delcard-words">{'text' in card.words ? card.words.text : t(card.words.key)}</span>
        </div>
      </div>
      <p className="fw-cp-delline">{t(lineKeyOf(scope))}</p>
      {problem ? (
        <p className="fw-cp-delproblem" role="alert">
          {problem}
        </p>
      ) : null}
    </Modal>
  )
}
