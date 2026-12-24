'use client'

import type { ReactNode } from 'react'
import { ArrowLeft, BadgeCheck, CircleAlert, CircleHelp, Clock, IdCard, Info, KeyRound, UserPlus, Users, X } from 'lucide-react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { FloorButton, FloorTile, FloorTileGrid, PinPad, ScanInput, operatorInitials, type CameraScanner } from '@nexus/ui/floor'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import { rosterLetters } from '../../model'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../frame/view/FloorFrameView'
import { FloorState } from '../../frame/view/FloorState'
import { FloorDoItAnyway } from '../../tasks/shared/view/FloorDoItAnyway'
import './pin-step.css'

/**
 * SCR-021 — floor sign-in (design floor.signin; PLT-057, PLT-058, PLT-062, MES-176, MES-177, MES-182, MES-188): scan
 * your badge (a typed badge is refused: `acceptTyped` off), or pick your name and type your PIN. Where the site lets a
 * badge alone sign in (Owner answer F1 a) the scan is all; elsewhere the PIN pad follows. The screen speaks the
 * device's language until someone signs in, then the person's. Every refusal is one answer (the API names no reason:
 * no oracle), a lock blocks one worker, never the tablet. After an administrator's PIN reset the worker chooses their
 * own PIN here before anything else opens.
 */

export type SignInStep =
  | { kind: 'badge' }
  | { kind: 'names'; letter: string | null }
  /** `forName`: the name picked; null: the badge just scanned. `afterFirst`: they chose their first PIN a moment ago; left alone, this pad goes back too. */
  | { kind: 'pin'; forName: string | null; afterFirst?: true }
  /** A new PIN after a reset: the office's PIN (when not typed at sign-in), the new one, then again. */
  /** `first`: the badge's person never had one, and chooses it now. */
  /** `first`: the badge chooses its person's first PIN; their name stands big over the pad, so nobody chooses it for somebody else. */
  | { kind: 'change'; stage: 'current' | 'new' | 'repeat'; first?: { readonly name: string } }

export type SignInProblem = 'wrong' | 'rateLimited' | 'unavailable' | 'operatorActive' | 'pinNeeded' | 'crew'
// Fix round 21 Dec (FR-5, R3 #13): every rule of the API by its own words (+ mirror, common, employee), and the office's PIN again (same).
export type ChangeProblem = 'mismatch' | 'refused' | 'wrong' | 'repeat' | 'run' | 'mirror' | 'common' | 'employee' | 'same' | null
export type SignedOutWhy = 'idle' | 'self' | 'ended' | null

export interface SignInViewModel {
  frame: FrameModel
  step: SignInStep
  /** The site's rule: a badge alone signs in. */
  badgeOnly: boolean
  /** The site's workers with a PIN (names only), A–Z. */
  roster: readonly { id: string; name: string }[]
  /** The site of this tablet, named where nobody can be picked yet. */
  readonly site?: string | null
  /** False: no network, so no name comes by itself. */
  readonly online?: boolean
  problem?: SignInProblem | null
  changeProblem?: ChangeProblem
  busy?: boolean
  /** Why the last person left this screen. */
  signedOut?: SignedOutWhy
  /** A person's own phone: who it belongs to. It asks only their PIN, and nobody else signs in here. */
  own?: string | null
  /** A switch of person on a busy station: who is signed in now. */
  switchingFrom?: string | null
  forgotOpen?: boolean
  /** B-W2b-67: a crew's step on this screen: the next person joins, or a member takes the tablet. */
  crewStep?: 'join' | 'switch' | null
  /** B-W2b-67: the kiosk's button ("Clock in or out"); `closed`: held, the reason in words. Null: no button. */
  clock?: { closed: boolean } | null
  /**
   * owr-s5-ov-c3b-web (BLOCKS C23): a team leader's join the API stopped with the kit's CREW_FULL — BASE's floor "Do it anyway…" over the
   * step (the warnings' codes only: the person's badge and PIN never reach the view).
   */
  anyway?: { readonly warnings: readonly OverrideWarning[]; readonly busy?: boolean } | null
  /** A person's own phone where they have no PIN yet: their badge, once, and then they choose it. There is no name to pick. */
  phoneFirst?: boolean
}

