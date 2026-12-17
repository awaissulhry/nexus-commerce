'use client'

import { Check, History } from 'lucide-react'
import { DESIGNER_SHARE_WHATS, type DesignerShareWhat } from '@nexus/factory-domain/brand-privacy/rules'
import { Banner } from '@nexus/ui/components'
import { PhoneTouchProvider } from '@nexus/ui/patterns'
import { Button, Checkbox, Pill } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { DESIGNERS_NS, introWords, say, type DesignerNames, type Phrase } from '../model'
import '../../../shared/account/account.css'
import '../designers.css'

/**
 * N22 (owner round 2026-12-17, session 6; the design's pictures n22-order-*-share) — "Share with designers on this order": the brand's
 * Admin ticks what the designers see on this one order and unticks what they no longer see; a thing shared always says "Always (Your
 * people)" in the place of its box (it is switched there). The button does both at once and waits with the reason.
 */

export interface ShareOnOrderModel {
  /** "Your order 2" and the brand's own reference, under the title. */
  readonly order: { readonly name: string; readonly customerRef: string | null }
  readonly names: DesignerNames
  /** The brand's customer this order is for, when the page knows it. */
  readonly customer: string | null
  /** Shared on every order: no box. */
  readonly always: readonly DesignerShareWhat[]
  readonly ticked: readonly DesignerShareWhat[]
  /** Something is shared on this order now: the button says Save. */
  readonly shared: boolean
  /** Why the button waits, or null. */
  readonly held: Phrase | null
  /** A share is on its way: the boxes and the two ways out wait too. */
  readonly saving: boolean
  /** The last refusal (a key), or null. */
  readonly failed: string | null
}

export interface ShareOnOrderActions {
  readonly onTick: (what: DesignerShareWhat, next: boolean) => void
  readonly onSave: () => void
  readonly onClose: () => void
}

export function ShareOnOrderWindow({ model, actions }: { readonly model: ShareOnOrderModel | null; readonly actions: ShareOnOrderActions }) {
  const t = useT(DESIGNERS_NS)
  if (!model) return null
  return (
    <PhoneTouchProvider value>
      <Modal
        open
        onClose={actions.onClose}
        icon={null}
        title={t('window.title')}
        subtitle={[model.order.name, model.order.customerRef ? t('window.po', { ref: model.order.customerRef }) : null].filter(Boolean).join(' · ')}
        size="sm"
        sheet
        closeHeld={model.saving ? t('held.saving') : null}
        footer={
          <>
            <Button heldReason={model.saving ? t('held.saving') : null} onClick={actions.onClose}>
              {t('window.cancel')}
            </Button>
            <Button variant="primary" heldReason={say(t, model.held)} onClick={actions.onSave}>
              {t(model.shared ? 'window.save' : 'window.share')}
            </Button>
          </>
        }
      >
        <ShareOnOrderBody model={model} onTick={actions.onTick} />
      </Modal>
    </PhoneTouchProvider>
  )
}

/** The window's content (its own part: the DS window draws nothing on the server, so the tests render this). */
export function ShareOnOrderBody({ model, onTick }: { readonly model: ShareOnOrderModel; readonly onTick: ShareOnOrderActions['onTick'] }) {
  const t = useT(DESIGNERS_NS)
  const hint = (what: DesignerShareWhat) => (what === 'END_CUSTOMER' && model.customer ? t('window.hintCustomer', { name: model.customer }) : t(`window.hint.${what}`))
  return (
    <div className="fw-dsee-window" aria-busy={model.saving}>
      <p className="fw-dsee-intro">{introWords(model.names, t)}</p>
      <fieldset className="fw-dsee-boxes">
        <legend className="nds-vh">{t('window.legend')}</legend>
        {DESIGNER_SHARE_WHATS.map((what) => (
          <div key={what} className="fw-dsee-box">
            {model.always.includes(what) ? (
              <span className="fw-dsee-always">
                <Check size={15} aria-hidden />
                <span>{t(`what.${what}`)}</span>
                <Pill tone="info">{t('window.always')}</Pill>
              </span>
            ) : (
              <Checkbox label={t(`what.${what}`)} checked={model.ticked.includes(what)} onChange={(event) => (model.saving ? undefined : onTick(what, event.target.checked))} aria-describedby={`fw-dsee-hint-${what}`} />
            )}
            <span className="fw-pacc-muted" id={`fw-dsee-hint-${what}`}>
              {hint(what)}
            </span>
          </div>
        ))}
      </fieldset>
      <p className="fw-dsee-note">
        <History size={14} aria-hidden />
        <span>{t('window.note')}</span>
      </p>
      {model.failed ? <Banner tone="danger">{t(model.failed)}</Banner> : null}
    </div>
  )
}
