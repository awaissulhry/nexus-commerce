'use client'

import { useMemo, type ReactNode } from 'react'
import Link from 'next/link'
import { ShieldOff } from 'lucide-react'
import { Banner, Card, EmptyState, Field, KeyValue, SummaryTable } from '@nexus/ui/components'
import { Button, Input, Pill, Select, Skeleton, Spinner } from '@nexus/ui/primitives'
import { StepUpModal } from '../../../../lib/i18n/ds-parts'
import { countryName } from '@nexus/factory-domain/documents/i18n'
import { LEGAL_WORDING } from '@nexus/factory-domain/tax/vat-treatment'
import { TAX_RULES } from '@nexus/factory-domain/tax/rules'
import { formatDate, formatDateTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useTypedForm } from '../../../../lib/typed-cell/use-typed-form'
import { WithMessages } from '../../../../record-panels/i18n'
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import type { CompanySettings } from '../../_shared/api'
import { decimal } from '../../_shared/model'
import { CheckList, PartState } from '../../_shared/parts'
import { CostingCard } from '../costing/view/CostingCard'
import { ibanGroups, ibanProblem, type BankInput, type FinanceSettingsActions, type FinanceSettingsModel } from '../settings-model'
import { TermsSection } from '../terms/view/TermsSection'
import { shownTopic, topicRows, type TopicId } from '../topics/model'
import { TopicsFrame } from '../topics/view/TopicsFrame'
import '../../_shared/finance.css'

export type { FinanceSettingsActions, FinanceSettingsModel } from '../settings-model'

/** The reasons without VAT the rules print today, with the wording on the invoice (factory-domain tax/vat-treatment). */
const WORDING = [
  { code: 'N3.2', key: 'INTRA_EU_SUPPLY', text: LEGAL_WORDING.INTRA_EU_SUPPLY },
  { code: 'N3.1', key: 'EXPORT', text: LEGAL_WORDING.EXPORT },
  { code: 'N2.1', key: 'EU_B2B_SERVICES', text: LEGAL_WORDING.EU_B2B_SERVICES },
  { code: 'N2.1', key: 'EXTRA_EU_SERVICES', text: LEGAL_WORDING.EXTRA_EU_SERVICES },
] as const

/** Which document follows a deposit's payment, per customer, and whether the rule is settled (factory-domain tax/rules). */
const DEPOSIT_RULES = ['DEPOSIT_INVOICE_IT', 'DEPOSIT_EU_B2B_GOODS', 'DEPOSIT_EU_B2B_SERVICES', 'DEPOSIT_EU_B2C', 'DEPOSIT_EXPORT'] as const

/** The rules every invoice follows, settled or waiting for the accountant (shown as they are: never as settled). */
const OPEN_RULES = Object.values(TAX_RULES).filter((rule) => rule.status === 'UNVERIFIED' && rule.id !== 'COMPANY_OUTSIDE_ITALY' && !(DEPOSIT_RULES as readonly string[]).includes(rule.id))

/** The accountant's open points the build found (HANDOFF "For the accountant", 2026-10-29). */
const ACCOUNTANT_POINTS = ['foreignConsumer', 'resendDays', 'progressive'] as const

/**
 * SCR-083 — Finance settings (design finance.settings; read where invoicing reads them, per company): Company & tax (the
 * data every invoice header takes, what is missing to issue one; changed in Admin › Companies), the bank account the
 * invoices and the deposit page print (edited here with a fresh authenticator code), E-invoicing (SDI: the connection,
 * its mode — FAKE: nothing goes to SDI —, changed in Admin › Connections), Legal archiving (at the intermediary once
 * SDI delivers), the fiscal number series, the reasons without VAT with the wording printed on the invoice, the deposit
 * rules and the points that wait for the accountant — said as open, never as settled. One readable column of cards on a
 * narrow screen, two on a wide one. W1: the VAT rules and their wording are the code's (W2b brings tax settings).
 */
/** B-W2b-417: the in-depth cards (each its own container, or a design case's view): the test-mode banner, the tax set-up, e-invoicing test mode and the swap, the refund rule on cancellation. */
export interface FinanceSettingsDepth {
  banner?: ReactNode
  tax?: ReactNode
  eInvoicing?: ReactNode
  depositRules?: ReactNode
  /** B-W2b-430: Costing's cost per minute and overhead — the cost-per-minute calculator and the overhead rules in force. */
  calculator?: ReactNode
  /** B-W2b-425: Approvals & notifications (sec:approvals). */
  approvals?: ReactNode
  reminders?: ReactNode
  differences?: ReactNode
}