export type SignInAction =
  | { type: 'badge'; code: string }
  | { type: 'names' }
  | { type: 'letter'; letter: string | null }
  | { type: 'name'; workerId: string }
  | { type: 'pin'; pin: string }
  | { type: 'back' }
  | { type: 'forgot'; open: boolean }
  | { type: 'change'; pin: string }
  | { type: 'cancel-switch' }
  | { type: 'clock' }
  // owr-s5-ov-c3b-web (C23): the window's Add a person (with the reason) and its Cancel / Esc.
  | { type: 'crewAnyway'; override: OverrideInput }
  | { type: 'crewAnywayClose' }

export interface SignInViewProps {
  model: SignInViewModel
  onAction?: (action: SignInAction) => void
  onFrame?: (action: FrameAction) => void
  /** A phone has no hand scanner: it reads the badge with its camera (only its own person's badge opens it). None on a shared tablet. */
  camera?: CameraScanner | undefined
}

export function SignInView({ model, onAction, onFrame, camera }: SignInViewProps) {
  const t = useT('floor')
  const phone = useT('floor-phone')
  const own = model.step.kind === 'pin' ? (model.own ?? null) : null
  const send = (action: SignInAction) => onAction?.(action)
  const { step } = model
  // Somebody is known and types a PIN: the pad has the screen, and what is read afterwards stands under it.
  const pad = step.kind === 'pin' || step.kind === 'change'

  const signedOut =
    model.signedOut && (step.kind === 'badge' || own) && !model.switchingFrom ? (
      <p role="status" className="fw-floor-notice" data-tone="info">
        <span className="fw-floor-inline-icon" aria-hidden="true">
          <Info />
        </span>
        {t(`signIn.signedOut.${model.signedOut}`)}
      </p>
    ) : null

  let body: ReactNode
  switch (step.kind) {
    case 'badge':
      body = (
        <div className="fw-floor-stack fw-floor-center">
          <div className="fw-floor-hero" aria-hidden="true">
            <IdCard />
          </div>
          <h1 className="fw-floor-section-title fw-floor-center-text">{model.crewStep === 'join' ? t('signIn.crew.title') : t('signIn.badge.title')}</h1>
          <p className="fw-floor-lead fw-floor-center-text">{model.crewStep === 'join' ? t('signIn.crew.body') : model.phoneFirst ? t('signIn.badge.phoneFirst') : model.badgeOnly ? t('signIn.badge.alone') : t('signIn.badge.withPin')}</p>
          <ScanInput
            label={t('signIn.badge.label')}
            hideLabel
            acceptTyped={false}
            scannedLabel={() => t('signIn.badge.read')}
            hint={camera ? undefined : t('signIn.badge.scanOnly')}
            disabled={model.busy || Boolean(model.anyway)}
            camera={camera ? { scanner: camera, startLabel: t('scan.camera.start'), stopLabel: t('scan.camera.stop'), errorLabel: t('scan.camera.error') } : undefined}
            onScan={(code) => send({ type: 'badge', code })}
          />
          <div className="fw-floor-row-actions">
            {model.phoneFirst ? null : (
              <FloorButton size="md" variant="secondary" icon={<Users />} onClick={() => send({ type: 'names' })}>
                {t('signIn.badge.noBadge')}
              </FloorButton>
            )}
            {model.clock ? (
              <FloorButton size="md" variant="secondary" icon={<Clock />} heldReason={model.clock.closed ? t('signIn.clock.closed') : null} onClick={() => send({ type: 'clock' })}>
                {t('signIn.clock.button')}
              </FloorButton>
            ) : null}
            {model.crewStep === 'join' ? (
              <FloorButton size="md" variant="secondary" icon={<X />} onClick={() => send({ type: 'back' })}>
                {t('signIn.crew.cancel')}
              </FloorButton>
            ) : null}
          </div>
          {model.clock?.closed ? <p className="fw-floor-muted fw-floor-center-text">{t('signIn.clock.closed')}</p> : null}
        </div>
      )
      break
    case 'names': {
      const letters = rosterLetters(model.roster)
      const shown = step.letter ? model.roster.filter((entry) => entry.name.trim().toLocaleUpperCase().startsWith(step.letter!)) : model.roster
      body =
        model.roster.length === 0 ? (
          <div className="fw-floor-stack">
            <FloorState tone="info" icon={<Users />} title={t('signIn.names.emptyTitle')} text={t('signIn.names.empty', { site: model.site ?? '' })} />
            {/* Who has a badge needs no name here: at its first scan they choose their PIN on this tablet. */}
            {model.online === false ? (
              <p className="fw-floor-muted fw-floor-center-text" role="status">
                {t('signIn.names.offline')}
              </p>
            ) : model.badgeOnly ? null : (
              <p className="fw-floor-muted fw-floor-center-text">{t('signIn.names.emptyBadge')}</p>
            )}
          </div>
        ) : (
          <div className="fw-floor-stack">
            <h1 className="fw-floor-section-title">{t('signIn.names.title')}</h1>
            <p className="fw-floor-muted">{t('signIn.names.pinAfter')}</p>
            {letters.length > 1 ? (
              <div role="group" aria-label={t('signIn.names.letters')} className="fw-floor-letters">
                <FloorButton size="sm" variant={step.letter === null ? 'primary' : 'secondary'} aria-pressed={step.letter === null} onClick={() => send({ type: 'letter', letter: null })}>
                  {t('signIn.names.all')}
                </FloorButton>
                {letters.map((letter) => (
                  <FloorButton key={letter} size="sm" variant={step.letter === letter ? 'primary' : 'secondary'} aria-pressed={step.letter === letter} onClick={() => send({ type: 'letter', letter })}>
                    {letter}
                  </FloorButton>
                ))}
              </div>
            ) : null}
            <FloorTileGrid label={t('signIn.names.title')}>
              {shown.map((entry) => (
                <FloorTile key={entry.id} icon={<span className="fw-floor-initials">{operatorInitials(entry.name)}</span>} label={entry.name} onPress={() => send({ type: 'name', workerId: entry.id })} />
              ))}
            </FloorTileGrid>
          </div>
        )
      break
    }
    case 'pin':
      body = (
        <div className="fw-pinstep">
          <div className="fw-pinstep-first">
            <div className="fw-pinstep-say">
              {own ? (
                <span className="fw-floor-hero" aria-hidden="true">
                  <span className="fw-floor-initials">{operatorInitials(own)}</span>
                </span>
              ) : null}
              <h1 className={own ? 'fw-pinstep-name fw-floor-center-text' : 'fw-floor-section-title fw-floor-center-text'}>{own ? phone('hello.title', { name: own }) : model.switchingFrom ? t('signIn.switch.title') : t('signIn.pin.title')}</h1>
              <p className="fw-floor-lead fw-floor-center-text">
                {own ? phone('hello.body') : model.switchingFrom ? t('signIn.switch.body', { name: model.switchingFrom }) : model.crewStep === 'switch' && step.forName ? t('signIn.crew.switchBody', { name: step.forName }) : step.forName ? t('signIn.pin.forName', { name: step.forName }) : t('signIn.pin.forBadge')}
              </p>
            </div>
            <div className="fw-pinstep-pad">
              <PinPad
                // Another person's phone now: no digit of the one before stays on the pad.
                key={own ? `own-${own}` : 'sign-in'}
                label={t('signIn.pin.label')}
                hideLabel
                enteredLabel={(entered, total) => t('signIn.pin.entered', { entered, total })}
                clearLabel={t('signIn.pin.clear')}
                backLabel={t('signIn.pin.backspace')}
                busy={model.busy || Boolean(model.anyway)}
                message={model.problem ? t(model.problem === 'wrong' ? 'signIn.pin.wrong' : `signIn.problem.${model.problem}`) : undefined}
                messageTone="danger"
                autoFocus
                onSubmit={(pin) => send({ type: 'pin', pin })}
              />
            </div>
          </div>
          <div className="fw-pinstep-more">
            {/* Said short over the keys; why, and who helps, here. */}
            {model.problem === 'wrong' ? <p className="fw-floor-center-text">{t('signIn.problem.wrong')}</p> : null}
            {signedOut}
            {/* The words of a refused PIN say it already. */}
            {model.switchingFrom || model.problem === 'wrong' ? null : <p className="fw-floor-center-text">{t('signIn.pin.none')}</p>}
            <div className="fw-floor-row-actions">
              {own ? null : model.switchingFrom ? (
                <FloorButton size="md" variant="secondary" icon={<X />} onClick={() => send({ type: 'cancel-switch' })}>
                  {t('signIn.switch.cancel')}
                </FloorButton>
              ) : (
                <FloorButton size="md" variant="secondary" icon={<ArrowLeft className="fw-mirror" />} onClick={() => send({ type: 'back' })}>
                  {t('signIn.pin.notYou')}
                </FloorButton>
              )}
              <FloorButton size="md" variant="quiet" icon={<CircleHelp />} aria-haspopup="dialog" onClick={() => send({ type: 'forgot', open: true })}>
                {t('signIn.pin.forgot')}
              </FloorButton>
          </div>
          </div>
        </div>
      )
      break
    case 'change':
      body = (
        <div className="fw-pinstep">
          <div className="fw-pinstep-first">
            <div className="fw-pinstep-say">
              {step.first?.name ? <p className="fw-pinstep-name" dir="auto">{step.first.name}</p> : null}
              <h1 className="fw-floor-section-title fw-floor-center-text">{t(step.first ? 'signIn.first.title' : 'signIn.change.title')}</h1>
              <p className="fw-floor-lead fw-floor-center-text">{t(step.first && step.stage === 'new' ? 'signIn.first.new' : `signIn.change.${step.stage}`)}</p>
            </div>
            <div className="fw-pinstep-pad">
              <PinPad
                key={`change-${step.stage}`}
                label={t(`signIn.change.${step.stage}`)}
                hideLabel
                enteredLabel={(entered, total) => t('signIn.pin.entered', { entered, total })}
                clearLabel={t('signIn.pin.clear')}
                backLabel={t('signIn.pin.backspace')}
                busy={model.busy}
                message={model.changeProblem ? t(`signIn.change.problem.${model.changeProblem}`) : undefined}
                messageTone="danger"
                autoFocus
                onSubmit={(pin) => send({ type: 'change', pin })}
              />
            </div>
          </div>
          <div className="fw-pinstep-more">
            {step.first?.name ? <p className="fw-floor-muted fw-floor-center-text">{t('signIn.first.notYou')}</p> : null}
            {step.stage !== 'current' ? <p className="fw-floor-muted fw-floor-center-text">{t('signIn.change.rules')}</p> : null}
            {step.first ? (
              <FloorButton size="md" variant="secondary" icon={<ArrowLeft className="fw-mirror" />} onClick={() => send({ type: 'back' })}>
                {t('signIn.first.back')}
              </FloorButton>
            ) : null}
          </div>
        </div>
      )
      break
  }

  // Problems of the badge and name steps sit above the job (the PIN step shows its own under the pad).
  const banner =
    step.kind !== 'pin' && step.kind !== 'change' && model.problem ? (
      <p role="alert" className="fw-floor-notice" data-tone="danger">
        <span className="fw-floor-inline-icon" aria-hidden="true">
          <CircleAlert />
        </span>
        {t(`signIn.problem.${model.problem}`)}
      </p>
    ) : pad ? null : (
      signedOut
    )

  return (
    <FloorFrameView
      frame={pad ? { ...model.frame, pad } : model.frame}
      onFrame={onFrame}
      actions={
        step.kind === 'names' ? (
          <div className="fw-floor-bar">
            <FloorButton size="lg" variant="secondary" icon={<ArrowLeft className="fw-mirror" />} onClick={() => send({ type: 'back' })}>
              {t('signIn.names.back')}
            </FloorButton>
          </div>
        ) : undefined
      }
    >
      {banner}
      {body}
      <Modal open={Boolean(model.forgotOpen)} onClose={() => send({ type: 'forgot', open: false })} title={t('signIn.forgot.title')} size="sm" className="fw-floor-dialog">
        <div className="fw-floor-dialog-body">
          <p className="fw-floor-dialog-line">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <KeyRound />
            </span>
            {t('signIn.forgot.body')}
          </p>
          <div className="fw-floor-dialog-actions">
            <FloorButton size="lg" variant="primary" icon={<BadgeCheck />} onClick={() => send({ type: 'forgot', open: false })}>
              {t('frame.close')}
            </FloorButton>
          </div>
        </div>
      </Modal>
      {/* owr-s5-ov-c3b-web (C23): the full crew's window — the floor's own line, the act "Add a person" (the join again with the reason). */}
      <FloorDoItAnyway
        open={Boolean(model.anyway)}
        onClose={() => send({ type: 'crewAnywayClose' })}
        warnings={(model.anyway?.warnings ?? []).map((warning) => ({ code: warning.code, words: t(`anyway.${warning.code}`) }))}
        act={{ words: t('crew.add'), icon: <UserPlus />, busy: model.anyway?.busy ?? false, run: (override) => send({ type: 'crewAnyway', override }) }}
      />
    </FloorFrameView>
  )
}
