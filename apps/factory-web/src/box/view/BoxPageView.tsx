'use client'

import NextLink from 'next/link'
import { Check } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../lib/i18n/provider'
import type { BoxAct } from '../../lib/box-receipt/api'
import { useKeptFocus } from '../../lib/box-receipt/keep-focus'
import { BOX_NS, failureWords, heldWords, receivedSentence, rowAct, toComeWords } from '../../lib/box-receipt/model'
import { BoxContents } from '../../lib/box-receipt/view/BoxContents'
import { boxOf, type BoxPageModel } from '../model'
import '../box.css'

/**
 * `/box/<code>` — what the QR on a box opens (Design 2, the phone page): which box of which shipment, what is in it by order, product
 * and size, and at the bottom of the phone the ONE button "Received". Received: the green head says when and by whom, the foot which
 * boxes are still to come, and "Undo"; marked by the scan itself, the foot says that too. No price, no other customer.
 */
export function BoxPageView({ model, onAct }: { model: BoxPageModel; onAct?: (act: BoxAct) => void }) {
  const t = useT(BOX_NS)
  const locale = useLocale()
  const kept = useKeptFocus<HTMLElement>(model.busy)
  const box = boxOf(model)
  if (!box) return <BoxNotFoundView customer={model.door === 'portal'} />
  const { boxes, door } = model
  const act = rowAct(boxes, box)
  const why = heldWords(boxes, door, t)
  const saving = model.busy !== null ? t('saving') : null
  const press = (what: BoxAct) => {
    kept.pressed(box.parcelId)
    onAct?.(what)
  }
  return (
    <main id="main-content" className="fw-boxpage" ref={kept.root}>
      <header className={`fw-boxpage-head${box.received ? ' is-received' : ''}`} aria-live="polite">
        <h1 tabIndex={-1} data-box-result="">
          {box.received ? <Check size={24} aria-hidden /> : null}
          {box.received ? t('page.received', { seq: box.seq }) : t('page.title', { seq: box.seq, count: boxes.boxes.length })}
        </h1>
        <p>{box.received ? receivedSentence(box.received, door, locale, t) : t('page.shipment', { number: model.number, state: t(`state.${boxes.state}`) })}</p>
      </header>
      <div className="fw-boxpage-body">
        <p className="fw-boxpage-count">
          <b>{box.pieces}</b> {t('page.inside', { count: box.pieces })}
        </p>
        <BoxContents box={box} piecesWord={t('piecesWord')} />
        {model.alsoIn.length > 0 ? (
          <p className="fw-boxpage-also">
            {t('page.alsoIn')}{' '}
            {model.alsoIn.map((company) => (
              <NextLink key={company.href} href={company.href} prefetch={false}>
                {company.name}
              </NextLink>
            ))}
          </p>
        ) : null}
      </div>
      <footer className="fw-boxpage-foot">
        {model.failure ? <Banner tone="danger" title={failureWords(model.failure, door, t)} /> : null}
        {box.received ? <p>{[model.byScan ? t('page.byScan') : null, toComeWords(boxes, locale, t)].filter(Boolean).join(' ')}</p> : null}
        {why ? <p>{why}</p> : null}
        {act ? (
          <Button className="fw-boxpage-act" size="lg" touch variant={act.kind === 'undo' ? 'secondary' : 'primary'} heldReason={saving} data-box-act={box.parcelId} onClick={() => press(act)}>
            {saving ?? t(act.kind === 'undo' ? 'undo' : 'receive')}
          </Button>
        ) : null}
        <NextLink className="fw-boxpage-link" href={model.shipmentHref} prefetch={false}>
          {t('page.whole')}
        </NextLink>
      </footer>
    </main>
  )
}

/** A wrong code, a box of somebody else and, for a customer, a box that has not left yet: the same words, so nobody learns which. */
export function BoxNotFoundView({ customer = false }: { customer?: boolean }) {
  const t = useT(BOX_NS)
  return (
    <main id="main-content" className="fw-boxpage is-plain">
      <h1>{t('notFound.title')}</h1>
      <p>{t('notFound.text')}</p>
      {customer ? <p>{t('notFound.notLeft')}</p> : null}
    </main>
  )
}

/**
 * Signed out, on a device that knows neither door (or both): which one. `portalHref` null: nothing here names the portal, so no button
 * leads to it — the invitation e-mail has its address.
 */
export function BoxSignInView({ portalHref, officeHref }: { portalHref: string | null; officeHref: string }) {
  const t = useT(BOX_NS)
  return (
    <main id="main-content" className="fw-boxpage is-plain">
      <h1>{t('signIn.title')}</h1>
      <p>{t('signIn.text')}</p>
      {portalHref ? (
        <Button asChild className="fw-boxpage-act" size="lg" touch variant="primary">
          <a href={portalHref}>{t('signIn.portal')}</a>
        </Button>
      ) : (
        <div className="fw-boxpage-way">
          <h2>{t('signIn.portal')}</h2>
          <p>{t('signIn.portalMail')}</p>
        </div>
      )}
      <Button asChild className="fw-boxpage-act" size="lg" touch>
        <a href={officeHref}>{t('signIn.office')}</a>
      </Button>
    </main>
  )
}

/** The API did not answer. */
export function BoxUnavailableView({ onRetry }: { onRetry?: () => void }) {
  const t = useT(BOX_NS)
  return (
    <main id="main-content" className="fw-boxpage is-plain">
      <h1>{t('unavailable.title')}</h1>
      <p>{t('unavailable.text')}</p>
      <Button className="fw-boxpage-act" size="lg" touch onClick={onRetry}>
        {t('retry')}
      </Button>
    </main>
  )
}
