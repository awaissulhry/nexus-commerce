'use client'

import { Eye, EyeOff } from 'lucide-react'
import { PHONE_TOUCH_CLASS } from '@nexus/ui/patterns'
import { Button, Pill } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { DESIGNERS_NS, say, seenWords, type Phrase, type SeenItem } from '../model'
import '../../../shared/account/account.css'
import '../designers.css'

/**
 * N22 (owner round 2026-12-17, session 6; the design's pictures n22-order-pc, n22-order-pc-shared) — the order fact "Designers see":
 * "Nothing private", or each thing shared with since when and by whom. The brand's Admin has "Stop sharing" beside a thing shared on this
 * order and "Share on this order…" while there is more to share; everyone else reads the words. It is the order page's own fact row
 * (`fw-plk-fact`, orders/view/sections.css), under "For your customer".
 */

export interface DesignersSeeModel {
  /** What the designers see on this order; empty: nothing private. */
  readonly items: readonly SeenItem[]
  /** The brand's Admin: the buttons are drawn. */
  readonly mayManage: boolean
  /** One of the three is not shared always: the window has something to offer. */
  readonly more: boolean
  /** Why the buttons wait, or null. */
  readonly held: Phrase | null
  /** The last refusal (a key), or null. */
  readonly failed: string | null
  /** The last outcome, said once to a screen reader (a key), or null. */
  readonly said: string | null
}

export interface DesignersSeeActions {
  readonly onShare: () => void
  readonly onStop: (item: SeenItem) => void
}

export function DesignersSeeFact({ model, actions }: { readonly model: DesignersSeeModel; readonly actions?: DesignersSeeActions }) {
  const t = useT(DESIGNERS_NS)
  const locale = useLocale()
  const held = say(t, model.held)
  const share =
    model.mayManage && model.more ? (
      <Button variant="link" size="sm" heldReason={held} onClick={() => actions?.onShare()}>
        {t('fact.share')}
      </Button>
    ) : null
  return (
    <div className={`fw-plk-fact ${PHONE_TOUCH_CLASS}`}>
      <div className="fw-plk-fact-k">{t('fact.label')}</div>
      <div className="fw-plk-fact-v">
        <div className="fw-dsee-fact">
          {model.items.length === 0 ? (
            <span className="fw-dsee-line">
              <Pill tone="neutral">
                <EyeOff size={12} aria-hidden />
                <span>{t('fact.nothing')}</span>
              </Pill>
              {share}
            </span>
          ) : (
            <>
              {model.items.map((item) => (
                <span key={item.what} className="fw-dsee-line">
                  <Pill tone="info">
                    <Eye size={12} aria-hidden />
                    <span>{t(`what.${item.what}`)}</span>
                  </Pill>
                  <span className="fw-pacc-muted">{seenWords(item, t, (iso) => formatDate(iso, { locale }))}</span>
                  {model.mayManage && !item.always ? (
                    <Button variant="link" size="sm" heldReason={held} aria-label={t('fact.stopOf', { what: t(`what.${item.what}`) })} onClick={() => actions?.onStop(item)}>
                      {t('fact.stop')}
                    </Button>
                  ) : null}
                </span>
              ))}
              {share}
            </>
          )}
          {model.failed ? (
            <span className="fw-pacc-muted" role="alert">
              {t(model.failed)}
            </span>
          ) : null}
          <span className="nds-vh" role="status">
            {model.said ? t(model.said) : null}
          </span>
        </div>
      </div>
    </div>
  )
}
