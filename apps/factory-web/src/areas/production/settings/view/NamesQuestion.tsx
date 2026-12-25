import Link from 'next/link'
import { CircleCheck } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { PointPage, readyListHref } from '../../../../lib/one-card/PointPage'
import type { RulesDetail } from '../api'

/**
 * "Names on the floor", the point of "Get the factory ready" on a page of its own: the simple answer first, one press and nothing to sign for it
 * (the station only, no names); names as the second way, with what the law asks for them before. The answer is the site's floor rule of the page
 * "Floor rules & codes": the same press, the same law. Draws.
 */
export function NamesQuestion({ prefix, detail, may, busy, onStation, onNames }: { readonly prefix: string; readonly detail: RulesDetail; readonly may: boolean; readonly busy: boolean; readonly onStation?: () => void; readonly onNames?: () => void }) {
  const t = useT('floor-rules')
  const { rules, affected, inItaly, site } = detail
  const station = rules.scanSubject === 'STATION'
  const answered = station || rules.legalBasis !== null
  const held = busy ? t('fr.busy') : may ? null : t('fr.viewOnly')
  // Said before the answer and after it: such a device reports no work here until it has its station.
  const bare =
    affected.devicesWithoutStation > 0 ? (
      <p className="fw-point-page-quiet">
        {t('fr.impact.devices', { count: affected.devicesWithoutStation })} <Link href={`${prefix}/admin/devices`}>{t('fr.names.toDevices')}</Link>
      </p>
    ) : null
  return (
    <PointPage prefix={prefix} title={t('fr.names.title')} line={t('fr.names.line', { site: site.name })}>
      {answered ? (
        <>
          <Banner tone="success" icon={<CircleCheck size={16} aria-hidden />} title={t(station ? 'fr.names.isStation' : 'fr.names.isNames')} />
          {station ? <p className="fw-point-page-quiet">{t('fr.names.station.body')}</p> : null}
          {station ? bare : null}
          <div className="fw-point-page-acts">
            <Button variant="primary" asChild>
              <Link href={readyListHref(prefix)}>{t('fr.names.back')}</Link>
            </Button>
            {may ? <Button onClick={onNames}>{t('fr.names.change')}</Button> : null}
          </div>
        </>
      ) : (
        <>
          <div className="fw-point-page-way is-first">
            <h2 className="fw-point-page-step-name">{t('fr.names.station.title')}</h2>
            <p className="fw-point-page-quiet">{t('fr.names.station.body')}</p>
            <p className="fw-point-page-quiet">{t('fr.names.station.same')}</p>
            {bare}
            <Button variant="primary" heldReason={held} onClick={onStation}>
              {t('fr.names.station.press')}
            </Button>
          </div>
          <div className="fw-point-page-way">
            <h2 className="fw-point-page-step-name">{t('fr.names.names.title')}</h2>
            <p className="fw-point-page-quiet">{t(inItaly ? 'fr.names.names.body' : 'fr.names.names.bodyLetter')}</p>
            <Button heldReason={held} onClick={onNames}>
              {t(inItaly ? 'fr.names.names.press' : 'fr.names.names.pressLetter')}
            </Button>
          </div>
        </>
      )}
      <p className="fw-point-page-quiet">{t('fr.names.either')}</p>
    </PointPage>
  )
}
