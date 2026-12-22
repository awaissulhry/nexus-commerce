'use client'

import type { ReactNode } from 'react'
import { ArrowLeftRight, CalendarDays, Check, CircleCheck, CircleHelp, ImageIcon, PencilLine, Tag, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../i18n/provider'
import { useThumbnail } from '../../card/use-thumbnails'
import { UndoFoot } from '../../card/view/WaitFoot'
import type { PartnerCard, PartnerCards as PartnerCardsModel, PartnerYes } from '../cards'
import '../cards.css'

/**
 * What waits for the customer's answer, at the end of its chat: one card per question with its buttons (a design, a change the factory answered, a new
 * price, a new day, anything else), and one small line for what it just said yes to, with Undo for ten seconds. A card with an amount says to a person who
 * sees no prices only that there is one and who of theirs answers it: no sum and no button.
 */
export interface PartnerCardsActions {
  readonly onYes?: ((cardId: string) => void) | undefined
  /** Its own window: a change to ask for, a no, or anything that needs more than one tap. */
  readonly onAnswer?: ((cardId: string) => void) | undefined
  readonly onUndo?: ((id: string) => void) | undefined
}

const ICON = { DESIGN: ImageIcon, CHANGE: ArrowLeftRight, PRICE: Tag, DATE: CalendarDays, OTHER: CircleHelp } as const

export function PartnerCards({ model, actions }: { model: PartnerCardsModel; actions?: PartnerCardsActions | undefined }): ReactNode {
  const t = useT('record-thread-partner')
  if (model.cards.length === 0 && model.said.length === 0) return null
  return (
    <div className="fw-rtp-cards" role="group" aria-label={t('card.label')}>
      {model.said.map((yes) => (
        <SaidLine key={yes.id} yes={yes} onUndo={() => actions?.onUndo?.(yes.id)} />
      ))}
      {model.cards.map((card) => (
        <Card key={card.id} card={card} busy={model.busy === card.id} problem={model.busy === null || model.busy === undefined ? (model.problem ?? null) : null} actions={actions} />
      ))}
    </div>
  )
}

function Card({ card, busy, problem, actions }: { card: PartnerCard; busy: boolean; problem: string | null; actions: PartnerCardsActions | undefined }): ReactNode {
  const t = useT('record-thread-partner')
  const locale = useLocale()
  const Icon = ICON[card.kind]
  const title = card.hidden ? t('card.priceHidden') : card.kind === 'DESIGN' ? t('card.design', { count: card.count }) : t(`card.${card.kind.toLowerCase()}`)
  const names = new Intl.ListFormat(locale === 'it' ? 'it' : 'en', { type: 'disjunction' }).format([...card.who])
  const waits = busy ? t('sending') : null
  return (
    <section className={`fw-rtp-card is-${card.kind.toLowerCase()}`} aria-label={title}>
      <p className="fw-rtp-card-h">
        <Icon size={16} aria-hidden />
        <b>{title}</b>
      </p>
      {card.pictures.length > 0 ? (
        <ul className="fw-rtp-card-pics">
          {card.pictures.map((picture, index) => (
            <Picture key={picture.id} id={picture.id} name={picture.name} more={index === card.pictures.length - 1 ? card.more : 0} />
          ))}
        </ul>
      ) : null}
      {card.sum ? (
        <p className="fw-rtp-card-sum">
          <b>{card.sum.extra ? t('card.extra', { sum: card.sum.now }) : card.sum.now}</b>
          {card.sum.before ? <span>{t('card.before', { sum: card.sum.before })}</span> : null}
        </p>
      ) : null}
      {card.kind === 'DESIGN' ? <p className="fw-rtp-card-note">{t('card.designNote')}</p> : null}
      {card.question && card.kind !== 'DESIGN' ? <p className="fw-rtp-card-q">{card.question}</p> : null}
      {card.kind === 'CHANGE' && card.facts.length > 0 ? (
        <dl className="fw-rtp-card-facts">
          {card.facts.map((fact) => (
            <div key={`${fact.label}:${fact.value}`}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {!card.mine ? (
        <p className="fw-rtp-card-who">{card.who.length === 0 ? t(card.hidden ? 'card.nobody' : 'card.nobodyPlain') : t('card.answers', { names })}</p>
      ) : (
        <div className="fw-rtp-card-acts">
          {card.oneTap ? (
            <>
              <Button variant="primary" heldReason={waits} onClick={() => actions?.onYes?.(card.id)}>
                <Check size={16} aria-hidden /> {t(card.kind === 'DESIGN' ? 'card.yesDesign' : 'card.yes')}
              </Button>
              <Button heldReason={waits} onClick={() => actions?.onAnswer?.(card.id)}>
                {card.kind === 'DESIGN' ? <PencilLine size={16} aria-hidden /> : <X size={16} aria-hidden />} {t(card.kind === 'DESIGN' ? 'card.askChange' : 'card.no')}
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={() => actions?.onAnswer?.(card.id)}>
              {t('card.look')}
            </Button>
          )}
        </div>
      )}
      {problem && card.mine ? (
        <p className="fw-rtp-card-bad" role="alert">
          {problem}
        </p>
      ) : null}
    </section>
  )
}

function Picture({ id, name, more }: { id: string; name: string; more: number }): ReactNode {
  const t = useT('record-thread-partner')
  const src = useThumbnail(id)
  return (
    <li>
      {src ? <img src={src} alt={t('card.picture', { name })} /> : <span className="fw-rtp-card-nopic" role="img" aria-label={t('card.picture', { name })}><ImageIcon size={20} aria-hidden /></span>}
      {more > 0 ? <span className="fw-rtp-card-more">{t('card.morePictures', { count: more })}</span> : null}
    </li>
  )
}

/** "You said yes to 3 designs · Goes in 7 s · Undo". */
function SaidLine({ yes, onUndo }: { yes: PartnerYes; onUndo: () => void }): ReactNode {
  const t = useT('record-thread-partner')
  const card = useT('record-thread-card')
  return (
    <p className="fw-rtp-said" role="status">
      <CircleCheck size={14} aria-hidden />
      <span>{t('card.said', { count: yes.count })}</span>
      {yes.unsent.state === 'waiting' ? (
        <UndoFoot until={yes.unsent.until} onUndo={onUndo} done={<span>{card('outbox.sending')}</span>} />
      ) : yes.unsent.state === 'sending' ? (
        <span>{card('outbox.sending')}</span>
      ) : (
        <>
          <span className="is-bad">{card('outbox.failed', { reason: card(yes.unsent.reason) })}</span>
          <Button size="sm" onClick={onUndo}>
            {t('card.saidDismiss')}
          </Button>
        </>
      )}
    </p>
  )
}
