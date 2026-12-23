'use client'

import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'

/** The side of the page: its head, what is looked at (it scrolls on its own), and the foot with the one button, which never leaves the screen. */
export function PanelFrame({ title, line, action, foot, onClose, children }: { readonly title: ReactNode; readonly line?: ReactNode; readonly action?: ReactNode; readonly foot?: ReactNode; readonly onClose?: () => void; readonly children?: ReactNode }) {
  const t = useT('finance-desk')
  return (
    <section className="fw-ivd-side" aria-label={typeof title === 'string' ? title : t('side.title')}>
      <header className="fw-ivd-side-head">
        <span className="fw-ivd-back">
          <Button size="sm" variant="quiet" onClick={onClose}>
            <ArrowLeft size={14} aria-hidden /> {t('side.back')}
          </Button>
        </span>
        <span className="fw-ivd-what">
          <h2>{title}</h2>
          {line && <span className="fw-fin-hint">{line}</span>}
        </span>
        {action}
      </header>
      <div className="fw-ivd-side-body">{children}</div>
      {foot && <footer className="fw-ivd-side-foot">{foot}</footer>}
    </section>
  )
}