export function FinanceSettingsView({ model, actions, currencies, depth }: { model: FinanceSettingsModel; actions?: FinanceSettingsActions; /** B-W2b-389: the Currencies & rates section (its container, or a design case's view). */ currencies?: ReactNode; /** B-W2b-417. */ depth?: FinanceSettingsDepth }) {
  return (
    <WithMessages namespaces={['finance', 'finance-daily', 'finance-costing', 'finance-setup', 'lists']}>
      <Settings model={model} actions={actions} currencies={currencies} depth={depth} />
    </WithMessages>
  )
}

function Settings({ model, actions, currencies, depth }: { model: FinanceSettingsModel; actions?: FinanceSettingsActions; currencies?: ReactNode; depth?: FinanceSettingsDepth }) {
  const t = useT('finance')
  const locale = useLocale()
  const loaded = model.settings
  if (loaded.status !== 'ready') {
    if (loaded.status === 'loading')
      return (
        <div className="fw-fin">
          <div className="fw-fin-cards">
            {Array.from({ length: 4 }, (_, index) => (
              <Card key={index} padded aria-busy="true">
                <div className="fw-fin-stack-tight">
                  <Skeleton width={180} height={18} />
                  <Skeleton height={14} />
                  <Skeleton height={14} />
                </div>
              </Card>
            ))}
          </div>
          <p className="fw-fin-hint" role="status">
            <Spinner size={12} /> {t('settings.loading')}
          </p>
        </div>
      )
    return (
      <div className="fw-fin">
        <Card padded>
          <EmptyState
            icon={loaded.status === 'forbidden' ? <ShieldOff size={24} aria-hidden /> : undefined}
            title={t(loaded.status === 'error' ? 'settings.failed' : `settings.state.${loaded.status}.title`)}
            description={loaded.status === 'error' ? t(loaded.problem) : t(`settings.state.${loaded.status}.body`)}
            action={
              loaded.status === 'error' ? (
                <Button size="sm" onClick={() => actions?.onRetry?.()}>
                  {t('common.retry')}
                </Button>
              ) : undefined
            }
          />
        </Card>
      </div>
    )
  }
  const companies = loaded.value.companies
  const company = companies.find((entry) => entry.id === model.companyId) ?? companies[0] ?? null
  if (!company)
    return (
      <div className="fw-fin">
        <Card padded>
          <EmptyState title={t('settings.noCompany.title')} description={t('settings.noCompany.body')} />
        </Card>
      </div>
    )
  const rows = model.topics ? topicRows(model.topics, { costing: !!model.costing && !model.costing.method.forbidden }, locale) : []
  const topic = shownTopic(rows, model.topic ?? null)
  const inItaly = model.topics?.inItaly ?? true
  const panels: Readonly<Record<TopicId, () => ReactNode>> = {
    bank: () => <BankCard model={model} actions={actions} />,
    terms: () => (model.terms ? <TermsSection model={model.terms} actions={actions?.terms} /> : <PaymentCard />),
    reminders: () => depth?.reminders,
    deposits: () => (
      <>
        <DepositDefaultCard model={model} />
        {inItaly && <DepositCard />}
        {depth?.depositRules}
      </>
    ),
    differences: () => depth?.differences,
    tax: () => (
      <>
        {inItaly && depth?.tax}
        {inItaly && <WordingCard />}
        {inItaly && <AccountantCard />}
        {!inItaly && <HomeTaxCard company={company} model={model} />}
      </>
    ),
    taxOffice: () => (
      <>
        {/* With the accountant and no link there is nothing to set up. */}
        {!(model.topics?.topics.taxOffice?.accountant && company.sdi.state === 'NONE') && <SdiCard company={company} model={model} />}
        {depth?.eInvoicing && <div className="fw-fin-cards fw-fin-cards--two">{depth.eInvoicing}</div>}
        <ArchiveCard company={company} />
      </>
    ),
    currencies: () => currencies,
    suppliers: () => depth?.approvals,
    costing: () => (
      <>
        {model.costing && <CostingCard model={model.costing} actions={actions?.costing} />}
        {depth?.calculator}
      </>
    ),
  }
  return (
    <div className="fw-fin">
      <div className="fw-fin-head">
        <p className="fw-fin-hint">{t('settings.explain')}</p>
        {companies.length > 1 && (
          <Select size="sm" aria-label={t('settings.companyLabel')} value={company.id} onChange={(event) => actions?.onCompany?.(event.target.value)}>
            {companies.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.legalName}
              </option>
            ))}
          </Select>
        )}
      </div>
      {model.notice && (
        <Banner
          tone={model.notice.tone}
          title={t(model.notice.words.key, model.notice.words.params)}
          action={
            actions?.onDismissNotice ? (
              <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                {t('common.dismiss')}
              </Button>
            ) : undefined
          }
        />
      )}
      {/* B-W2b-417: the e-invoice test-mode banner (in place of W1's FAKE-connection one). */}
      {depth?.banner ?? (company.sdi.accounts.some((account) => account.mode === 'FAKE') && <Banner tone="warning" title={t('settings.testMode')} />)}
      <SellerMissing company={company} model={model} />
      {rows.length > 0 ? (
        <TopicsFrame rows={rows} topic={topic} asked={model.topic ?? null} onTopic={(next) => actions?.onTopic?.(next)}>
          {topic ? panels[topic]() : null}
        </TopicsFrame>
      ) : (
        <PartState problem={model.topicsProblem ?? null} label={t('settings.topics')} onRetry={() => actions?.onRetry?.()} />
      )}
      <StepUpModal
        open={model.stepUp.open}
        title={t('stepUp.title')}
        sentence={model.stepUp.sentence ? t(model.stepUp.sentence) : ''}
        busy={model.stepUp.busy}
        error={model.stepUp.problem ? t(model.stepUp.problem) : null}
        onSubmit={(code) => actions?.onStepUpSubmit?.(code)}
        onClose={() => actions?.onStepUpCancel?.()}
        confirmLabel={t('stepUp.confirm')}
      />
    </div>
  )
}

