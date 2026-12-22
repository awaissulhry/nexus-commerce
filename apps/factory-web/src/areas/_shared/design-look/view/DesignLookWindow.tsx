'use client'

import { Image as ImageIcon, Send } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { DESIGNER_CONTACT_NS } from '../../../../lib/designer-contact/model'
import { StoreImage } from '../../../../lib/store-address/StoreImage'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import '../design-look.css'

/**
 * "Look and send…": the ONE way a design goes to a customer. The window shows the very file the customer is asked about, and its act says who
 * gets it. No page sends a design without this look.
 */
export interface DesignLookModel {
  readonly open: boolean
  /** The customer's short name. */
  readonly customer: string
  /** The order as its page names it. */
  readonly order: string
  /** The file's address: undefined while it is read, null when there is none to show. */
  readonly src: string | null | undefined
  readonly busy: boolean
  readonly problem: string | null
}

export function DesignLookWindow({ model, onSend, onClose }: { readonly model: DesignLookModel; readonly onSend: () => void; readonly onClose: () => void }) {
  const t = useT(DESIGNER_CONTACT_NS)
  const words = { customer: model.customer }
  return (
    <WindowShell
      open={model.open}
      onClose={onClose}
      icon={ImageIcon}
      tone="pink"
      size="lg"
      title={t('look.title', words)}
      subtitle={model.order}
      act={{ words: t('look.send', words), icon: <Send size={14} aria-hidden />, onAct: onSend, held: model.src === undefined ? t('look.reading') : model.src === null ? t('look.none') : null, busy: model.busy }}
    >
      <div className="fw-look-pic" aria-busy={model.src === undefined || undefined}>
        {model.src === undefined ? (
          <Skeleton height={320} />
        ) : model.src === null ? (
          <p className="fw-look-none">{t('look.none')}</p>
        ) : (
          <StoreImage
            src={model.src}
            alt={t('look.alt', words)}
            fallback={
              <a className="nds-btn" href={model.src} target="_blank" rel="noreferrer">
                {t('look.open')}
              </a>
            }
          />
        )}
      </div>
      <p className="fw-look-says">{t('look.says', words)}</p>
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}
    </WindowShell>
  )
}
