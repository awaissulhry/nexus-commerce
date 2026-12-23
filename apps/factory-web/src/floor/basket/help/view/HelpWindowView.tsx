'use client'

import { StoreImage } from '../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { Camera, Check, CircleAlert, Hourglass, Info, Mic, Shirt, WifiOff } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import { departmentToneClass, type Department } from '../../../../lib/department/model'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { Modal } from '../../../../lib/i18n/ds-parts'
import type { Translate } from '../../../../lib/i18n/messages'
import { useT } from '../../../../lib/i18n/provider'
import { CaptureStep } from '../../../tasks/machine/view/MediaParts'
import type { TaskProblem } from '../../../tasks/shared/task-api'
import { TaskLine, Ticks, type TickState } from '../../../tasks/shared/view/TaskParts'
import type { HelpGroup } from '../api'
import type { CallType } from '../../../tasks/help/api'
import type { CallOffer, HelpOffer, PictureTile } from '../../../tasks/help/six'
import { SixPictures } from '../../../tasks/help/view/SixPictures'
import { HurtButton } from '../../../tasks/help/view/HurtButton'
import { EmergencyLine } from '../../../frame/view/EmergencyLine'
import { askIcon, askToIcon, problemIcon } from '../icons'
// owr-s5-19 step 2 (look row W-6; P/floor.js floorModal 'problem' "Problem · B-0405"): the window names the basket by its NAME.
import { basketNameOf } from '../../model'
import { BASKET_NS, useFloorWindowLabels } from '../../parts'
import { problemWordsOf } from '../../refusal'
import { ASK_TO_TONE, askTilesFor, isAskCode, mediaHeld, VOICE_ASK, type AskTo, type HelpTile } from '../model'
import { useFloorPhotoWords } from '../../photo/words'
import '../help2.css'

/**
 * owb-fl8 step 1 + 2 — the Problem window and the Ask window (design § 5zf B, § 4.4; P/floor.js floorModal 'problem' / 'ask';
 * `Modal sheet` + `ReasonGrid`): ONE tap on a tile tells it. A phone with no department picked first gets the pick (one tap; a
 * department with several stations lists their names once; one with none answers in words). An ask shows who answers (Designer ·
 * Team leader), fixed by its code: no pick. "Something else (voice)" records a voice note first.
 * owb-fl-lm2b (look match, P/floor.js floorModal 'problem' / 'ask'): the basket's picture row with the window's note on top; the
 * Problem window's kinds as two columns of red-outlined tiles (icon over the word), then Photo · Voice (a damaged piece with its photo,
 * a design not clear with a voice note); the Ask window first asks "Whom do you ask?" (Designer · Team leader). owr-s5-15 (lead 14's yes,
 * W-19 (2); P help window): it lists ALL five needs under both, and the ask goes to the one picked (the send names them: HelpWindow.tsx).
 * The × of the window closes it.
 * owr-s5-40 step 2 (look S5-8 (2); P/floor.js:124 floorModal 'problem' / 'ask': `FW('probNote')`, `FW('askWhom')`, `FL(to)`, `FW('askWhat')`,
 * `FL(k)`, `FL(p)`, `FW('photo')`, `FW('voice')`): on an Urdu floor the window's words are the Urdu word above its small English word
 * (lib/floor-words) — the line beside the picture, whom you ask, the question, every tile, Photo · Voice, the department step's line,
 * Try again. The title stays one (P FWt), as the lines that say what is happening (Opening…, Sending…, saved, a refusal), names and the
 * screen reader's words.
 * The view fetches nothing: HelpWindow.tsx reads and sends.
 */

export type WindowStep =
  | { readonly kind: 'loading' }
  | { readonly kind: 'department'; readonly busy?: boolean; readonly problem?: TaskProblem | null }
  | { readonly kind: 'station'; readonly departmentId: string; readonly stations: readonly { readonly id: string; readonly name: string }[]; readonly busy?: boolean; readonly problem?: TaskProblem | null }
  | { readonly kind: 'noStation' }
  | { readonly kind: 'tiles' }
  /** A voice note (Something else, Design not clear) or a photo (Damaged piece) recorded before the call goes. */
  | { readonly kind: 'voice'; readonly typeId: string; readonly code?: string; readonly media?: 'AUDIO' | 'PHOTO' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'already'; readonly basketCode: string }
  | { readonly kind: 'saved'; readonly code: string; readonly ticks: TickState; readonly voiceLost?: boolean; /** Kept although the phone is online: the office did not answer. */ readonly online?: boolean }
  | { readonly kind: 'problem'; readonly problem: TaskProblem; readonly afterVoice?: boolean }