const missingKey = (path: string): string => {
  if (path.endsWith('vatNumber/WRONG')) return 'settings.missing.vatWrong'
  if (path.endsWith('fiscalCode/WRONG')) return 'settings.missing.fiscalWrong'
  if (path.endsWith('vatNumber') || path.endsWith('taxNumber')) return 'settings.missing.vatNumber'
  if (path.endsWith('regimeFiscale')) return 'settings.missing.regime'
  if (path.endsWith('address')) return 'settings.missing.address'
  if (path.endsWith('postalCode/WRONG')) return 'settings.missing.capWrong'
  if (path.endsWith('province')) return 'settings.missing.province'
  if (path.endsWith('/rea')) return 'settings.missing.rea'
  if (path.endsWith('fiscalCode')) return 'settings.missing.fiscalCode'
  return 'settings.missing.other'
}

/** What the company still lacks to issue an invoice, with the door where it is repaired; nothing while it is complete. */
function SellerMissing({ company, model }: { company: CompanySettings; model: FinanceSettingsModel }) {
  const t = useT('finance')
  if (company.seller.ready) return null
  const adminHref = OFFICE_PAGES.has('/admin/companies/[companyId]') && model.can.manageCompanies ? `${model.prefix}/admin/companies/${company.id}` : null
  return (
    <Banner
      tone="danger"
      title={t('settings.company.notReady')}
      action={
        adminHref ? (
          <Button size="sm" asChild>
            <Link href={adminHref}>{t('settings.company.change')}</Link>
          </Button>
        ) : undefined
      }
    >
      <CheckList label={t('settings.company.missing')} items={company.seller.problems.map((problem, index) => ({ id: `${problem.path}-${index}`, ok: false, words: t(missingKey(problem.path)) }))} />
      {!adminHref && <p className="fw-fin-hint">{t('settings.company.byAdmin')}</p>}
    </Banner>
  )
}

/** Outside Italy: how a sale is taxed, in two sentences, and the one rate that a person types. */
function HomeTaxCard({ company, model }: { company: CompanySettings; model: FinanceSettingsModel }) {
  const t = useT('finance')
  const locale = useLocale()
  const country = countryName(company.identity?.address?.country ?? '', locale)
  const rate = company.identity?.homeTaxRatePct ?? null
  return (
    <Card padded className="fw-fin-card">
      <div className="fw-fin-card-head">
        <h2 className="fw-fin-h2">{t('homeTax.title')}</h2>
        {model.can.manageCompanies && (
          <Button size="sm" asChild>
            <Link href={`${model.prefix}/admin/companies/${company.id}#company-homeTaxRatePct`}>{t(rate === null ? 'homeTax.type' : 'homeTax.change')}</Link>
          </Button>
        )}
      </div>
      <KeyValue
        labelCase="sentence"
        items={[
          { label: t('homeTax.leaves', { country }), value: t('homeTax.export') },
          { label: t('homeTax.stays', { country }), value: rate === null ? t('homeTax.none') : `${rate} %` },
        ]}
      />
      {!model.can.manageCompanies && rate === null && <p className="fw-fin-hint">{t('homeTax.who')}</p>}
    </Card>
  )
}

