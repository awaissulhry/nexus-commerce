'use client'

import { Ambulance, CircleAlert, Footprints, VolumeX } from 'lucide-react'
import { EMERGENCY_NUMBER } from '@nexus/factory-domain/safety/incidents/rules'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import '../hurt-screen.css'

export interface HurtScreenModel {
  /** Where they are; null: nobody knows it yet. */
  readonly place: string | null
  /** Who called, where the site names workers. */
  readonly who: string | null
  readonly elapsed: string
  readonly nobodyThere: boolean
  /** "I am coming" is offered (somebody has said it already: the call says how to go on). */
  readonly mayCome: boolean
  readonly busy: boolean
  readonly failed: boolean
  /** The browser plays no sound yet. */
  readonly silent: boolean
}

/** A person is hurt and nobody comes: over the whole page, in the largest words, with one button. */
export function HurtScreenView({ model, actions }: { model: HurtScreenModel; actions: { readonly onCome: () => void; readonly onOpen: () => void; readonly onClose: () => void } }) {
  const t = useT('office-hurt-alarm')
  return (
    <Modal
      open
      size="full"
      className="fw-hurt-screen"
      title={t('title')}
      onClose={actions.onClose}
      footer={
        <span className="fw-hurt-acts">
          <Button variant="secondary" onClick={actions.onClose}>
            {t('close')}
          </Button>
          <Button variant={model.mayCome ? 'secondary' : 'primary'} onClick={actions.onOpen}>
            {t('open')}
          </Button>
          {model.mayCome ? (
            <Button variant="danger" heldReason={model.busy ? t('busy') : null} onClick={actions.onCome} data-autofocus>
              <Footprints size={18} aria-hidden /> {t('come')}
            </Button>
          ) : null}
        </span>
      }
    >
      <div className="fw-hurt" role="alert">
        <Ambulance className="fw-hurt-icon" aria-hidden />
        <p className="fw-hurt-where">{model.place === null ? t('unknown') : t('where', { place: model.place })}</p>
        {model.who ? <p className="fw-hurt-line">{t('who', { name: model.who })}</p> : null}
        <p className="fw-hurt-line">{model.nobodyThere ? t('sinceThere') : t('since', { time: model.elapsed })}</p>
        <p className="fw-hurt-line">{t('call', { number: EMERGENCY_NUMBER })}</p>
        {model.failed ? <Banner tone="danger" icon={<CircleAlert size={16} aria-hidden />} title={t('failed')} /> : null}
        {model.silent ? <Banner tone="warning" icon={<VolumeX size={16} aria-hidden />} title={t('sound')} /> : null}
        <p className="fw-hurt-note">{t('closeHint')}</p>
      </div>
    </Modal>
  )
}
