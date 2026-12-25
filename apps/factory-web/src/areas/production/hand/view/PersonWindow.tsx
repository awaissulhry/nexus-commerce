'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import Link from 'next/link'
import { History, Hourglass, Image as ImageIcon, Layers, Package, Undo2 } from 'lucide-react'
import { Banner, EmptyState } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { departmentOfAnswer } from '../../../../lib/department/model'
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import { formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { rightRef } from '../../../../lib/i18n/rights'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { basketNameOf } from '../../../../lib/production/basket-name'
import { HAND_ACT_ICON } from '../../../../lib/team-hand/icons'
import { HAND_ACTS, handActsOf, takeBackCount, type HandAct, type HandBasket, type HandPerson } from '../../../../lib/team-hand/model'
import { basketLine, HAND_ACTS_NS, heldLines, personLine } from '../../../../lib/team-hand/words'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { BEHALF_RIGHT, GIVE_RIGHT, HAND_NS, type HandCan } from '../model'
import '../hand.css'

/**
 * S5 N25 (owner round 2026-12-17; picture office-person) — the person window on the office's Teams page, the SAME window as the leader's
 * phone (lib/team-hand: one model, one set of words and acts), in the office's look: the face, the name, the team and since when they are
 * signed in; "Has now", a row a basket, the open one on the primary tint with its four acts (Start for · Done for · Give to another… ·
 * Take back); Take back all 2; Give more (A basket… · A whole order…); "Every act is kept for the office" (opens who had what of this
 * person) · Lend… (the page's loan window) · Close. Never a count of the person. Draws one model; sends nothing.
 */
export interface PersonWindowModel {
  readonly open: boolean
  /** The member pressed (the name while the read runs). */
  readonly name: string
  readonly team: string
  readonly state: 'loading' | 'ready' | 'failed'
  /** `noNames`: the site names no worker; `noAccount`: not a floor worker of the site (nothing can be given); null: `person` is here. */
  readonly none: 'noNames' | 'noAccount' | null
  readonly person: HandPerson | null
  /** The basket whose acts are open; null: none. */
  readonly basket: string | null
  readonly can: HandCan
  readonly busy: boolean
  readonly problem: string | null
  /** Who had what, of this person (null: nobody to ask about). */
  readonly historyHref: string | null
  /** The page's "Lend…" is this person's too. */
  readonly lend: boolean
}
export interface PersonWindowActions {
  readonly onClose: () => void
  readonly onRetry: () => void
  readonly onBasket: (bundleId: string) => void
  readonly onAct: (act: HandAct, basket: HandBasket) => void
  readonly onTakeBackAll: () => void
  readonly onGiveBasket: () => void
  readonly onGiveOrder: () => void
  readonly onLend: () => void
}

export function PersonWindow({ model, actions }: { readonly model: PersonWindowModel; readonly actions: PersonWindowActions }) {
  const t = useT(HAND_ACTS_NS)
  const to = useT(HAND_NS)
  const locale = useLocale()
  const { person, can } = model
  const timeOf = (iso: string) => formatTime(iso, { locale })
  const back = person ? takeBackCount(person.baskets) : 0
  const wait = model.busy ? t('act.busy') : null
  const giveHeld = wait ?? (can.give ? null : to('right.give', { right: rightRef(GIVE_RIGHT) }))
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      icon={null}
      title={
        <span className="fw-handw-title">
          <PeoplePicture source={{ name: model.name, who: 'person' }} size="lg" nameBeside />
          <span className="fw-handw-title-t">
            <bdi>{person?.label ?? model.name}</bdi>
            <span className="fw-handw-sub">{person ? personLine(person, t, timeOf) : model.team}</span>
          </span>
        </span>
      }
      closeHeld={wait}
      leave={t('person.close')}
      more={
        model.historyHref ? (
          <Button size="sm" variant="quiet" asChild>
            <Link href={model.historyHref}>
              <History size={14} aria-hidden /> {t('person.kept')}
            </Link>
          </Button>
        ) : undefined
      }
      before={
        model.lend ? (
          <Button size="sm" variant="quiet" heldReason={wait} onClick={actions.onLend}>
            {to('person.lend')}
          </Button>
        ) : null
      }
    >
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
      {model.state === 'loading' && !person ? (
        <p className="fw-handw-note" role="status">
          <Hourglass size={14} aria-hidden /> {to('person.loading')}
        </p>
      ) : null}
      {model.state === 'failed' ? (
        <EmptyState
          title={to('person.failed')}
          action={
            <Button size="sm" onClick={actions.onRetry}>
              {to('person.retry')}
            </Button>
          }
        />
      ) : null}
      {model.none ? <p className="fw-handw-note">{to(`person.${model.none}`)}</p> : null}
      {person ? (
        <>
          {person.baskets.length > 0 ? (
            <section className="fw-handw-field">
              <h3 className="fw-handw-h">{t('person.hasNow')}</h3>
              <div className="fw-handw-holds">
                {person.baskets.map((basket) => (
                  <BasketPart key={basket.bundleId} basket={basket} person={person} model={model} wait={wait} giveHeld={giveHeld} timeOf={timeOf} actions={actions} />
                ))}
              </div>
            </section>
          ) : (
            <EmptyState title={person.elsewhere ? t('person.elsewhere') : t('person.nothing')} />
          )}
          {person.baskets.length > 0 && person.elsewhere ? <p className="fw-handw-note">{t('person.elsewhere')}</p> : null}
          {back > 1 ? (
            <Button size="sm" variant="quiet" className="fw-handw-back fw-handw-all" heldReason={giveHeld} onClick={actions.onTakeBackAll}>
              <Undo2 size={14} aria-hidden /> {t('act.takeBackAll', { count: back })}
            </Button>
          ) : null}
          {back > 0 ? <p className="fw-handw-note">{t('back.workGoesOn')}</p> : null}
          <section className="fw-handw-field">
            <h3 className="fw-handw-h">{t('person.giveMore')}</h3>
            <div className="fw-handw-four">
              <Button heldReason={giveHeld} onClick={actions.onGiveBasket}>
                <Package size={16} aria-hidden /> {t('person.aBasket')}
              </Button>
              <Button heldReason={giveHeld} onClick={actions.onGiveOrder}>
                <Layers size={16} aria-hidden /> {t('person.anOrder')}
              </Button>
            </div>
          </section>
        </>
      ) : null}
    </WindowShell>
  )
}