function BankCard({ model, actions }: { model: FinanceSettingsModel; actions?: FinanceSettingsActions }) {
  const t = useT('finance')
  const locale = useLocale()
  const part = model.bank
  const bank = part?.value?.bank ?? null
  const read = useMemo<BankInput>(
    () => ({ accountHolder: bank?.accountHolder ?? '', iban: bank?.iban ? ibanGroups(bank.iban) : '', accountNumber: bank?.accountNumber ?? '', bic: bank?.bic ?? '', bankName: bank?.bankName ?? '' }),
    [bank],
  )
  // Outside Italy a bank may have no IBAN: then the number of the account and the name of the bank.
  const byNumber = model.topics?.inItaly === false
  const seed = useMemo(() => (model.draft ? { ...read, ...model.draft } : undefined), [read, model.draft])
  // Somebody else's change of the account never throws away what is typed, and is never written over unseen (lib/typed-cell/form).
  const form = useTypedForm<BankInput>({
    read: part?.value ? read : null,
    seed,
    of: model.editingBank ? 'edit' : 'read',
    same: (field, one, other) => one[field].replace(/\s+/g, '').toUpperCase() === other[field].replace(/\s+/g, '').toUpperCase(),
    named: (field, says) => [t({ accountHolder: 'bank.holder', iban: 'bank.iban', accountNumber: 'bank.number', bic: byNumber ? 'bank.swift' : 'bank.bic', bankName: 'bank.name' }[field]), says[field]],
    onSave: (draft) => actions?.onSaveBank?.(draft),
  })
  const { accountHolder, iban, accountNumber, bic, bankName } = form.draft ?? read
  const set = (patch: Partial<BankInput>) => form.setDraft((current) => ({ ...current, ...patch }))
  if (part === null)
    return (
      <Card padded className="fw-fin-card">
        <h2 className="fw-fin-h2">{t('bank.title')}</h2>
        <p className="fw-fin-hint">{t('bank.noRight')}</p>
      </Card>
    )
  if (!part.value) return <PartState problem={part.problem} label={t('bank.title')} onRetry={() => actions?.onRetryBank?.()} />
  const problem = ibanProblem(iban)
  const account = iban.trim() !== '' || accountNumber.trim() !== ''
  const empty = !account && accountHolder.trim() === ''
  const held = model.busy ? t('held.busy') : problem ? t(problem) : !empty && (!account || accountHolder.trim() === '') ? t(byNumber ? 'bank.problem.bothNumber' : 'bank.problem.both') : iban.trim() !== '' && accountNumber.trim() !== '' ? t('bank.problem.one') : accountNumber.trim() !== '' && bankName.trim() === '' ? t('bank.problem.bank') : null
  return (
    <Card padded className="fw-fin-card">
      <div className="fw-fin-card-head">
        <h2 className="fw-fin-h2">{t('bank.title')}</h2>
        {!model.editingBank && (
          <Button autoFocus={model.bankClosed === true} size="sm" heldReason={model.can.manageBank ? null : t('held.noBank')} onClick={() => actions?.onEditBank?.(true)}>
            {t('bank.edit')}
          </Button>
        )}
      </div>
      <p className="fw-fin-hint">{t('bank.explain')}</p>
      {model.editingBank ? (
        <form
          className="fw-fin-stack-tight"
          onSubmit={(event) => {
            event.preventDefault()
            if (!held) form.save()
          }}
        >
          {model.bankProblem && <Banner tone="danger" title={t(model.bankProblem.key, model.bankProblem.params)} />}
          <Field label={t('bank.holder')}>
            <Input autoFocus value={accountHolder} onChange={(event) => set({ accountHolder: event.target.value })} maxLength={200} autoComplete="off" />
          </Field>
          <Field label={t('bank.iban')} error={problem ? t(problem) : undefined}>
            <Input value={iban} onChange={(event) => set({ iban: event.target.value })} maxLength={60} autoComplete="off" />
          </Field>
          {byNumber && (
            <Field label={t('bank.number')} hint={t('bank.numberHint')}>
              <Input value={accountNumber} onChange={(event) => set({ accountNumber: event.target.value })} maxLength={34} autoComplete="off" />
            </Field>
          )}
          <div className="fw-fin-two">
            <Field label={t(byNumber ? 'bank.swift' : 'bank.bic')}>
              <Input value={bic} onChange={(event) => set({ bic: event.target.value })} maxLength={20} autoComplete="off" />
            </Field>
            <Field label={t('bank.name')}>
              <Input value={bankName} onChange={(event) => set({ bankName: event.target.value })} maxLength={200} autoComplete="off" />
            </Field>
          </div>
          <p className="fw-fin-hint" role={held && !model.busy ? 'status' : undefined}>
            {held && !model.busy ? held : t('bank.stepUp')}
          </p>
          <span className="fw-fin-actions">
            <Button size="sm" type="submit" variant="primary" heldReason={held}>
              {model.busy ? t('common.working') : t('bank.save')}
            </Button>
            <Button size="sm" onClick={() => actions?.onEditBank?.(false)}>
              {t('common.cancel')}
            </Button>
          </span>
        </form>
      ) : bank ? (
        <KeyValue
          dense
          labelCase="sentence"
          columns={2}
          items={[
            { label: t('bank.holder'), value: bank.accountHolder },
            bank.iban ? { label: t('bank.iban'), value: <span className="fw-fin-code">{ibanGroups(bank.iban)}</span> } : { label: t('bank.number'), value: <span className="fw-fin-code">{bank.accountNumber}</span> },
            { label: t(byNumber ? 'bank.swift' : 'bank.bic'), value: bank.bic ?? '—' },
            { label: t('bank.name'), value: bank.bankName ?? '—' },
            { label: t('bank.updated'), value: formatDate(part.value.updatedAt, { locale }) },
          ]}
        />
      ) : (
        <EmptyState title={t('bank.none.title')} description={t('bank.none.body')} />
      )}
    </Card>
  )
}