export type WindowAction =
  | { readonly type: 'department'; readonly id: string }
  | { readonly type: 'station'; readonly id: string }
  | { readonly type: 'tile'; readonly code: string; readonly typeId: string }
  | { readonly type: 'voice'; readonly blob: Blob }
  /** Photo · Voice of the Problem window: the call goes with its photo or voice note. */
  | { readonly type: 'media'; readonly media: 'AUDIO' | 'PHOTO'; readonly code: string; readonly typeId: string }
  /** Whom the Ask window lists the asks of. */
  | { readonly type: 'whom'; readonly to: AskTo }
  | { readonly type: 'hurt' }
  | { readonly type: 'danger' }
  | { readonly type: 'picture'; readonly tile: PictureTile<CallOffer> }
  | { readonly type: 'again' }
  | { readonly type: 'close' }

export interface HelpWindowModel {
  readonly group: HelpGroup
  readonly open: boolean
  readonly step: WindowStep
  readonly basket: { readonly code: string; readonly picture: string | null }
  readonly tiles: readonly HelpTile<string>[]
  /** The Ask window: whose asks it lists (null: the Problem window). */
  readonly whom?: AskTo | null
  /** The server's sentence when the site has none of these codes (null: this screen's own). */
  readonly none: string | null
  readonly departments: readonly Department[]
  readonly online: boolean
  /** The office answers, beside the network: left out, it does. */
  readonly unreachable?: boolean
  /** The one help window over a basket: its pictures, the calls' names, what is open on this basket already, and its size. */
  readonly all?: { readonly offer: HelpOffer<CallType>; readonly names: Readonly<Record<string, string>>; readonly open: readonly string[]; readonly size: string | null }
}

/**
 * The words of a refusal or failure, in this screen's words for the codes it knows. owr-s5-24 step 9 (b): any other refusal in the floor's
 * own words (`tb` = floor-basket; ../../refusal.ts), never the office's English.
 */
export function problemWords(t: Translate, problem: TaskProblem, tb: Translate): string {
  switch (problem.kind) {
    case 'offline':
      return t('window.offline')
    case 'refused':
      return problem.code === 'NO_STATION' ? t('window.noStation') : problemWordsOf(problem, tb)
    case 'notFound':
      return t('window.notFound')
    case 'forbidden':
      return t('window.forbidden')
    default:
      return t('window.failed')
  }
}

