'use client'

import type { ReactNode } from 'react'
import { ArrowRight, BellOff, BellRing, Check, CircleAlert, Smartphone, VolumeX } from 'lucide-react'
import { FloorActionBar, FloorButton, type FloorActions } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { FloorState } from '../../frame/view/FloorState'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../frame/view/FloorFrameView'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import type { AlarmStanding, AlarmStep, RingsFor } from '../model'
import '../alarm.css'

/**
 * "Ring this phone when somebody needs help": one picture, one sentence, one button. After the press the phone rings at once and the page asks
 * whether it was heard; when not, the three things to look at stand there with "Ring again". The same words after a sign-in (a floor page) and
 * from Me (a window). It draws one model and fetches nothing.
 */

export type AlarmAction = 'turnOn' | 'again' | 'heard' | 'noSound' | 'turnOff' | 'close' | 'never'

export interface AlarmModel {
  readonly standing: AlarmStanding | null
  readonly step: AlarmStep
  /** Left out: for help (./model.ts ringsFor). */
  readonly rings?: RingsFor
}

interface Button {
  readonly key: AlarmAction
  readonly words: string
  readonly icon: ReactNode
  readonly main?: boolean
}

function buttonsOf(model: AlarmModel, t: (key: string) => string, arrival: boolean): Button[] {
  const { standing, step } = model
  const later: Button = { key: 'close', words: t(arrival ? 'notNow' : 'close'), icon: <ArrowRight className="fw-mirror" /> }
  const again: Button = { key: 'again', words: t('again'), icon: <BellRing />, main: true }
  if (step.kind === 'asking' || step.kind === 'waiting') return [later]
  if (step.kind === 'rang') return [{ key: 'noSound', words: t('rang.no'), icon: <VolumeX /> }, { key: 'heard', words: t('rang.yes'), icon: <Check />, main: true }]
  if (step.kind === 'noSound' || step.kind === 'silent') return [{ ...later, words: t(arrival ? 'goOn' : 'close') }, again]
  if (standing === 'offer' || standing === 'denied') return [later, { key: 'turnOn', words: t('on'), icon: <BellRing />, main: true }]
  if (standing === 'on') return arrival ? [{ ...later, words: t('goOn'), main: true }] : [{ key: 'turnOff', words: t('isOn.off'), icon: <BellOff /> }, again]
  return [{ ...later, words: t(arrival ? 'goOn' : 'close'), main: true }]
}

/** The three things that keep a phone silent. */
function LookAt({ t }: { t: (key: string) => string }) {
  return (
    <ol className="fw-alarm-list">
      <li>{t('silent.sound')}</li>
      <li>{t('silent.disturb')}</li>
      <li>{t('silent.allow')}</li>
    </ol>
  )
}

export function AlarmBody({ model }: { model: AlarmModel }) {
  const t = useT('floor-alarm')
  const { standing, step } = model
  // Who answers no call is told what it rings for: their own call, when nobody comes.
  const own = model.rings === 'OWN' ? 'own.' : ''
  if (step.kind === 'asking') return <FloorState tone="info" icon={<BellRing />} title={t('asking')} busy />
  if (step.kind === 'waiting' || standing === null) return <FloorState tone="info" icon={<BellRing />} title={t('waiting')} busy />
  if (step.kind === 'rang') return <FloorState tone="success" icon={<BellRing />} title={t('rang.title')} alert />
  if (step.kind === 'noSound' || step.kind === 'silent') {
    return (
      <FloorState tone="warning" icon={<VolumeX />} title={t(`${step.kind}.title`)} text={t('silent.text')} alert>
        <LookAt t={t} />
      </FloorState>
    )
  }
  if (standing === 'home') {
    return (
      <FloorState tone="info" icon={<Smartphone />} title={t('home.title')} text={t('home.why')}>
        <ol className="fw-alarm-list">
          <li>{t('home.one')}</li>
          <li>{t('home.two')}</li>
          <li>{t('home.three')}</li>
        </ol>
      </FloorState>
    )
  }
  if (standing === 'denied') return <FloorState tone="warning" icon={<BellOff />} title={t('denied.title')} text={t('denied.text')} alert />
  if (standing === 'cannot') return <FloorState tone="warning" icon={<BellOff />} title={t('cannot.title')} text={t(`${own}cannot.text`)} />
  if (standing === 'notReady') return <FloorState tone="info" icon={<BellOff />} title={t(`${own}notReady`)} />
  // It could not be read: no word about whom calls go to.
  if (standing === 'none') return <FloorState tone="info" icon={<BellOff />} title={t('failed')} />
  return (
    <FloorState tone={standing === 'on' ? 'success' : 'info'} icon={<BellRing />} title={t(`${own}${standing === 'on' ? 'isOn.title' : 'title'}`)} text={t(standing === 'on' ? 'isOn.text' : 'lead')}>
      {step.failed ? (
        <TaskLine tone="danger" icon={<CircleAlert />} alert>
          {t(step.failed)}
        </TaskLine>
      ) : null}
    </FloorState>
  )
}

/** After a sign-in on a person's own phone. */
export function AlarmPageView({ model, frame, onFrame, onAction }: { model: AlarmModel; frame: FrameModel; onFrame?: (action: FrameAction) => void; onAction: (action: AlarmAction) => void }) {
  const t = useT('floor-alarm')
  const buttons = buttonsOf(model, t, true)
  const actions = buttons.map((button) => ({ label: button.words, icon: button.icon, onPress: () => onAction(button.key), ...(button.main ? {} : { variant: 'secondary' as const }) })) as unknown as FloorActions
  return (
    <FloorFrameView frame={frame} onFrame={onFrame} actions={<FloorActionBar label={t('title')} actions={actions} />}>
      <AlarmBody model={model} />
      {model.step.kind === 'standing' && (model.standing === 'offer' || model.standing === 'home' || model.standing === 'denied') ? (
        <FloorButton size="md" variant="quiet" block onClick={() => onAction('never')}>
          {t('never')}
        </FloorButton>
      ) : null}
    </FloorFrameView>
  )
}

/** From Me: the same step in a window. */
export function AlarmWindowView({ model, onAction }: { model: AlarmModel; onAction: (action: AlarmAction) => void }) {
  const t = useT('floor-alarm')
  const fw = useFloorWords('floor-alarm')
  return (
    <Modal open sheet className="fw-floor-dialog" size="md" title={fw('tile.label')} onClose={() => onAction('close')}>
      <AlarmBody model={model} />
      <div className="fw-alarm-acts">
        {buttonsOf(model, t, false).map((button) => (
          <FloorButton key={button.key} size="lg" block variant={button.main ? 'primary' : 'secondary'} icon={button.icon} onClick={() => onAction(button.key)}>
            {button.words}
          </FloorButton>
        ))}
      </div>
    </Modal>
  )
}