function SdiCard({ company, model }: { company: CompanySettings; model: FinanceSettingsModel }) {
  const t = useT('finance')
  const adminHref = OFFICE_PAGES.has('/admin/connections') && model.can.viewIntegrations ? `${model.prefix}/admin/connections` : null
  return (
    <Card padded className="fw-fin-card">
      <div className="fw-fin-card-head">
        <h2 className="fw-fin-h2">{t('settings.sdi.title')}</h2>
        <Pill tone={company.sdi.state === 'ACTIVE' ? 'success' : company.sdi.state === 'NONE' ? 'danger' : 'warning'}>{t(`settings.sdi.state.${company.sdi.state}`)}</Pill>
      </div>
      <p className="fw-fin-hint">{t('settings.sdi.explain')}</p>
      {company.sdi.accounts.length > 0 && (
        <SummaryTable
          label={t('settings.sdi.title')}
          columns={[t('settings.sdi.col.connection'), t('settings.sdi.col.mode'), t('settings.sdi.col.state')]}
          rows={company.sdi.accounts.map((account) => ({ id: account.id, cells: [account.label, t(`settings.sdi.mode.${account.mode}`), t(`settings.sdi.status.${account.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE'}`)] }))}
          stackOnPhone
        />
      )}
      {/* owr-gh-s2-sdi-words (glitch hunt I2): with no connection nothing is simulated — every send is refused until one exists. */}
      <p className="fw-fin-hint">{t(company.sdi.state === 'NONE' ? 'settings.sdi.intermediaryNone' : 'settings.sdi.intermediary')}</p>
      {adminHref ? (
        <Button size="sm" asChild>
          <Link href={adminHref}>{t('settings.sdi.open')}</Link>
        </Button>
      ) : (
        <p className="fw-fin-hint">{t('settings.sdi.byAdmin')}</p>
      )}
    </Card>
  )
}

function ArchiveCard({ company }: { company: CompanySettings }) {
  const t = useT('finance')
  const locale = useLocale()
  return (
    <Card padded className="fw-fin-card">
      <h2 className="fw-fin-h2">{t('settings.archive.title')}</h2>
      <p className="fw-fin-hint">{t('settings.archive.explain')}</p>
      <KeyValue
        dense
        labelCase="sentence"
        columns={2}
        items={[
          { label: t('settings.archive.where'), value: t('settings.archive.intermediary') },
          { label: t('settings.archive.count'), value: String(company.archive.archivedSends) },
          { label: t('settings.archive.last'), value: company.archive.lastArchivedAt ? formatDateTime(company.archive.lastArchivedAt, { locale }) : t('settings.archive.never') },
        ]}
      />
    </Card>
  )
}

