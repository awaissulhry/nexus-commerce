'use client'

import type { ReactNode } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { StepUpModal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { StepUpModel } from '../../../../admin/shared/model'
import { NS } from '../../../../admin/users/partners/model'
import { CopyLink } from '../../../../admin/users/view/CopyLink' // glitch hunt C1
import { NS as NEW_BRAND_NS } from '../../new-brand/model'
import { RulesBanner } from '../../new-brand/view/RulesBanner'
import type { PortalAccessActions, PortalAccessModel, PortalNotice } from '../model'
import { ActLine } from '../../../../../lib/undo/ActLine'
import { staysOpen } from '../../../../../lib/undo/stays'
import '../portal.css'

/** What was done and asks something more, or cannot be taken back: it stays until the person closes it. */
const STAYS = ['done.invited', 'done.invitedLink', 'done.invitedNotSent', 'done.invitedSentLink', 'done.linkGiven', 'done.signInLink', 'done.resendLinks', 'done.passwordLink', 'done.removed', 'done.revoke', 'done.deactivate', 'done.resend']

/** The partner screens' own catalogue (and the DS words through ds-parts), and the words of the missing portal rules. */
export function PortalAccessMessages({ children }: { children?: ReactNode }) {
  return <WithMessages namespaces={[NS, NEW_BRAND_NS]}>{children}</WithMessages>
}

export const usePortalT = () => useT(NS)

/** A held reason in words: `right.<x>` names the right that is missing, anything else is the rule's own sentence. */
export function heldWords(t: (key: string, params?: Record<string, string | number>) => string, reason: string | null | undefined): string | null {
  if (!reason) return null
  return reason.startsWith('right.') ? t('held.needs', { right: t(reason) }) : t(reason)
}

/** The portal rules are not published: nobody can be invited yet, with the way there (or whom to ask). */
export function RulesLine({ model, actions }: { model: Pick<PortalAccessModel, 'access' | 'rules'>; actions?: PortalAccessActions | undefined }) {
  const t = usePortalT()
  const taskWords = useT(NEW_BRAND_NS)
  if (model.rules) return <RulesBanner rules={model.rules} onAsk={() => actions?.onAskRules?.(taskWords)} />
  return model.access?.termsInForce === false ? <Banner tone="warning" title={t('terms.missing')} /> : null
}

/** One notice (a receipt or a refusal); a run over many people names each refused one with its problem. */
export function NoticeLine({ notice, onDismiss }: { notice: PortalNotice | null | undefined; onDismiss?: () => void }) {
  const t = usePortalT()
  if (!notice) return null
  const refused = notice.refused ?? []
  // A link to give by hand is shown once: it stays, and comes into view (the press was further down).
  const more = refused.length > 0 || (notice.links?.length ?? 0) > 0
  return (
    <ActLine
      said={notice}
      tone={notice.tone}
      title={refused.length > 0 ? `${t(notice.key, notice.params)} · ${t('notice.refused', { count: refused.length })}` : t(notice.key, notice.params)}
      onSaid={more || staysOpen(STAYS, notice) ? undefined : onDismiss}
      action={
        onDismiss ? (
          <Button size="sm" variant="quiet" onClick={onDismiss}>
            {t('common.dismiss')}
          </Button>
        ) : undefined
      }
    >
      {refused.length > 0 && (
        <ul className="fw-pa-list">
          {refused.map((row, index) => (
            <li key={`${row.name}-${index}`}>
              {row.name} — {t(row.problem)}
            </li>
          ))}
        </ul>
      )}
      {notice.links && notice.links.length > 0 && (
        // Glitch hunt C1: a one-time portal sign-in link to give by hand — the ONE CopyLink of Admin › Users (owr-b-95), with its words.
        <WithMessages namespaces={['admin']}>
          {notice.links.map((row, index) => (
            <CopyLink key={`${row.name}-${index}`} link={row.link} label={t('notice.linkFor', { name: row.name })} />
          ))}
        </WithMessages>
      )}
    </ActLine>
  )
}

/** The fresh code a change of access asks for (A1 §3.10), in these words. */
export function PortalStepUp({ model, onSubmit, onClose }: { model: StepUpModel | undefined; onSubmit?: (code: string) => void; onClose?: () => void }) {
  const t = usePortalT()
  if (!model) return null
  return (
    <StepUpModal
      open={model.open}
      title={t('stepUp.title')}
      sentence={t(model.sentence)}
      busy={model.busy}
      error={model.problem ? t(model.problem) : null}
      confirmLabel={t('stepUp.confirm')}
      onSubmit={(code) => onSubmit?.(code)}
      onClose={() => onClose?.()}
    />
  )
}
