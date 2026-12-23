'use client'

import { CloudOff, History, Layers, LogOut, Package, Undo2 } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { HAND_ACT_ICON } from '../../../../lib/team-hand/icons'
import { HAND_ACTS, handActsOf, takeBackCount, type HandAct, type HandBasket, type HandPerson } from '../../../../lib/team-hand/model'
import { basketLine, HAND_ACTS_NS, heldLines, personLine } from '../../../../lib/team-hand/words'
import { basketNameOf, deptOf } from '../../../basket/model'
import { BasketPic } from '../../../basket/parts'
import { floorTime } from '../../../format'
import { DAY_NS } from '../../day/model'
import { DeptDisc, FloorEmpty, ToneChip } from '../../view/parts'
import '../../../basket/basket.css'
import '../../leader.css'
import '../person.css'

/**
 * S5 N25 (owner round 2026-12-17: "tap a person → one window"; picture floor-person) — the person window on the team leader's phone, a
 * sheet (a window on a tablet):
 *   head        the face, the name ("You" for the leader's own), the team and since when they are signed in
 *   Has now     a row a basket (picture, code, who gave it and when · what they do with it, the department); the open one stands on the
 *               primary tint with FOUR acts: Start for · Done for · Give to another… · Take back. An act that cannot be done now keeps its
 *               place, held, and one line under the buttons says why
 *   Take back all 2     from two baskets given
 *   Give more   A basket… · A whole order…
 *   foot        "Every act is kept for the office" · Close
 * Every basket by its code, never a count of the person. View only; the same data, words and acts as the office's window (lib/team-hand).
 */
export interface PersonSheetModel {
  readonly open: boolean
  readonly person: HandPerson
  /** The basket whose acts are open; null: none. */
  readonly basket: string | null
  readonly online: boolean
  readonly busy: boolean
  /** A refusal or a line to read, in the floor's words; null: nothing. */
  readonly said: string | null
  readonly locale: string
  /** When the team was read (the pictures' addresses). */
  readonly readAt: number
  /** They go home, or are not here: their baskets can be offered to the others. */
  readonly passesOn?: boolean
}

export type PersonSheetAction =
  | { readonly type: 'close' }
  | { readonly type: 'basket'; readonly bundleId: string }
  | { readonly type: 'act'; readonly act: HandAct; readonly bundleId: string }
  | { readonly type: 'takeBackAll' }
  | { readonly type: 'passOn' }
  | { readonly type: 'giveBasket' }
  | { readonly type: 'giveOrder' }

