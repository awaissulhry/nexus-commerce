'use client'

import { Fragment, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { MapPin } from 'lucide-react'
import { Banner, Card, Field, KeyValue, Tabs, type TabItem } from '@nexus/ui/components'
import { Button, Input, Pill, Select, Skeleton, Tag, Toggle } from '@nexus/ui/primitives'
import { EditModeBar, Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { countryName } from '@nexus/factory-domain/documents/i18n'
import { isAbroadCompany, taxNumberName } from '@nexus/factory-domain/tax/abroad'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useTypedForm } from '../../../../lib/typed-cell/use-typed-form'
import type { Company, Site } from '../../shared/api'
import { adminHref, STATUS_TONE } from '../../shared/model'
import { ListFrame } from '../../../../list-frame/ListFrame'
import { dash, FrameState, ListKeysHelp, NoticeBanner, RecordProblem, StepUp } from '../../shared/view/parts'
import { WithMessages } from '../../../../record-panels/i18n'
// ---- B-TH-269: the company on RecordFrame (the band in the shell's row, the docked thread — notes only —, one notice) ----
import { RecordFrame } from '../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../lib/record-frame/RecordNotices'
import { chipClassOf } from '../../../_shared/record-frame/band-chip' // owr-b-6a: the band's chips in the design's flag look (owr-b-16)
import {
  addressLine,
  changedFields,
  companyDraft,
  companyProblems,
  draftAbroad,
  DEFAULT_FIELDS,
  issueKey,
  LEGAL_FIELDS,
  REGIMES,
  type CompanyDraft,
  type CompanyRecordModel,
  sameCompanyField,
} from '../model'
import { TimeZoneSelect } from './TimeZoneSelect'
import { companySiteColumns } from './columns'

export type { CompanyRecordModel } from '../model'

export interface CompanyRecordActions {
  /** Resolve true when saved. */
  onSave?: (before: CompanyDraft, after: CompanyDraft, fields: ReadonlyArray<keyof CompanyDraft>) => Promise<boolean>
  /** "Put it away…" and "Open it again" (companies.manage and sites.manage). */
  onPutAway?: () => void
  onOpenAgain?: () => void
  /** The answer to "another law makes its invoices from now on". */
  onCross?: (yes: boolean) => Promise<boolean>
  onStepUp?: (code: string) => void
  onStepUpClose?: () => void
  onNewSite?: () => void
  /** Enter on a site's row: open the Site record. */
  onOpen?: (href: string) => void
  onRetry?: () => void
  onDismissNotice?: () => void
}

/**
 * SCR-008 — the Company record (design 02 admin.org "Record: Company"), on RecordFrame (B-TH-269; the rule of picture 38, the tabs of
 * 08-tabs O-ADM-CO): the band in the shell's band row (‹ Companies, "<code> <legal name>", ONE state pill, the trade name and whether
 * it can issue invoices, New site — held with why —; the Thread button ⌘J, the frame's; ⋯ its Keyboard line), the docked thread
 * beside every tab (notes only: an admin record has no party, W03; Activity's tools in its "⋯", R-ACT) and the tabs 5 → 4: Legal &
 * tax (what every document and invoice prints, c.c. art. 2250; what SDI needs), its Sites, its Defaults, and Calendars (B-W2a-59:
 * working days and holidays, passed in as `calendars` — its own container —, shown with calendars.view). Forms save with the DS
 * EditModeBar (⌘S, Discard, Apply held with its reason); a person without companies.manage reads the data as text. Every banner in
 * the ONE notice of the body column. Fetches nothing (CompanyRecord.tsx reads the API).
 */
// B-TH-269: `thread` the docked thread (the office's OfficeRecordThread, or a design case's).
export function CompanyRecordView({ model, actions, thread, calendars, alone = null }: { model: CompanyRecordModel; actions?: CompanyRecordActions; thread?: ReactNode; calendars?: ReactNode; /** Whether one person alone may say yes to their own ask (lib/alone/AloneSetting). */ alone?: ReactNode }) {
  return (
    // AdminMessages' catalogues and, for the Calendars tab's label (B-W2a-59), the tab's own.
    <WithMessages namespaces={['admin', 'records', 'admin-calendars', 'new-company']}>
      <CompanyRecord model={model} actions={actions} thread={thread} calendars={calendars} alone={alone} />
    </WithMessages>
  )
}

function CompanyRecord({ model, actions, thread, calendars, alone }: { model: CompanyRecordModel; actions?: CompanyRecordActions; thread?: ReactNode; calendars?: ReactNode; alone?: ReactNode }) {
  const t = useT('admin')
  const tc = useT('admin-calendars')
  const tn = useT('new-company')
  const href = (path: string) => adminHref(model.prefix, path)
  const back = { href: href('/companies'), label: t('nav.companies') }
  const company = model.company
  const frame = { recordType: 'Company', personId: model.personId ?? null, threadLabel: t('record.dockLabel') }
  const backLink = <Link href={back.href}>{back.label}</Link>

  // Not found, no right, a failed read, loading: the band and its state inside the frame, no thread yet.
  if (!company) {
    return (
      // owr-b-6a (D12): the states before the read draw the same design band (no jump once the company is read).
      <RecordFrame {...frame} thread={null} band={{ back: backLink, title: model.problem ? t('nav.companies') : <Skeleton width={260} height={22} />, moreLabel: t('common.more'), design: true }}>
        {model.problem ? (
          <RecordProblem
            problem={model.problem}
            onRetry={actions?.onRetry}
            back={
              <Button size="sm" asChild>
                <Link href={back.href}>{t('record.backTo', { name: back.label })}</Link>
              </Button>
            }
          />
        ) : (
          <div className="fw-adm" aria-busy="true">
            <Skeleton height={28} width="60%" />
            <Skeleton height={220} />
          </div>
        )}
      </RecordFrame>
    )
  }

  const tabs: TabItem[] = [
    { id: 'legal', label: t('company.tab.legal') },
    { id: 'sites', label: t('company.tab.sites'), count: model.sites.items ? model.sites.items.length : null },
    { id: 'defaults', label: t('company.tab.defaults') },
    ...(model.can.viewCalendars ? [{ id: 'calendars', label: tc('acal.tab') }] : []),
  ].map((tab) => ({ ...tab, href: `${href(`/companies/${company.id}`)}?tab=${tab.id}` }))
  const archived = company.status === 'ARCHIVED'
  return (
    <>
      <RecordFrame
        {...frame}
        thread={thread ?? null}
        record={thread ? { type: 'Company', id: company.id } : undefined /* owr-b-6a (D12, R8): the page names its record — its conversation lives in the office chat panel, so the band draws no Chat */}
        band={{
          back: backLink,
          // owr-b-6a (plan § 3 D12; the band rule ui.js:164-168): ‹ Companies · the legal name · its code in plain words · ONE pill · the
          // chip (invoicing missing), outlined in its tone · New site · ⋯ (Put it away, the shell's Print INSIDE it, Keyboard).
          title: company.legalName,
          ref: company.code,
          status: <Pill tone={STATUS_TONE[company.status] ?? 'neutral'} className={chipClassOf(STATUS_TONE[company.status] ?? 'neutral')}>{t(`status.${company.status}`)}</Pill>,
          // owr-b-22b (B2/B3; brief owr-b-22): ONE status + ONE state flag, "n things missing" — only while invoicing waits on something
          // (B2: a flag only while true; "Ready to invoice" draws none: the Legal tab's invoicing card says "Ready to issue invoices", its
          // Readiness banner). The trade name (plain words, no flag) left the band: it is the Legal tab's "Trade name" (Identity card; the
          // form's field).
          ...(company.invoicing.ready ? {} : { meta: <Tag tone="warning" className={chipClassOf('warning')}>{t('org.invoicing.missing', { count: company.invoicing.issues.length })}</Tag> }),
          // owr-b-28 (28.1; look B-18; prototype v2.css:97 `.band .acts .btn.primary`): the ONE main is the primary.
          primary: model.can.viewSites ? (
            <Button size="sm" variant="primary" onClick={() => actions?.onNewSite?.()} heldReason={!model.can.manageSites ? t('held.needs', { right: t('right.sites_manage') }) : archived ? t('company.held.archived') : null}>
              {t('org.newSite')}
            </Button>
          ) : undefined,
          // The way out of a company: its own window says what still stands in it (../../new-company/PutAway).
          ...(model.can.manageCompanies && model.can.manageSites && !archived ? { more: [{ id: 'putAway', label: tn('away.cardGo'), tone: 'danger' as const, onSelect: () => actions?.onPutAway?.() }] } : {}),
          moreLabel: t('common.moreFor', { name: company.legalName }),
          design: true, // owr-b-6a
        }}
      >
        <div className="fw-adm">
          <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabs} active={model.tab} size="sm" overflow="scroll" />
          {/* B-TH-269: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
          <RecordNotices>
            {model.notice && <NoticeBanner notice={model.notice} onDismiss={actions?.onDismissNotice} />}
            {archived && (
              <Banner
                tone="info"
                title={t('company.archivedBanner')}
                action={
                  model.can.manageCompanies && model.can.manageSites ? (
                    <Button size="sm" onClick={() => actions?.onOpenAgain?.()}>
                      {tn('away.openAgain')}
                    </Button>
                  ) : undefined
                }
              />
            )}
            {!model.can.manageCompanies && !archived && <Banner tone="info" title={t('record.readOnly')} />}
          </RecordNotices>
          {model.tab === 'legal' && <LegalTab model={model} company={company} actions={actions} />}
          {model.tab === 'sites' && <SitesTab model={model} company={company} actions={actions} />}
          {model.tab === 'defaults' && <DefaultsTab model={model} company={company} actions={actions} />}
          {model.tab === 'defaults' && alone}
          {model.tab === 'calendars' && model.can.viewCalendars && calendars}
        </div>
      </RecordFrame>
      <CrossingConfirm model={model} company={company} actions={actions} />
      {model.stepUp && <StepUp model={model.stepUp} onSubmit={actions?.onStepUp} onClose={actions?.onStepUpClose} />}
    </>
  )
}

/** The form's draft over the company's record: what is typed and not saved stays when the record is read again (lib/typed-cell/form). */
function useDraft(model: CompanyRecordModel, company: Company, fields: ReadonlyArray<keyof CompanyDraft>, actions: CompanyRecordActions | undefined) {
  const t = useT('admin')
  const locale = useLocale()
  const read = useMemo(() => companyDraft(company), [company])
  const { draft, setDraft, save, discard } = useTypedForm<CompanyDraft>({
    read,
    seed: model.draft,
    of: company.id,
    same: sameCompanyField,
    named: (field, says) => [companyFieldLabel(t, field, draftAbroad(says), countryName(says.addressCountry, locale)), companyFieldWords(t, field, says)],
    onSave: (draft) => actions?.onSave?.(read, draft, fields),
  })
  return { read, draft: draft ?? read, setDraft, save, discard }
}

/** A field of the two forms by the name it has on the page. */
function companyFieldLabel(t: ReturnType<typeof useT>, field: keyof CompanyDraft, abroad: boolean, country: string): string {
  if (field === 'homeTaxRatePct') return t('company.abroad.homeRate', { country })
  if (field === 'reaNumber' && abroad) return t('company.abroad.register')
  return t(FIELD_WORDS[field])
}
const FIELD_WORDS: Readonly<Record<Exclude<keyof CompanyDraft, 'homeTaxRatePct'>, string>> = {
  legalName: 'org.field.legalName',
  tradeName: 'company.field.tradeName',
  vatNumber: 'org.field.vatNumber',
  fiscalCode: 'company.field.fiscalCode',
  regimeFiscale: 'company.field.regimeFiscale',
  reaOffice: 'company.field.reaOffice',
  reaNumber: 'company.field.reaNumber',
  shareCapital: 'company.field.shareCapital',
  soleShareholder: 'company.field.soleShareholder',
  inLiquidation: 'company.field.inLiquidation',
  line1: 'org.field.line1',
  line2: 'company.field.line2',
  postalCode: 'org.field.postalCode',
  city: 'org.field.city',
  province: 'org.field.province',
  addressCountry: 'org.field.country',
  pec: 'company.field.pec',
  sdiReceiverCode: 'company.field.sdi',
  documentFooter: 'company.field.footer',
  locale: 'company.field.locale',
  timezone: 'org.field.timezone',
  fiscalYearStartMonth: 'company.field.fiscalYear',
}
function companyFieldWords(t: ReturnType<typeof useT>, field: keyof CompanyDraft, says: CompanyDraft): string {
  const value = says[field]
  if (typeof value === 'boolean') return t(value ? 'common.yes' : 'common.no')
  if (field === 'locale') return t(`common.language.${value}`)
  if (field === 'fiscalYearStartMonth') return t(`common.month.${value}`)
  if (field === 'regimeFiscale') return value ? t(`company.regime.${value}`) : ''
  return value
}

function LegalTab({ model, company, actions }: { model: CompanyRecordModel; company: Company; actions?: CompanyRecordActions }) {
  const t = useT('admin')
  const locale = useLocale()
  const { read, draft, setDraft, save, discard } = useDraft(model, company, LEGAL_FIELDS, actions)
  const editable = model.can.manageCompanies && company.status === 'ACTIVE'
  const changed = changedFields(read, draft, LEGAL_FIELDS)
  const problems = { ...companyProblems(draft, read), ...(model.fieldProblems ?? {}) }
  const problemCount = LEGAL_FIELDS.filter((field) => problems[field]).length
  // What holds Save is marked, also in a field nobody touched (a street without its postal code): as soon as the typing is over, not at its first letter.
  const [typed, setTyped] = useState(false)
  const set = <K extends keyof CompanyDraft>(field: K, value: CompanyDraft[K]) => {
    if (changed.length === 0) setTyped(false)
    setDraft((current) => ({ ...current, [field]: value }))
  }
  const error = (field: keyof CompanyDraft) => (problems[field] && (changed.includes(field) || model.fieldProblems?.[field] || (typed && changed.length > 0)) ? t(problems[field]!) : undefined)
  const text = (field: keyof CompanyDraft, label: string, extra: { hint?: string; wide?: boolean; mono?: boolean; placeholder?: string; id?: string } = {}) => (
    <Field label={label} hint={extra.hint} error={error(field)} className={extra.wide ? 'fw-adm-form-wide' : undefined}>
      <Input id={extra.id ?? `company-${field}`} className={extra.mono ? 'fw-adm-code' : undefined} value={String(draft[field])} placeholder={extra.placeholder} onChange={(event) => set(field, event.target.value as never)} />
    </Field>
  )

  // Outside Italy the page asks what that country's invoice says: its own tax numbers, its register, the rate of a sale at home.
  const abroad = draftAbroad(draft)
  // Of Italy's own facts only what it already gave: so it can be emptied.
  const asked = (value: unknown) => !abroad || Boolean(value)
  const country = draft.addressCountry.trim().toUpperCase()
  const numbers = (['fiscalCode', 'vatNumber'] as const).map((field) => ({ field, label: taxNumberName(country, field, String(draft[field]), locale) }))
  // A country with one name for both: one field, and the second only where it holds something.
  const shownNumbers = numbers.filter((entry, index) => index === 0 || entry.label !== numbers[0]!.label || String(draft[entry.field]) !== '' || String(read[entry.field]) !== '')

  if (!editable) {
    if (abroad)
      return (
        <div className="fw-adm-stack">
          <Card header={t('company.legal.identity')} headingLevel={2} padded>
            <KeyValue
              columns={2}
              labelCase="sentence"
              items={[
                { label: t('org.field.legalName'), value: company.legalName },
                { label: t('company.field.tradeName'), value: dash(company.tradeName) },
                ...shownNumbers.map((entry) => ({ label: entry.label, value: dash(company[entry.field]) })),
                { label: t('company.abroad.register'), value: dash([company.reaOffice, company.reaNumber].filter(Boolean).join(' ')) },
                { label: t('company.field.address'), value: dash(addressLine(company.address)) },
                { label: t('company.abroad.homeRate', { country: countryName(country, locale) }), value: company.homeTaxRatePct ? `${company.homeTaxRatePct} %` : t('company.abroad.homeRateNone') },
              ]}
            />
            <Readiness company={company} />
          </Card>
          <Card header={t('company.legal.look')} headingLevel={2} padded>
            <KeyValue labelCase="sentence" items={[{ label: t('company.field.footer'), value: dash(company.documentFooter) }]} />
          </Card>
        </div>
      )
    return (
      <div className="fw-adm-stack">
        <Card header={t('company.legal.identity')} headingLevel={2} padded>
          <KeyValue
            columns={2}
            labelCase="sentence"
            items={[
              { label: t('org.field.legalName'), value: company.legalName },
              { label: t('company.field.tradeName'), value: dash(company.tradeName) },
              { label: t('org.field.vatNumber'), value: dash(company.vatNumber) },
              ...(asked(company.fiscalCode) ? [{ label: t('company.field.fiscalCode'), value: dash(company.fiscalCode) }] : []),
              ...(asked(company.regimeFiscale) ? [{ label: t('company.field.regimeFiscale'), value: company.regimeFiscale ? t(`company.regime.${company.regimeFiscale}`) : '—' }] : []),
              ...(asked(company.reaNumber) ? [{ label: t('company.field.rea'), value: company.reaOffice && company.reaNumber ? `${company.reaOffice} ${company.reaNumber}` : '—' }] : []),
              ...(asked(company.shareCapital) ? [{ label: t('company.field.shareCapital'), value: dash(company.shareCapital) }] : []),
              ...(asked(company.soleShareholder) ? [{ label: t('company.field.soleShareholder'), value: t(company.soleShareholder ? 'common.yes' : 'common.no') }] : []),
              ...(asked(company.inLiquidation) ? [{ label: t('company.field.inLiquidation'), value: t(company.inLiquidation ? 'common.yes' : 'common.no') }] : []),
              { label: t('company.field.address'), value: dash(addressLine(company.address)) },
            ]}
          />
        </Card>
        <Card header={t('company.legal.invoicing')} headingLevel={2} padded>
          <KeyValue
            columns={2}
            labelCase="sentence"
            items={[
              ...(asked(company.pec) ? [{ label: t('company.field.pec'), value: dash(company.pec) }] : []),
              ...(asked(company.sdiReceiverCode) ? [{ label: t('company.field.sdi'), value: dash(company.sdiReceiverCode) }] : []),
              { label: t('org.field.country'), value: company.country },
              { label: t('company.field.currency'), value: company.currency },
            ]}
          />
          <Readiness company={company} />
        </Card>
        <Card header={t('company.legal.look')} headingLevel={2} padded>
          <KeyValue labelCase="sentence" items={[{ label: t('company.field.footer'), value: dash(company.documentFooter) }]} />
        </Card>
      </div>
    )
  }

  return (
    <form
      className="fw-adm-stack"
      onSubmit={(event) => {
        event.preventDefault()
      }}
      onBlur={(event) => {
        if (!(event.relatedTarget as HTMLElement | null)?.matches('input, select, textarea')) setTyped(true)
      }}
    >
      <Card header={t('company.legal.identity')} description={abroad ? t('company.abroad.identityHint') : t('company.legal.identityHint')} headingLevel={2} padded>
        <div className="fw-adm-form">
          {text('legalName', t('org.field.legalName'), { wide: true })}
          {text('tradeName', t('company.field.tradeName'))}
          {abroad ? (
            shownNumbers.map((entry) => <Fragment key={entry.field}>{text(entry.field, entry.label)}</Fragment>)
          ) : (
            <>
              {text('vatNumber', t('org.field.vatNumber'), { placeholder: 'IT00000000000' })}
              {text('fiscalCode', t('company.field.fiscalCode'))}
            </>
          )}
          {abroad && text('reaNumber', t('company.abroad.register'), { hint: t('company.abroad.registerHint') })}
          {abroad && text('homeTaxRatePct', t('company.abroad.homeRate', { country: countryName(country, locale) }), { hint: t('company.abroad.homeRateHint'), placeholder: '18' })}
          {asked(company.regimeFiscale) && <Field label={t('company.field.regimeFiscale')} error={error('regimeFiscale')}>
            <Select id="company-regimeFiscale" value={draft.regimeFiscale} onChange={(event) => set('regimeFiscale', event.target.value)}>
              <option value="">{t('company.regime.none')}</option>
              {REGIMES.map((regime) => (
                <option key={regime} value={regime}>
                  {t(`company.regime.${regime}`)}
                </option>
              ))}
            </Select>
          </Field>}
          {asked(company.reaOffice) && text('reaOffice', t('company.field.reaOffice'), { placeholder: 'MI' })}
          {!abroad && text('reaNumber', t('company.field.reaNumber'))}
          {asked(company.shareCapital) && text('shareCapital', t('company.field.shareCapital'), { hint: t('company.field.shareCapitalHint'), placeholder: '10000.00' })}
          {asked(company.soleShareholder || company.inLiquidation) && <div className="fw-adm-toggles fw-adm-form-wide">
            <label className="fw-adm-toggle-row">
              <span>{t('company.field.soleShareholder')}</span>
              <Toggle checked={draft.soleShareholder} onChange={(next) => set('soleShareholder', next)} aria-label={t('company.field.soleShareholder')} />
            </label>
            <label className="fw-adm-toggle-row">
              <span>{t('company.field.inLiquidation')}</span>
              <Toggle checked={draft.inLiquidation} onChange={(next) => set('inLiquidation', next)} aria-label={t('company.field.inLiquidation')} />
            </label>
          </div>}
          {text('line1', t('org.field.line1'), { wide: true, id: 'company-address' })}
          {text('line2', t('company.field.line2'), { wide: true })}
          {text('postalCode', t('org.field.postalCode'))}
          {text('city', t('org.field.city'))}
          {text('province', t('org.field.province'))}
          {text('addressCountry', t('org.field.country'))}
        </div>
      </Card>
      <Card header={abroad ? t('company.abroad.invoices') : t('company.legal.invoicing')} description={abroad ? t('company.abroad.invoicesHint') : t('company.legal.invoicingHint')} headingLevel={2} padded>
        {!abroad && (
        <div className="fw-adm-form">
          {asked(company.pec) && text('pec', t('company.field.pec'), { placeholder: 'nome@pec.example.com' })}
          {asked(company.sdiReceiverCode) && text('sdiReceiverCode', t('company.field.sdi'), { mono: true, placeholder: 'ABC1234', hint: t('company.field.sdiHint') })}
          <Field label={t('company.field.currency')} hint={t('company.field.currencyHint')}>
            <Input id="company-currency" value={company.currency} readOnly />
          </Field>
        </div>
        )}
        <Readiness company={company} />
      </Card>
      <Card header={t('company.legal.look')} description={t('company.legal.lookHint')} headingLevel={2} padded>
        <Field label={t('company.field.footer')} error={error('documentFooter')}>
          <Textarea id="company-documentFooter" rows={3} limit={1000} value={draft.documentFooter} onChange={(event) => set('documentFooter', event.target.value)} />
        </Field>
        <p className="fw-adm-hint">{t('company.legal.logoWhere')}</p>
      </Card>
      {changed.length > 0 && (
        <EditModeBar
          count={changed.length}
          message={t('form.unsaved', { count: changed.length })}
          applyLabel={t('common.save')}
          busy={model.busy}
          saveShortcut
          applyHeldReason={problemCount > 0 ? t('form.fixFirst', { count: problemCount }) : null}
          onDiscard={discard}
          onApply={save}
        />
      )}
    </form>
  )
}

/** What still stops invoicing, each with a link to its field (GuardList's idea, as a list of links). */
function Readiness({ company }: { company: Company }) {
  const t = useT('admin')
  if (company.invoicing.ready) return <Banner tone="success" title={t('company.ready')} />
  const outside = isAbroadCompany(company)
  const target: Record<string, string> = { taxNumber: 'company-fiscalCode', 'country/REGIME': 'company-regimeFiscale', 'vatNumber/WRONG': 'company-vatNumber', 'fiscalCode/WRONG': 'company-fiscalCode', 'postalCode/WRONG': 'company-postalCode', province: 'company-province', fiscalCode: 'company-fiscalCode', rea: 'company-reaOffice', 'country/VAT_NUMBER': 'company-vatNumber', vatNumber: outside ? 'company-fiscalCode' : 'company-vatNumber', regimeFiscale: 'company-regimeFiscale', address: 'company-address', pec: 'company-pec' }
  return (
    <Banner tone="warning" title={t('company.notReady', { count: company.invoicing.issues.length })}>
      <ul className="fw-adm-guards">
        {company.invoicing.issues.map((issue) => {
          const field = issue.path.replace(/^company\//, '')
          return (
            <li key={issue.path}>
              <a href={`#${target[field] ?? 'company-legalName'}`}>{t(outside && field === 'vatNumber' ? 'company.abroad.numberMissing' : issueKey(issue.path))}</a>
            </li>
          )
        })}
      </ul>
    </Banner>
  )
}

/** One wrong country would take the Italian VAT off every invoice: the change is asked in one clear question. */
function CrossingConfirm({ model, company, actions }: { model: CompanyRecordModel; company: Company; actions?: CompanyRecordActions }) {
  const t = useT('admin')
  const way = model.crossing ?? 'OUT'
  return (
    <Modal
      open={!!model.crossing}
      onClose={() => void actions?.onCross?.(false)}
      title={t(`company.country.ask.${way}.title`, { name: company.legalName })}
      size="sm"
      footer={
        <>
          <Button onClick={() => void actions?.onCross?.(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={() => void actions?.onCross?.(true)}>
            {t('company.country.ask.yes')}
          </Button>
        </>
      }
    >
      <div className="fw-adm-modal-body">
        <p className="fw-adm-intro">{t(`company.country.ask.${way}.body`)}</p>
      </div>
    </Modal>
  )
}

function SitesTab({ model, company, actions }: { model: CompanyRecordModel; company: Company; actions?: CompanyRecordActions }) {
  const t = useT('admin')
  const [help, setHelp] = useState(false)
  const items = model.sites.items
  const columns = useMemo(() => companySiteColumns({ t, prefix: model.prefix, companyId: company.id }), [t, model.prefix, company.id])
  if (!model.can.viewSites) return <Banner tone="info" title={t('held.needs', { right: t('right.sites_view') })} />
  const state = model.sites.problem ? (
    <FrameState problem={model.sites.problem} onRetry={actions?.onRetry} />
  ) : items && items.length === 0 ? (
    <FrameState
      empty={{
        icon: <MapPin size={24} aria-hidden />,
        title: t('company.sites.empty'),
        action: model.can.manageSites ? (
          <Button variant="primary" onClick={() => actions?.onNewSite?.()}>
            {t('org.newSite')}
          </Button>
        ) : undefined,
      }}
    />
  ) : undefined
  return (
    <>
      <ListFrame<Site>
        label={t('company.sites.label', { name: company.legalName })}
        rows={items}
        rowId={(site) => site.id}
        columns={columns}
        count={items ? t('company.sites.count', { count: items.length }) : '—'}
        onOpen={(site) => actions?.onOpen?.(adminHref(model.prefix, `/companies/${company.id}/sites/${site.id}`))}
        onHelp={() => setHelp(true)}
        state={state}
      />
      <ListKeysHelp open={help} onClose={() => setHelp(false)} keys={[]} selection={false} />
    </>
  )
}

function DefaultsTab({ model, company, actions }: { model: CompanyRecordModel; company: Company; actions?: CompanyRecordActions }) {
  const t = useT('admin')
  const { read, draft, setDraft, save, discard } = useDraft(model, company, DEFAULT_FIELDS, actions)
  const editable = model.can.manageCompanies && company.status === 'ACTIVE'
  const changed = changedFields(read, draft, DEFAULT_FIELDS)
  const months = Array.from({ length: 12 }, (_, index) => String(index + 1))
  if (!editable) {
    return (
      <Card header={t('company.defaults.title')} headingLevel={2} padded>
        <KeyValue
          columns={2}
          labelCase="sentence"
          items={[
            { label: t('company.field.currency'), value: company.currency },
            { label: t('company.field.locale'), value: t(`common.language.${company.locale}`) },
            { label: t('company.field.fiscalYear'), value: t(`common.month.${company.fiscalYearStartMonth}`) },
            { label: t('org.field.timezone'), value: company.timezone },
          ]}
        />
      </Card>
    )
  }
  return (
    <div className="fw-adm-stack">
      <Card header={t('company.defaults.title')} description={t('company.defaults.hint')} headingLevel={2} padded>
        <div className="fw-adm-form">
          <Field label={t('company.field.currency')} hint={t('company.field.currencyHint')}>
            <Input id="company-currency" value={company.currency} readOnly />
          </Field>
          <Field label={t('company.field.locale')} hint={t('company.field.localeHint')}>
            <Select value={draft.locale} onChange={(event) => setDraft({ ...draft, locale: event.target.value })}>
              {['it', 'en'].map((locale) => (
                <option key={locale} value={locale}>
                  {t(`common.language.${locale}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('company.field.fiscalYear')}>
            <Select value={draft.fiscalYearStartMonth} onChange={(event) => setDraft({ ...draft, fiscalYearStartMonth: event.target.value })}>
              {months.map((month) => (
                <option key={month} value={month}>
                  {t(`common.month.${month}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('org.field.timezone')} hint={t('company.field.timezoneHint')}>
            <TimeZoneSelect value={draft.timezone} country={company.country} onChange={(timezone) => setDraft({ ...draft, timezone })} />
          </Field>
        </div>
        <p className="fw-adm-hint">{t('company.defaults.where')}</p>
      </Card>
      {changed.length > 0 && (
        <EditModeBar
          count={changed.length}
          message={t('form.unsaved', { count: changed.length })}
          applyLabel={t('common.save')}
          busy={model.busy}
          saveShortcut
          onDiscard={discard}
          onApply={save}
        />
      )}
    </div>
  )
}