export function HelpWindowView({ model, onAction }: { model: HelpWindowModel; onAction: (action: WindowAction) => void }) {
  const t = useT('floor-help2')
  const fw = useFloorWords('floor-help2')
  const tb = useT(BASKET_NS)
  const machine = useT('floor-machine')
  const help = useT('floor-help')
  // owr-s5-39 step 7 (look S5-8): the Problem's photo speaks the floor's language too (photo/words.ts)
  const photoWords = useFloorPhotoWords()
  // owr-s5-n1 (look17b L17b-2 (2)): the Problem / Ask window's x says the floor's Close in Urdu
  const labels = useFloorWindowLabels()
  const { group, step } = model
  // Said on the red button: a press calls at once only while the office answers, also where one read or one call just did not get through.
  const unanswered = (step.kind === 'problem' && (step.problem.kind === 'offline' || step.problem.kind === 'unavailable')) || (step.kind === 'saved' && step.ticks === 'saved')
  const reached = model.online && !model.unreachable && !unanswered
  const ask = group === 'ASK'
  const wordOf = (code: string) => model.all?.names[code] ?? t(isAskCode(code) ? `ask.code.${code}` : `problem.code.${code}`)
  // owr-s5-40: a tile's word as the floor's two lines (Urdu above its small English word); `wordOf` stays the one word of a title or a line
  const tileWordOf = (code: string) => fw(isAskCode(code) ? `ask.code.${code}` : `problem.code.${code}`)
  // owr-s5-19 step 2: the basket's name ("B-0001J2"), never its card code — the title, the line beside the picture, "Already told for …".
  const name = basketNameOf(model.basket.code)
  const title = model.all ? help('six.title') : t(ask ? 'ask.title' : 'problem.title', { code: name })
  const offline = mediaHeld(model.online) ? t('media.offline') : null
  const whom = model.whom ?? 'DESIGNER'
  // owr-s5-15 (W-19 (2); P help window): ALL five needs under both people; the ask goes to the one picked (`whom`).
  const tiles: readonly HelpTile<string>[] = ask ? askTilesFor(model.tiles, whom) : model.tiles
  const damaged = ask ? null : (model.tiles.find((tile) => tile.code === 'DAMAGED') ?? null)
  const unclear = ask ? null : (model.tiles.find((tile) => tile.code === 'UNCLEAR') ?? null)

  let body
  switch (step.kind) {
    case 'loading':
    case 'sending':
      body = (
        <TaskLine tone="info" icon={<Hourglass />}>
          {t(step.kind === 'loading' ? 'window.loading' : 'window.sending')}
        </TaskLine>
      )
      break
    case 'department':
      body = (
        <>
          <TaskLine tone="warning" icon={<Info />}>
            {fw('department.first')}
          </TaskLine>
          <div className="fw-h2-depts" role="group" aria-label={t('department.label')}>
            {model.departments
              .filter((dept) => !dept.closed && dept.id)
              .map((dept) => (
                <FloorButton key={dept.id!} size="lg" variant="secondary" heldReason={step.busy ? t('window.sending') : null} onClick={() => onAction({ type: 'department', id: dept.id! })}>
                  <DeptChip dept={dept} />
                </FloorButton>
              ))}
          </div>
          {model.departments.every((dept) => !dept.id) ? <p className="fw-floor-muted">{t('department.loading')}</p> : null}
          {step.problem ? (
            <TaskLine tone="danger" icon={<CircleAlert />} alert>
              {problemWords(t, step.problem, tb)}
            </TaskLine>
          ) : null}
        </>
      )
      break
    case 'station':
      body = (
        <>
          <p className="fw-floor-lead">{fw('department.station')}</p>
          <div className="fw-h2-depts" role="group" aria-label={t('department.station')}>
            {step.stations.map((station) => (
              <FloorButton key={station.id} size="lg" variant="secondary" heldReason={step.busy ? t('window.sending') : null} onClick={() => onAction({ type: 'station', id: station.id })}>
                {station.name}
              </FloorButton>
            ))}
          </div>
          {step.problem ? (
            <TaskLine tone="danger" icon={<CircleAlert />} alert>
              {problemWords(t, step.problem, tb)}
            </TaskLine>
          ) : null}
        </>
      )
      break
    case 'noStation':
      body = (
        <TaskLine tone="warning" icon={<CircleAlert />} alert>
          {t('department.none')}
        </TaskLine>
      )
      break
    case 'tiles':
      if (model.all) {
        const { offer, names, open } = model.all
        const stateOf = (typeId: string): string | null => {
          const type = [...offer.six.flatMap((tile) => (tile.type ? [tile.type] : [])), ...offer.more].find((entry) => entry.id === typeId)
          return type && open.includes(type.code) ? t('card.state.TOLD') : null
        }
        body = (
          <>
            <SixPictures
              six={offer.six}
              more={offer.more.map((type) => ({ typeId: type.id, name: names[type.code] ?? type.code, icon: isAskCode(type.code) ? askIcon(type.code) : problemIcon(type.code), state: stateOf(type.id) }))}
              online={reached}
              stateOf={stateOf}
              onHurt={() => onAction({ type: 'hurt' })}
              onDanger={() => onAction({ type: 'danger' })}
              onPicture={(tile) => onAction({ type: 'picture', tile })}
              onMore={(typeId) => {
                const type = offer.more.find((entry) => entry.id === typeId)
                if (type) onAction({ type: 'tile', code: type.code, typeId })
              }}
            />
            {!model.online ? (
              <TaskLine tone="warning" icon={<WifiOff />}>
                {t('window.offlineSaved')}
              </TaskLine>
            ) : null}
          </>
        )
        break
      }
      body = (
        <>
          {ask ? (
            <div className="fw-h2-grid" role="group" aria-label={t('ask.whom')}>
              {(['DESIGNER', 'TEAM_LEADER'] as const).map((to) => (
                <FloorButton key={to} size="md" variant="secondary" className={`fw-h2-wtile fw-h2-whom ${departmentToneClass(ASK_TO_TONE[to])}`} data-to={to} aria-pressed={whom === to} icon={askToIcon(to)} onClick={() => onAction({ type: 'whom', to })}>
                  {fw(`ask.to.${to}`)}
                </FloorButton>
              ))}
            </div>
          ) : null}
          {ask ? <p className="fw-h2-q">{fw('ask.question')}</p> : null}
          {tiles.length === 0 ? (
            <p className="fw-floor-lead">{model.none ?? fw(ask ? 'ask.none' : 'problem.none')}</p>
          ) : (
            <div className="fw-h2-grid" role="group" aria-label={t(ask ? 'ask.question' : 'problem.question')}>
              {tiles.map((tile) => {
                const to = ask ? whom : null
                // The voice ask records first: its note needs the network.
                const held = tile.code === VOICE_ASK && offline ? offline : null
                return (
                  <FloorButton key={tile.typeId} size="md" variant="secondary" className="fw-h2-wtile" data-tone={ask ? undefined : 'danger'} icon={ask ? askIcon(tile.code) : problemIcon(tile.code)} heldReason={held} aria-description={to ? t(`ask.to.${to}`) : undefined} onClick={() => onAction({ type: 'tile', code: tile.code, typeId: tile.typeId })}>
                    {tileWordOf(tile.code)}
                  </FloorButton>
                )
              })}
            </div>
          )}
          {damaged || unclear ? (
            <div className="fw-h2-grid fw-h2-media" role="group" aria-label={t('card.add')}>
              {damaged ? (
                <FloorButton size="md" variant="secondary" className="fw-h2-wtile" icon={<Camera />} heldReason={offline} onClick={() => onAction({ type: 'media', media: 'PHOTO', code: damaged.code, typeId: damaged.typeId })}>
                  {fw('card.photo')}
                </FloorButton>
              ) : null}
              {unclear ? (
                <FloorButton size="md" variant="secondary" className="fw-h2-wtile" icon={<Mic />} heldReason={offline} onClick={() => onAction({ type: 'media', media: 'AUDIO', code: unclear.code, typeId: unclear.typeId })}>
                  {fw('window.voice')}
                </FloorButton>
              ) : null}
            </div>
          ) : null}
          {!model.online ? (
            <TaskLine tone="warning" icon={<WifiOff />}>
              {t('window.offlineSaved')}
            </TaskLine>
          ) : null}
        </>
      )
      break
    case 'voice':
      body = <CaptureStep kind={step.media ?? 'AUDIO'} title={wordOf(step.code ?? VOICE_ASK)} t={machine} photoWords={photoWords} onPhoto={(blob) => onAction({ type: 'voice', blob })} onVoice={(blob) => onAction({ type: 'voice', blob })} onCancel={() => onAction({ type: 'again' })} />
      break
    case 'already':
      body = (
        <TaskLine tone="info" icon={<Check />}>
          {t('window.already', { code: basketNameOf(step.basketCode) })}
        </TaskLine>
      )
      break
    case 'saved':
      body = (
        <>
          <TaskLine tone="warning" icon={<WifiOff />}>
            {t(step.online ? 'window.savedUnanswered' : 'window.saved', { what: wordOf(step.code) })}
          </TaskLine>
          <p className="fw-h2-ticks">
            <Ticks state={step.ticks} />
          </p>
          {step.voiceLost ? <p className="fw-floor-muted">{t('ask.voiceLost')}</p> : null}
        </>
      )
      break
    case 'problem':
      body = (
        <TaskLine tone="danger" icon={<CircleAlert />} alert>
          {step.afterVoice ? t('ask.voiceFailed') : problemWords(t, step.problem, tb)}
        </TaskLine>
      )
      break
  }

  const again = step.kind === 'problem' || step.kind === 'already'
  return (
    <Modal
      help={false}
      open={model.open}
      onClose={() => onAction({ type: 'close' })}
      title={title}
      size="md"
      sheet
      className="fw-floor-dialog"
      labels={labels}
      footer={
        again ? (
          <FloorButton size="lg" variant="secondary" onClick={() => onAction({ type: 'again' })}>
            {fw('window.again')}
          </FloorButton>
        ) : undefined
      }
    >
      <div className="fw-h2-window">
        {/* P: the basket's picture with the window's note (the Problem window) or its question (the Ask window) beside it; owr-s5-16 (look
            W-6, W-19; P basketPic always draws the garment): no picture → the floor's no-picture mark, the shirt (as the basket page) */}
        <div className="fw-h2-basket">
          <span className="fw-h2-basket-pic" aria-hidden>
            {model.basket.picture ? <StoreImage src={model.basket.picture} alt="" /> : <Shirt className="fw-h2-nopic" />}
          </span>
          {model.all ? (
            <p className="fw-h2-lead">
              <bdi className="fw-h2-code">{name}</bdi>
              {model.all.size ? ` · ${help('six.size', { size: model.all.size })}` : null}
            </p>
          ) : step.kind === 'tiles' ? <p className={ask ? 'fw-h2-q' : 'fw-h2-lead'}>{fw(ask ? 'ask.whom' : 'problem.lead')}</p> : <bdi className="fw-h2-code">{name}</bdi>}
        </div>
        {/* Whatever this window waits for, a person hurt waits for nothing (the pictures bring their own). */}
        {model.all && step.kind !== 'tiles' ? <HurtButton online={reached} onPress={() => onAction({ type: 'hurt' })} /> : null}
        {body}
        <EmergencyLine />
      </div>
    </Modal>
  )
}