export function PersonSheetView({ model, onAction }: { readonly model: PersonSheetModel; readonly onAction: (action: PersonSheetAction) => void }) {
  const t = useT(HAND_ACTS_NS)
  const td = useT(DAY_NS)
  const { person } = model
  const name = person.mine ? t('person.you') : person.label
  const timeOf = (iso: string) => floorTime(iso, { locale: model.locale })
  const back = takeBackCount(person.baskets)
  const wait = model.busy ? t('act.busy') : null
  const needsNetwork = wait ?? (model.online ? null : t('held.offline'))
  return (
    <Modal
      open={model.open}
      onClose={() => onAction({ type: 'close' })}
      title={
        <>
          <span className="fw-ld-pw-face">
            <PeoplePicture source={{ name: person.name }} size="md" nameBeside />
          </span>
          <bdi>{name}</bdi>
        </>
      }
      subtitle={personLine(person, t, timeOf) || undefined}
      size="sm"
      sheet
      className="fw-floor-dialog fw-ld-pw"
    >
      <div className="fw-floor-dialog-body fw-ld-pw-body">
        {model.online ? null : (
          <p role="status" className="fw-floor-notice" data-tone="warning">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CloudOff />
            </span>
            {t('person.offline')}
          </p>
        )}
        {model.said ? (
          <p role="alert" className="fw-floor-notice" data-tone="warning">
            <bdi>{model.said}</bdi>
          </p>
        ) : null}
        {person.baskets.length > 0 ? (
          <>
            <h3 className="fw-ld-sect">{t('person.hasNow')}</h3>
            <div className="fw-ld-pw-holds">
              {person.baskets.map((basket) => (
                <BasketPart key={basket.bundleId} basket={basket} name={name} model={model} wait={wait} timeOf={timeOf} onAction={onAction} />
              ))}
            </div>
          </>
        ) : (
          <FloorEmpty icon={<Package />} title={person.elsewhere ? t('person.elsewhere') : t('person.nothing')} />
        )}
        {person.baskets.length > 0 && person.elsewhere ? <p className="fw-floor-muted">{t('person.elsewhere')}</p> : null}
        {model.passesOn ? (
          <FloorButton size="md" variant="secondary" block icon={<LogOut className="fw-bk-mirror" />} heldReason={wait} onClick={() => onAction({ type: 'passOn' })}>
            {td('goesHome')}
          </FloorButton>
        ) : null}
        {back > 1 ? (
          <FloorButton size="md" variant="quiet" className="fw-ld-pw-back fw-ld-pw-all" icon={<Undo2 />} heldReason={needsNetwork} onClick={() => onAction({ type: 'takeBackAll' })}>
            {t('act.takeBackAll', { count: back })}
          </FloorButton>
        ) : null}
        {back > 0 ? <p className="fw-ld-pw-note">{t('back.workGoesOn')}</p> : null}
        <h3 className="fw-ld-sect">{t('person.giveMore')}</h3>
        <div className="fw-ld-pw-more">
          <FloorButton size="md" variant="secondary" icon={<Package />} heldReason={needsNetwork} onClick={() => onAction({ type: 'giveBasket' })}>
            {t('person.aBasket')}
          </FloorButton>
          <FloorButton size="md" variant="secondary" icon={<Layers />} heldReason={needsNetwork} onClick={() => onAction({ type: 'giveOrder' })}>
            {t('person.anOrder')}
          </FloorButton>
        </div>
        <div className="fw-ld-pw-foot">
          <span className="fw-ld-pw-kept">
            <History aria-hidden="true" />
            {t('person.kept')}
          </span>
          <FloorButton size="md" variant="quiet" onClick={() => onAction({ type: 'close' })}>
            {t('person.close')}
          </FloorButton>
        </div>
      </div>
    </Modal>
  )
}

function BasketPart({ basket, name, model, wait, timeOf, onAction }: { readonly basket: HandBasket; readonly name: string; readonly model: PersonSheetModel; readonly wait: string | null; readonly timeOf: (iso: string) => string; readonly onAction: (action: PersonSheetAction) => void }) {
  const t = useT(HAND_ACTS_NS)
  const fw = useFloorWords(HAND_ACTS_NS)
  const open = model.basket === basket.bundleId
  const code = basketNameOf(basket.code)
  const dept = deptOf(basket.department, model.locale)
  const acts = handActsOf(model.person, basket, model.online)
  const held = heldLines(acts, t)
  const actsId = `fw-ld-pw-${basket.bundleId}`
  return (
    <div className={`fw-ld-pw-basket${open ? ' is-open' : ''}`}>
      <FloorButton className="fw-ld-pw-row" aria-expanded={open} aria-controls={open ? actsId : undefined} onClick={() => onAction({ type: 'basket', bundleId: basket.bundleId })}>
        <BasketPic id={basket.bundleId} code={code} label={basket.label} picture={basket.picture ? { ...basket.picture, expiresAt: basket.picture.expiresAt ?? null } : null} size="line" now={model.readAt} />
        <span className="fw-ld-pw-text">
          <bdi className="fw-ld-pw-code">{code}</bdi>
          <span className="fw-ld-pw-sub">{basketLine(basket, t, timeOf)}</span>
        </span>
        {dept ? (
          <ToneChip tone={dept.tone} icon={<DeptDisc dept={dept} />} className="fw-ld-pw-dept">
            {dept.shortName}
          </ToneChip>
        ) : null}
      </FloorButton>
      {open ? (
        <div id={actsId}>
          <div className="fw-ld-pw-acts" role="group" aria-label={t('act.group', { code })}>
            {HAND_ACTS.map((act) => {
              const why = acts[act]
              return (
                <FloorButton key={act} size="md" variant="secondary" className={act === 'takeBack' ? 'fw-ld-pw-back' : undefined} icon={HAND_ACT_ICON[act]} heldReason={wait ?? (why ? t(`held.${why}`) : null)} onClick={() => onAction({ type: 'act', act, bundleId: basket.bundleId })}>
                  {fw(`act.${act}`, { name })}
                </FloorButton>
              )
            })}
          </div>
          {held.map((words) => (
            <p key={words} className="fw-ld-pw-held">
              {words}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  )
}
