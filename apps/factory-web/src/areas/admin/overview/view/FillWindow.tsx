'use client'

import { Fragment, useState, type ReactNode } from 'react'
import { CheckCheck } from 'lucide-react'
import { usualPlaceName } from '@nexus/factory-domain/inventory/locations/usual'
import { WORK_CENTRE_OF_KIND } from '@nexus/factory-domain/production/departments/ready'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { FillBody } from '../api'
import { badEnds, badStarts, callWords, emptyBody, fillBodyOf, firstDraft, lookOfReady, nothingToFill, partsOf, startKey, whichHour, type FillPlan, type PlanPart } from '../fill'

/**
 * "Fill in the usual things": the list before the press. Every part that has something to make, ticked, with what exactly will be made; a
 * part may be left out. An invoice and a delivery-note series show their first number, because it is fixed after the first paper; empty =
 * this series is not made now. Nothing that is there already is touched, except a SAFETY call that is switched off: the window says so. Opened by its address when
 * nothing is left (`nothing`), it says that, and has one button. Draws the plan; fetches nothing.
 */
export function FillWindow({ plan, nothing, busy, problem, onClose, onFill }: { plan: FillPlan; nothing: 'allThere' | 'notYours'; busy: boolean; problem: string | null; onClose: () => void; onFill: (body: FillBody) => void }) {
  const t = useT('factory-setup')
  const ta = useT('admin')
  const td = useT('admin-documents')
  const locale = useLocale()
  const [draft, setDraft] = useState(() => firstDraft(plan))
  const bad = badStarts(draft)
  const badTimes = badEnds(draft)
  const endsProblem = (typed: string) => {
    const which = whichHour(typed)
    return which ? t('fill.endsWhich', { ...which }) : t('fill.endsBad')
  }
  const body = fillBodyOf(plan, draft)
  const held = busy ? ta('common.saving') : bad.length > 0 ? t('fill.startBad') : badTimes.length > 0 ? endsProblem(draft.ends[badTimes[0]!] ?? '') : emptyBody(body) ? t('fill.nothing') : null
  const on = (part: PlanPart) => !draft.off.includes(part)
  const toggle = (part: PlanPart) => setDraft((current) => ({ ...current, off: current.off.includes(part) ? current.off.filter((each) => each !== part) : [...current.off, part] }))
  const list = (words: readonly string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(words)

  const inside: Readonly<Record<PlanPart, () => ReactNode>> = {
    addresses: () => (
      <>
        {plan.addresses.map((site) => (
          <p key={site.siteId}>{t('fill.addressAt', { name: site.name, address: site.address })}</p>
        ))}
        <p className="fw-setup-note">{t('fill.addresses')}</p>
      </>
    ),
    numbers: () => (
      <>
        {plan.numbers.map((company) => (
          <div key={company.companyId} className="fw-setup-numbers">
            <p>
              {plan.numbers.length > 1 && <strong>{company.name}: </strong>}
              {list(company.missing.map((row) => td(`docs.kind.${row.kind}`)))}.
            </p>
            {on('numbers') && company.missing.some((row) => row.fiscal) && (
              <>
                <div className="fw-setup-starts">
                  {company.missing
                    .filter((row) => row.fiscal)
                    .map((row) => {
                      const key = startKey(company.companyId, row.kind)
                      return (
                        <Field key={key} label={t('fill.start', { paper: td(`docs.kind.${row.kind}`) })} error={bad.includes(key) ? t('fill.startBad') : undefined}>
                          <Input inputMode="numeric" value={draft.starts[key] ?? ''} disabled={busy} onChange={(event) => setDraft((current) => ({ ...current, starts: { ...current.starts, [key]: event.target.value } }))} />
                        </Field>
                      )
                    })}
                </div>
                <p className="fw-setup-note">{t('fill.startHint')}</p>
              </>
            )}
          </div>
        ))}
      </>
    ),
    sizes: () => <p>{t('fill.sizes', { names: list(plan.sizes.map((scale) => t(`size.${scale.code}`))) })}</p>,
    departments: () => (
      <>
        <p>{list(plan.departments.map((entry) => lookOfReady(entry, locale).shortName))}.</p>
        <p className="fw-setup-note">{t('fill.departments')}</p>
      </>
    ),
    centres: () => <p>{t('fill.centres', { names: list(plan.centres.map((row) => t('fill.centreAt', { name: row.name ?? centreName(row.kind), site: row.siteCode }))) })}</p>,
    stations: () => <p>{t('fill.stations', { names: list(plan.stations.map((row) => t('fill.centreAt', { name: row.name, site: row.siteCode }))) })}</p>,
    baskets: () => (
      <>
        <p>{list(plan.baskets.map((site) => site.name))}.</p>
        <p className="fw-setup-note">{t('fill.baskets')}</p>
      </>
    ),
    places: () => (
      <>
        {plan.places.map((site) => (
          <p key={site.siteId}>{t('fill.placesAt', { name: site.name, places: list(site.missing.map((place) => usualPlaceName(place, locale))) })}.</p>
        ))}
        <p className="fw-setup-note">{t('fill.places')}</p>
      </>
    ),
    morningRun: () => (
      <>
        <p>{list(plan.morningRun.map((site) => site.name))}.</p>
        <p className="fw-setup-note">{t('fill.morningRun', { time: plan.morningRun[0]!.at })}</p>
      </>
    ),
    helpCalls: () => (
      <>
        {plan.helpCalls.map((site) => (
          <Fragment key={site.siteId}>
            {site.missing.length > 0 && <p>{t('fill.helpCallsAt', { name: site.name, calls: list(site.missing.map((call) => callWords(call, locale))) })}.</p>}
            {site.safetyOff && <p>{t('fill.safetyOff', { name: site.name })}</p>}
          </Fragment>
        ))}
        <p className="fw-setup-note">{t('fill.helpCalls')}</p>
      </>
    ),
    shiftEnds: () => (
      <>
        {on('shiftEnds') && (
          <div className="fw-setup-starts">
            {plan.shiftEnds.map((site) => (
              <Field key={site.siteId} label={t('fill.endsAt', { name: site.name })} error={badTimes.includes(site.siteId) ? endsProblem(draft.ends[site.siteId] ?? '') : undefined}>
                <Input value={draft.ends[site.siteId] ?? ''} disabled={busy} onChange={(event) => setDraft((current) => ({ ...current, ends: { ...current.ends, [site.siteId]: event.target.value } }))} />
              </Field>
            ))}
          </div>
        )}
        <p className="fw-setup-note">{t('fill.shiftEnds')}</p>
      </>
    ),
    machines: () => <p>{t('fill.machines', { count: plan.machines })}</p>,
    cartons: () => (
      <>
        {plan.cartons.map((company) => (
          <p key={company.companyId}>
            {plan.cartons.length > 1 && <strong>{company.name}: </strong>}
            {list(company.missing.map((box) => t('fill.cartonOf', { name: box.name, size: [box.lengthCm, box.widthCm, box.heightCm].join(' × '), weight: box.maxWeightKg })))}.
          </p>
        ))}
        <p className="fw-setup-note">{t('fill.cartons')}</p>
      </>
    ),
  }

  if (nothingToFill(plan))
    return (
      <Modal open onClose={onClose} icon={CheckCheck} tone="blue" title={t('fill.title')} footer={<Button onClick={onClose}>{ta('common.close')}</Button>}>
        <div className="fw-adm-modal-body">
          <p>{t(`fill.${nothing}`)}</p>
        </div>
      </Modal>
    )
  return (
    <Modal
      open
      onClose={onClose}
      icon={CheckCheck}
      tone="blue"
      title={t('fill.title')}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose}>{ta('common.cancel')}</Button>
          <Button variant="primary" heldReason={held} onClick={() => onFill(body)}>
            {t('fill.go')}
          </Button>
        </>
      }
    >
      <div className="fw-adm-modal-body">
        {problem && <Banner tone="danger" title={ta(problem)} />}
        <p className="fw-adm-intro">{t('fill.intro')}</p>
        <ul className="fw-setup-parts">
          {partsOf(plan).map((part) => (
            <li key={part}>
              <Checkbox checked={on(part)} disabled={busy} onChange={() => toggle(part)} label={<strong>{t(`fill.part.${part}`)}</strong>} />
              <div className="fw-setup-part-body">{inside[part]()}</div>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  )
}

/** The name a work centre of this kind is made with by a server of before, which names none. */
const centreName = (kind: string): string => (kind in WORK_CENTRE_OF_KIND ? WORK_CENTRE_OF_KIND[kind as keyof typeof WORK_CENTRE_OF_KIND].name : kind)