export function BasketPart({ basket, person, model, wait, giveHeld, timeOf, actions }: { readonly basket: HandBasket; readonly person: HandPerson; readonly model: PersonWindowModel; readonly wait: string | null; readonly giveHeld: string | null; readonly timeOf: (iso: string) => string; readonly actions: PersonWindowActions }) {
  const t = useT(HAND_ACTS_NS)
  const to = useT(HAND_NS)
  const locale = useLocale()
  const open = model.basket === basket.bundleId
  const code = basketNameOf(basket.code)
  const acts = handActsOf(person, basket, true)
  const actsId = `fw-handw-${basket.bundleId}`
  const rightHeld = (act: HandAct): string | null => (act === 'give' || act === 'takeBack' ? giveHeld : (wait ?? (model.can.behalf ? null : to('right.behalf', { right: rightRef(BEHALF_RIGHT) }))))
  return (
    <div className={`fw-handw-hold${open ? ' is-open' : ''}`}>
      <button type="button" className="fw-handw-row" aria-expanded={open} aria-controls={open ? actsId : undefined} onClick={() => actions.onBasket(basket.bundleId)}>
        <span className="fw-handw-pic" aria-hidden>
          {basket.picture ? <StoreImage src={basket.picture.src} alt="" /> : <ImageIcon size={16} />}
        </span>
        <span className="fw-handw-row-t">
          <bdi className="fw-handw-code">{code}</bdi>
          <span className="fw-handw-sub">{basketLine(basket, t, timeOf)}</span>
        </span>
        {basket.department ? <DeptChip dept={departmentOfAnswer(basket.department, locale)} /> : null}
      </button>
      {open ? (
        <div id={actsId} className="fw-handw-acts">
          <div className="fw-handw-four" role="group" aria-label={t('act.group', { code })}>
            {HAND_ACTS.map((act) => {
              const why = acts[act]
              return (
                <Button key={act} className={act === 'takeBack' ? 'fw-handw-back' : undefined} heldReason={why ? t(`held.${why}`) : rightHeld(act)} onClick={() => actions.onAct(act, basket)}>
                  <span className="fw-handw-i" aria-hidden>
                    {HAND_ACT_ICON[act]}
                  </span>
                  {t(`act.${act}`, { name: person.label })}
                </Button>
              )
            })}
          </div>
          {heldLines(acts, t).map((words) => (
            <p key={words} className="fw-handw-note">
              {words}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  )
}
