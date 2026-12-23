'use client'

import { useMemo } from 'react'
import NextLink from 'next/link'
import { Check } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { brandingAttrs, checkBranding, type BrandingCheck } from '@nexus/ui/tokens/branding'
import '@nexus/ui/styles/branding.css'
import { useLocale, useT } from '../../lib/i18n/provider'
import type { BoxAct } from '../../lib/box-receipt/api'
import { useKeptFocus } from '../../lib/box-receipt/keep-focus'
import { BOX_NS, boxWords, failureWords, heldWords, receivedSentence, rowAct, toComeWords } from '../../lib/box-receipt/model'
import { BoxContents } from '../../lib/box-receipt/view/BoxContents'
import type { ReadPictures } from '../../lib/record-picture/cache'
import { RecordPicture } from '../../lib/record-picture/view/RecordPicture'
import { boxOf, endsDelivery, type BoxPageModel } from '../model'
import '../box.css'

/**
 * `/box/<code>` — what the QR on a box opens (Design 2, the phone page): which box of which shipment, what is in it by order, product
 * and size, and at the bottom of the phone the ONE button ("Received" at the factory, "It is here" for the customer, as on a package). Then the green head says when and by whom, the foot which
 * boxes are still to come, and "Undo"; marked by the scan itself, the foot says that too. No price, no other customer.
 */
export function BoxPageView({ model, pictures = null, onAct }: { model: BoxPageModel; /** The portal's batch read of pictures. */ pictures?: ReadPictures | null; onAct?: (act: BoxAct) => void }) {
  const words = useT(BOX_NS)
  const t = useMemo(() => boxWords(words, model.door), [words, model.door])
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
    <main id="main-content" className={`fw-boxpage${door === 'portal' ? ' is-portal' : ''}`} ref={kept.root} {...(model.brand ? brandingAttrs(model.brand) : {})}>
      {model.brand ? <Brand brand={checkBranding(model.brand)} /> : null}
      <header className={`fw-boxpage-head${box.received ? ' is-received' : ''}`} aria-live="polite">
        <h1 tabIndex={-1} data-box-result="">
          {box.received ? <Check size={24} aria-hidden /> : null}
          {box.received ? t('page.received', { seq: box.seq }) : t('page.title', { seq: box.seq, count: boxes.boxes.length })}
        </h1>
        <p>{box.received ? receivedSentence(box.received, door, locale, t, model.timeZone) : t('page.shipment', { number: model.number, state: t(`state.${boxes.state}`) })}</p>
      </header>
      <div className="fw-boxpage-body">
        <div className="fw-boxpage-what">
          {model.orderId ? (
            // The picture is the order's, not of what lies in this box: it says so.
            <figure className="fw-boxpage-picture">
              <RecordPicture source="customerOrder" recordId={model.orderId} number={box.contents[0]?.order ?? model.number} size="lineLarge" read={pictures} />
              <figcaption>{t('page.picture')}</figcaption>
            </figure>
          ) : null}
          <p className="fw-boxpage-count">
            <b>{box.pieces}</b> {t('page.inside', { count: box.pieces })}
          </p>
        </div>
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
        {act?.kind === 'receive' && endsDelivery(model) && boxes.boxes.length > 1 ? <p>{t('page.last')}</p> : null}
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

/** Whose portal it is: the logo says the name; without one its first letter and the name. The dark logo is a second image (`.dark`). */
function Brand({ brand }: { brand: BrandingCheck }) {
  const { name, logoUrl, logoDarkUrl } = brand
  const split = Boolean(logoDarkUrl && logoDarkUrl !== logoUrl)
  return (
    <div className="fw-boxpage-brand">
      {logoUrl ? (
        <>
          <img className={split ? 'for-light' : undefined} src={logoUrl} alt={name} />
          {split ? <img className="for-dark" src={logoDarkUrl} alt={name} /> : null}
        </>
      ) : (
        <>
          <span aria-hidden>{name.charAt(0).toLocaleUpperCase()}</span>
          <b>{name}</b>
        </>
      )}
    </div>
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
