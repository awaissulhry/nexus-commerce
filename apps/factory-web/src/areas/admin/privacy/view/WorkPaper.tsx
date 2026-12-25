import Link from 'next/link'
import { CircleCheck, Printer } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Pill, Skeleton } from '@nexus/ui/primitives'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { PointPage, readyListHref } from '../../../../lib/one-card/PointPage'
import { draftDpiaOf, storeHeld, type PrivacyViewModel } from '../model'
import { DpiaDrop, DpiaForm, type PrivacyActions } from './PrivacyView'

/**
 * "Paper on work data", the point of "Get the factory ready" on a page of its own: what it is in one line, then print, sign, upload. It is the
 * impact assessment of the page "Privacy & notices": the same sample, the same draft, the same signed PDF and the same law. Draws.
 */
export function WorkPaper({ model, actions }: { readonly model: PrivacyViewModel; readonly actions?: PrivacyActions }) {
  const t = useT('privacy')
  const locale = useLocale()
  const list = model.dpia.value
  const stored = list?.stored ?? null
  const draft = draftDpiaOf(list)
  const uploaded = draft?.fileId != null
  const held = storeHeld(draft, model.dpiaForm, model.can, model.today)
  const day = (value: string | null) => (value ? formatDate(`${value}T12:00:00Z`, { locale }) : '—')
  const signs = model.can.manage && model.can.upload
  // Without the companies the paper is never asked for: a read of them that failed is said here too, with the same Try again.
  const problem = model.overview.problem ?? model.dpia.problem
  const whose = model.overview.value?.find((entry) => entry.company.id === model.companyId)?.company.name ?? null
  return (
    <PointPage prefix={model.prefix} title={t('pv.workPaper.title')} line={t('pv.workPaper.line')}>
      {whose === null ? null : <p className="fw-point-page-quiet">{t('pv.workPaper.of', { name: whose })}</p>}
      {problem ? (
        <Banner tone="danger" title={t(problem)} action={<Button size="sm" onClick={actions?.onRetry}>{t('pv.workPaper.again')}</Button>} />
      ) : list === null ? (
        <Skeleton height={160} />
      ) : stored ? (
        <>
          <Banner tone="success" icon={<CircleCheck size={16} aria-hidden />} title={t('pv.workPaper.here', { name: stored.signedByName ?? '—', date: day(stored.signedOn) })}>
            {t('pv.workPaper.review', { date: day(stored.reviewDueOn) })}
          </Banner>
          <Button variant="primary" asChild>
            <Link href={readyListHref(model.prefix)}>{t('pv.workPaper.back')}</Link>
          </Button>
        </>
      ) : (
        <>
          <ol className="fw-point-page-steps">
            <li className="fw-point-page-step">
              <h2 className="fw-point-page-step-name">{t('pv.workPaper.step1')}</h2>
              <p className="fw-point-page-quiet">{t('pv.workPaper.sample')}</p>
              <Button variant={uploaded ? 'secondary' : 'primary'} onClick={actions?.onPrintDpiaSample}>
                <Printer size={15} aria-hidden /> {t('pv.workPaper.print')}
              </Button>
            </li>
            <li className="fw-point-page-step">
              <h2 className="fw-point-page-step-name">{t('pv.workPaper.step2')}</h2>
              <p className="fw-point-page-quiet">{t('pv.workPaper.sign')}</p>
            </li>
            <li className="fw-point-page-step">
              <h2 className="fw-point-page-step-name">{t('pv.workPaper.step3')}</h2>
              {uploaded ? <Pill tone="success">{t('pv.workPaper.uploaded')}</Pill> : null}
              {signs ? <DpiaDrop busy={model.uploading} replace={uploaded} hint={uploaded ? undefined : t('pv.workPaper.drop')} onFile={(file) => actions?.onUploadDpia?.(file)} /> : <p className="fw-point-page-quiet">{t('pv.workPaper.notYours')}</p>}
              {uploaded ? <DpiaForm model={model} actions={actions} /> : null}
            </li>
          </ol>
          {model.dpiaProblem ? <Banner tone="danger" title={t(model.dpiaProblem.key, model.dpiaProblem.params)} /> : null}
          <div className="fw-point-page-acts">
            {uploaded ? (
              <Button variant="primary" onClick={actions?.onStoreDpia} heldReason={held ? t(held.key, held.params) : null}>
                {t('pv.workPaper.keep')}
              </Button>
            ) : null}
            <Button variant="quiet" asChild>
              <Link href={readyListHref(model.prefix)}>{t('pv.workPaper.later')}</Link>
            </Button>
          </div>
          <p className="fw-point-page-quiet">{t('pv.workPaper.until')}</p>
        </>
      )}
    </PointPage>
  )
}
