'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { BadgeQr } from './BadgeQr'
import type { BadgePaper } from '../api'
import { NS, paperLocale } from '../model'
import { PAPER_WORDS } from '../paper-words'

/**
 * The badges on paper, over the whole page: one card for each person with the code that signs in. The code is on this screen and on the
 * paper only: once closed it is gone, so closing asks whether the sheet was printed. No PIN stands here: the worker chooses it.
 */
export function BadgePapers({ papers, locale, signs, onClose }: { readonly papers: readonly BadgePaper[]; readonly locale: string; readonly signs: readonly string[]; readonly onClose: () => void }) {
  const t = useT(NS)
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const [printed, setPrinted] = useState(false)
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    const element = document.createElement('div')
    element.className = 'fw-evp-root'
    document.body.append(element)
    document.body.classList.add('fw-evp-open')
    setRoot(element)
    return () => {
      document.body.classList.remove('fw-evp-open')
      element.remove()
    }
  }, [])
  const leave = () => (printed || asked || papers.every((paper) => paper.code === null) ? onClose() : setAsked(true))
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      leave()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  if (!root) return null
  const lang = paperLocale(locale)
  const words = PAPER_WORDS[lang]
  const good = papers.filter((paper) => paper.code !== null)
  return createPortal(
    <section className="fw-evp" role="dialog" aria-modal="true" aria-label={t('papers.title', { count: papers.length })}>
      <header className="fw-evp-bar">
        <strong>{t('papers.title', { count: papers.length })}</strong>
        <span className="fw-ev-hint">{t('papers.hint')}</span>
        <Button
          variant="primary"
          autoFocus
          onClick={() => {
            window.print()
            setPrinted(true)
          }}
          heldReason={good.length > 0 ? null : t('papers.gone')}
        >
          <Printer size={14} aria-hidden /> {t('papers.print')}
        </Button>
        <Button onClick={leave}>
          <X size={14} aria-hidden /> {t(printed ? 'papers.done' : asked ? 'papers.closeAnyway' : 'close')}
        </Button>
      </header>
      {asked && !printed ? <Banner tone="warning" title={t('papers.notPrinted')} /> : null}
      {good.length < papers.length ? <Banner tone="warning" title={t('papers.gone')} /> : null}
      <div className="fw-evp-sheet" lang={lang} dir={lang === 'ur' ? 'rtl' : 'ltr'}>
        {good.map((paper) => (
          <article key={paper.workerId} className="fw-evp-card">
            <strong className="fw-evp-name" dir="auto">
              {paper.name}
            </strong>
            <span dir="auto">{paper.place}</span>
            <span className="fw-evp-qr">
              <BadgeQr value={paper.code!} label={t('papers.qr', { name: paper.name })} />
            </span>
            <span className="fw-evp-code" dir="ltr">
              {paper.printed}
            </span>
            <span>{words.badge}</span>
            <span>{signs.includes(paper.workerId) ? words.pinOfOffice : words.pin}</span>
          </article>
        ))}
      </div>
    </section>,
    root,
  )
}