/** The share a new quote asks before the work, when neither the customer nor its terms say one: set with the rules for quotes. */
function DepositDefaultCard({ model }: { model: FinanceSettingsModel }) {
  const t = useT('finance-setup')
  const locale = useLocale()
  const share = model.topics?.topics.deposits?.defaultPct ?? null
  const href = OFFICE_PAGES.has('/sales/settings') && model.can.manageSalesSettings ? `${model.prefix}/sales/settings` : null
  return (
    <Card padded className="fw-fin-card">
      <h2 className="fw-fin-h2">{t('deposits.title')}</h2>
      <p>{share === null ? t('topics.line.deposits.none') : t('topics.line.deposits.share', { share: decimal(share, locale) })}</p>
      <p className="fw-fin-hint">{t('deposits.explain')}</p>
      {href && (
        <span>
          <Button size="sm" asChild>
            <Link href={href}>{t('deposits.change')}</Link>
          </Button>
        </span>
      )}
    </Card>
  )
}

function PaymentCard() {
  const t = useT('finance')
  return (
    <Card padded className="fw-fin-card">
      <h2 className="fw-fin-h2">{t('settings.terms.title')}</h2>
      <KeyValue
        dense
        labelCase="sentence"
        items={[
          { label: t('settings.terms.method'), value: t('settings.terms.methodValue') },
          { label: t('settings.terms.due'), value: t('settings.terms.dueValue') },
          { label: t('settings.terms.iban'), value: t('settings.terms.ibanValue') },
        ]}
      />
      <p className="fw-fin-hint">{t('settings.terms.later')}</p>
    </Card>
  )
}

function WordingCard() {
  const t = useT('finance')
  return (
    <Card padded className="fw-fin-card">
      <h2 className="fw-fin-h2">{t('settings.wording.title')}</h2>
      <p className="fw-fin-hint">{t('settings.wording.explain')}</p>
      <SummaryTable
        label={t('settings.wording.title')}
        columns={[t('settings.wording.col.code'), t('settings.wording.col.meaning'), t('settings.wording.col.printed')]}
        rows={WORDING.map((entry) => ({ id: entry.key, cells: [entry.code, t(`settings.wording.case.${entry.key}`), <span key="p" className="fw-fin-code">{entry.text}</span>] }))}
        widths={['10%', '35%', '55%']}
        stackOnPhone
      />
    </Card>
  )
}

function DepositCard() {
  const t = useT('finance')
  return (
    <Card padded className="fw-fin-card">
      <h2 className="fw-fin-h2">{t('settings.deposits.title')}</h2>
      <p className="fw-fin-hint">{t('settings.deposits.explain')}</p>
      <SummaryTable
        label={t('settings.deposits.title')}
        columns={[t('settings.deposits.col.customer'), t('settings.deposits.col.document'), t('settings.deposits.col.status')]}
        rows={DEPOSIT_RULES.map((id) => ({
          id,
          cells: [t(`settings.deposits.rule.${id}.who`), t(`settings.deposits.rule.${id}.what`), <Pill key="s" tone={TAX_RULES[id].status === 'VERIFIED' ? 'success' : 'warning'}>{t(TAX_RULES[id].status === 'VERIFIED' ? 'settings.verified' : 'settings.unverified')}</Pill>],
        }))}
        stackOnPhone
      />
    </Card>
  )
}

function AccountantCard() {
  const t = useT('finance')
  return (
    <Card padded className="fw-fin-card">
      <h2 className="fw-fin-h2">{t('settings.accountant.title')}</h2>
      <p className="fw-fin-hint">{t('settings.accountant.explain')}</p>
      <ul className="fw-fin-checks" aria-label={t('settings.accountant.title')}>
        {OPEN_RULES.map((rule) => (
          <li key={rule.id} className="fw-fin-check">
            <Pill tone="warning">{t('settings.unverified')}</Pill>
            <span className="fw-fin-step-body">
              <span>{t(`settings.accountant.rule.${rule.id}`)}</span>
              <span className="fw-fin-step-time">{rule.law}</span>
            </span>
          </li>
        ))}
        {ACCOUNTANT_POINTS.map((point) => (
          <li key={point} className="fw-fin-check">
            <Pill tone="warning">{t('settings.unverified')}</Pill>
            <span className="fw-fin-step-body">{t(`settings.accountant.point.${point}`)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}
