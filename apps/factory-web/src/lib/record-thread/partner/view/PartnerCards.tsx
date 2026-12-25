'use client'

import { useState, type ReactNode } from 'react'
import { ArrowLeftRight, CalendarDays, Check, CircleCheck, CircleHelp, ImageIcon, ImageOff, PencilLine, Tag, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../i18n/provider'
import { UndoFoot } from '../../card/view/WaitFoot'
import { answerWayOf, type PartnerCard, type PartnerCardPicture, type PartnerCards as PartnerCardsModel, type PartnerSaid } from '../cards'
import '../cards.css'

/**
 * What waits for the customer's answer, at the end of its chat: one card per question with its buttons (a design, a change the factory answered, a new
 * price, a new day, anything else), and one small line for what it just answered, with Undo for ten seconds. A card with an amount says to a person who
 * sees no prices only that there is one and who of theirs answers it: no sum and no button.
 */
export interface PartnerCardsActions {
  readonly onYes?: ((cardId: string) => void) | undefined
  /** Its own window: a change to ask for, a no, or anything that needs more than one tap. */
  readonly onAnswer?: ((cardId: string) => void) | undefined
  /** One of its pictures, large, in the same window. */
  readonly onLook?: ((cardId: string, pictureId: string) => void) | undefined
  readonly onUndoAnswer?: (() => void) | undefined
}

const ICON = { DESIGN: ImageIcon, CHANGE: ArrowLeftRight, PRICE: Tag, DATE: CalendarDays, OTHER: CircleHelp } as const

export function PartnerCards({ model, actions }: { model: PartnerCardsModel; actions?: PartnerCardsActions | undefined }): ReactNode {
  const t = useT('record-thread-partner')
  if (model.cards.length === 0 && !model.said) return null
  return (
    <div className="fw-rtpcard-cards" role="group" aria-label={t('card.label')}>
      {model.said ? <SaidLine said={model.said} onUndo={() => actions?.onUndoAnswer?.()} /> : null}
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
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set())
  const way = answerWayOf(card, broken)
  const waits = busy ? t('sending') : null
  return (
    <section className={`fw-rtpcard-card is-${card.kind.toLowerCase()}`} aria-label={title}>
      <p className="fw-rtpcard-card-h">
        <Icon size={16} aria-hidden />
        <b>{title}</b>
      </p>
      {card.pictures.length > 0 ? (
        <ul className="fw-rtpcard-card-pics">
          {card.pictures.map((picture, index) => (
            <Picture
              key={picture.id}
              picture={broken.has(picture.id) ? { ...picture, src: null, failed: true } : picture}
              more={index === card.pictures.length - 1 ? card.more : 0}
              onLook={card.mine && actions?.onLook ? () => actions.onLook!(card.id, picture.id) : null}
              onBroken={() => setBroken((now) => new Set([...now, picture.id]))}
            />
          ))}
        </ul>
      ) : null}
      {card.sum ? (
        <p className="fw-rtpcard-card-sum">
          <b>{card.sum.extra ? t('card.extra', { sum: card.sum.now }) : card.sum.now}</b>
          {card.sum.before ? <span>{t('card.before', { sum: card.sum.before })}</span> : null}
        </p>
      ) : null}
      {card.kind === 'DESIGN' ? <p className="fw-rtpcard-card-note">{t('card.designNote')}</p> : null}
      {card.question && card.kind !== 'DESIGN' ? <p className="fw-rtpcard-card-q">{card.question}</p> : null}
      {card.kind === 'CHANGE' && card.facts.length > 0 ? (
        <dl className="fw-rtpcard-card-facts">
          {card.facts.map((fact) => (
            <div key={`${fact.label}:${fact.value}`}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {!card.mine ? (
        <p className="fw-rtpcard-card-who">{card.who.length === 0 ? t(card.hidden ? 'card.nobody' : 'card.nobodyPlain') : t('card.answers', { names })}</p>
      ) : (
        <div className="fw-rtpcard-card-acts">
          {way !== 'LOOK' ? (
            <>
              <Button variant="primary" heldReason={waits ?? (way === 'LOADS' ? t('card.pictureLoads') : null)} onClick={() => actions?.onYes?.(card.id)}>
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
        <p className="fw-rtpcard-card-bad" role="alert">
          {problem}
        </p>
      ) : null}
    </section>
  )
}

function Picture({ picture, more, onLook, onBroken }: { picture: PartnerCardPicture; more: number; onLook: (() => void) | null; onBroken: () => void }): ReactNode {
  const t = useT('record-thread-partner')
  const name = t(picture.failed ? 'card.pictureFailed' : 'card.picture', { name: picture.name })
  const face = picture.src ? (
    <img src={picture.src} alt={name} onError={onBroken} />
  ) : (
    <span className="fw-rtpcard-card-nopic" role="img" aria-label={name}>
      {picture.failed ? <ImageOff size={20} aria-hidden /> : <ImageIcon size={20} aria-hidden />}
    </span>
  )
  return (
    <li>
      {onLook ? (
        <button type="button" className="fw-rtpcard-card-pic" aria-label={t('card.pictureLarge', { name: picture.name })} onClick={onLook}>
          {face}
        </button>
      ) : (
        face
      )}
      {more > 0 ? <span className="fw-rtpcard-card-more">{t('card.morePictures', { count: more })}</span> : null}
    </li>
  )
}

/** "You said yes to 3 designs · Goes in 7 s · Undo". */
function SaidLine({ said, onUndo }: { said: PartnerSaid; onUndo: () => void }): ReactNode {
  const card = useT('record-thread-card')
  const going = <span>{card('outbox.sending')}</span>
  return (
    <p className="fw-rtpcard-said" role="status">
      <CircleCheck size={14} aria-hidden />
      <span>{said.words}</span>
      {said.problem ? <span className="is-bad">{said.problem}</span> : said.until === null || said.busy ? going : <UndoFoot until={said.until} onUndo={onUndo} done={going} />}
    </p>
  )
}
