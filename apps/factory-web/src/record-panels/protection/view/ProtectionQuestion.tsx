'use client'

import type { ReactNode } from 'react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../lib/i18n/provider'
import { SAY_PROTECTION_NS } from '../model'
import './protection.css'

export interface ProtectionQuestionModel {
  /** This reader may answer; else the line says who does. */
  readonly may: boolean
  readonly busy: boolean
  readonly problem: string | null
  /** The page asks the question itself: only the two answers are drawn. */
  readonly asked?: boolean
}

/** The question with its two answers, on the page that stopped for it. View only. */
export function ProtectionQuestion({ model, onSay }: { readonly model: ProtectionQuestionModel; readonly onSay?: (protects: boolean) => void }): ReactNode {
  const t = useT(SAY_PROTECTION_NS)
  const held = model.busy ? t('busy') : null
  if (!model.may) return <span className="fw-prot-why">{t('who')}</span>
  return (
    <span className="fw-prot" role="group" aria-label={t('ask')}>
      {model.asked ? null : <b>{t('ask')}</b>}
      <span className="fw-prot-acts">
        <Button size="sm" heldReason={held} onClick={() => onSay?.(true)}>
          {t('yes')}
        </Button>
        <Button size="sm" heldReason={held} onClick={() => onSay?.(false)}>
          {t('no')}
        </Button>
      </span>
      <span className="fw-prot-why">{t('hint')}</span>
      {model.problem ? (
        <span className="fw-prot-bad" role="alert">
          {model.problem}
        </span>
      ) : null}
    </span>
  )
}
