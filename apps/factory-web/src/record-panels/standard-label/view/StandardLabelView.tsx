'use client'

import Link from 'next/link'
import { Tag } from 'lucide-react'
import { Button, Spinner } from '@nexus/ui/primitives'
import { useT } from '../../../lib/i18n/provider'
import { STANDARD_LABEL_NS } from '../model'
import './standard-label.css'

export interface StandardLabelModel {
  /** This reader keeps the labels; else the line says who does. */
  readonly may: boolean
  readonly busy: boolean
  /** Why it could not be made (`problem.<key>`); empty: not tried, or made. */
  readonly problems: readonly string[]
  /** The label's own page, where it is finished by hand. */
  readonly href: string
}

/** The one button, and what is still missing after a press that could not make the label. View only. */
export function StandardLabelView({ model, onMake }: { readonly model: StandardLabelModel; readonly onMake: () => void }) {
  const t = useT(STANDARD_LABEL_NS)
  if (!model.may) return <span className="fw-stdlabel-why">{t('who')}</span>
  return (
    <span className="fw-stdlabel">
      <Button size="sm" heldReason={model.busy ? t('busy') : null} onClick={onMake}>
        {model.busy ? <Spinner size={14} /> : <Tag size={14} aria-hidden />} {t('act')}
      </Button>
      {model.problems.length > 0 ? (
        <span role="alert" className="fw-stdlabel-why">
          {[t('problem.intro'), ...model.problems.map((key) => t(`problem.${key}`))].join(' ')}{' '}
          <Link className="fw-q-link" href={model.href}>
            {t('open')}
          </Link>
        </span>
      ) : null}
    </span>
  )
}
