'use client'

import { useEffect, useRef } from 'react'
import { Ambulance, CircleAlert, Footprints, VolumeX } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import { HURT_WINDOW } from '../use-on-top'
import { useStray } from '../use-stray'
import { EmergencyLine } from './EmergencyLine'
import '../hurt-screen.css'

export interface HurtScreenModel {
  /** Which call, and whether nobody came or nobody is there: another one is another page, and what the hands were doing is no answer to it. */
  readonly key: string
  /** Where they are; null: nobody knows it yet. */
  readonly place: string | null
  /** Who called, where the site names workers. */
  readonly who: string | null
  readonly elapsed: string
  /** The emergency number of the site. */
  readonly number: string
  /** It took the page at once from another call: whoever just answered that one must see that this is a different one. */
  readonly another: boolean
  readonly nobodyThere: boolean
  /** "I am coming" is offered (somebody has said it already: the call says how to go on). */
  readonly mayCome: boolean
  readonly busy: boolean
  readonly failed: boolean
  /** The browser plays no sound yet. */
  readonly silent: boolean
}

/**
 * A person is hurt and nobody comes: over the whole page, in the largest words, with one button. It opens by itself over what somebody is
 * doing, so only what they mean for it answers (../stray.ts).
 */
export function HurtScreenView({ model, actions }: { model: HurtScreenModel; actions: { readonly onCome: () => void; readonly onOpen: () => void; readonly onClose: () => void } }) {
  const t = useT('office-hurt-alarm')
  const said = useStray(model.key, actions.onClose)
  // On a low screen it may stand below the edge: who pressed must read that it did not go.
  const failed = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Never given back: new browsers answer with a promise, and React would take it for the end of the effect.
    if (model.failed) void failed.current?.scrollIntoView({ block: 'nearest' })
  }, [model.failed])
  const come = model.mayCome ? (
    <Button variant="danger" className="fw-hurt-come" heldReason={model.busy ? t('busy') : null} onClick={actions.onCome}>
      <Footprints size={18} aria-hidden /> {model.busy ? t('busy') : t('come')}
    </Button>
  ) : null
  const others = (
    <>
      <Button variant="secondary" onClick={actions.onClose}>
        {t('close')}
      </Button>
      <Button variant={model.mayCome ? 'secondary' : 'primary'} onClick={actions.onOpen}>
        {t('open')}
      </Button>
    </>
  )
  return (
    <Modal
      open
      size="full"
      // The page itself takes the cursor: its title is read, and no key stands on an answer.
      initialFocus="dialog"
      className={HURT_WINDOW}
      title={t('title')}
      onClose={actions.onClose}
      footer={
        <span className="fw-hurt-acts">
          {others}
          {come}
        </span>
      }
    >
      <div className="fw-hurt" role="alert">
        {/* A touch screen: these two under the title, far from the letters and the suggested words of a keyboard (hurt-screen.css shows them here or at the foot). */}
        <div className="fw-hurt-touch fw-hurt-others">{others}</div>
        <Ambulance className="fw-hurt-icon" aria-hidden />
        {model.another ? <p className="fw-hurt-another">{t('another')}</p> : null}
        <p className="fw-hurt-where">{model.place === null ? t('unknown') : t('where', { place: model.place })}</p>
        {model.who ? <p className="fw-hurt-line">{t('who', { name: model.who })}</p> : null}
        <p className="fw-hurt-line">{model.nobodyThere ? t('sinceThere') : t('since', { time: model.elapsed })}</p>
        <EmergencyLine number={model.number} />
        {/* And the answer here, not at the foot, where the keyboard of a person who types had its Enter. */}
        {come ? <div className="fw-hurt-touch">{come}</div> : null}
        {model.failed ? (
          <div ref={failed}>
            <Banner tone="danger" icon={<CircleAlert size={16} aria-hidden />} title={t('failed')} />
          </div>
        ) : null}
        {model.silent ? <Banner tone="warning" icon={<VolumeX size={16} aria-hidden />} title={t('sound')} /> : null}
        {/* Whoever pressed and nothing happened reads how. Its place is kept, so nothing moves under a finger. */}
        <p className="fw-hurt-line fw-hurt-how" role="status">
          {said ? <span className="fw-hurt-desk-only">{t('how')}</span> : null}
          {/* A phone has no Tab. */}
          {said ? <span className="fw-hurt-touch-only">{t('howTouch')}</span> : null}
        </p>
        <p className="fw-hurt-note">{t('closeHint')}</p>
      </div>
    </Modal>
  )
}
