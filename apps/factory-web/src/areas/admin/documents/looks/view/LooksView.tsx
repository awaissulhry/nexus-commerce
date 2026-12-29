'use client'

import { type ReactNode } from 'react'
import Link from 'next/link'
import { Check, FileText, Info, Lock, MoreHorizontal, Plus } from 'lucide-react'
import type { LooksPage, LookView, LookWithDesign } from '@nexus/factory-domain/documents/look/contracts'
import type { ReadyLook } from '@nexus/factory-domain/documents/look/design'
import { PAPERS } from '@nexus/factory-domain/documents/look/papers'
import { Banner, Card, Field, Menu, SummaryTable } from '@nexus/ui/components'
import { Button, Input, Pill } from '@nexus/ui/primitives'
import { FileDropzone } from '../../../../../lib/i18n/ds-parts'
import { useTypedForm } from '../../../../../lib/typed-cell/use-typed-form'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { OwnToasts } from '../../../../../lib/undo/place'
import { WithMessages } from '../../../../../record-panels/i18n'
import { adminHref } from '../../../shared/model'
import { ListState, StepUp } from '../../../shared/view/parts'
import { CompanySelect, DocumentsTabs, usePageViewKeys, type PageView } from '../../view/DocumentsTabs'
import { samplePdfHref } from '../api'
import { cardsOf, everybodysLook, FOOT_WORDS_MAX, ibanWords, lookNameKey, papersWords, whoRows, type BankDraft, type LookCard, type LooksModel, type ShownWith, type WhoRow } from '../model'
import { paperOnScreen, pictureSrcOf } from '../paper/on-screen'
import { PICTURE_ACCEPT } from '../pictures'
import { PaperView } from '../paper/view/PaperView'
import { ColourDots } from './ColourDots'
import { LooksDialogs } from './LooksDialogs'
import '../looks.css'

export type { LooksModel } from '../model'

export interface LooksActions {
  onView?: (view: PageView) => void
  onCompany?: (companyId: string) => void
  onRetry?: () => void
  onDismissProblem?: () => void
  /** One press: this look for everybody, on all papers. */
  onUse?: (ready: ReadyLook) => void
  /** Opens the designer: with a ready look, one in use, or the version these people have begun. */
  onChange?: (ask: { ready?: ReadyLook; partyId?: string; from?: string }) => void
  onOpenDraft?: (draft: LookView) => void
  onAskCustomer?: () => void
  onVersions?: (party: { id: string; name: string } | null) => void
  onUseAgain?: (look: LookWithDesign) => void
  /** Everybody's papers as before; a customer's as everybody's. */
  onStop?: (party: { id: string; name: string } | null) => void
  /** Throws an unfinished version away (its way back writes it again). */
  onDelete?: (draft: LookView) => void
  onLogo?: (file: File) => void
  onColour?: (colour: string) => void
  onAskBank?: () => void
  onBank?: (draft: BankDraft) => void
  onFoot?: (words: string) => void
  onClose?: () => void
  onSubmitStepUp?: (code: string) => void
  onCancelStepUp?: () => void
}

const NAMESPACES = ['admin', 'records', 'admin-documents', 'admin-looks']

/**
 * How the papers look (Documents & numbering, first tab): three ready looks, drawn as they print with the company's own logo and a
 * real invoice; "Use this" is one press, and so is its way back. Under them who gets which look; beside them what stands on every
 * paper whatever its look, typed once. Fetches nothing (LooksSection.tsx reads the API).
 */
export function LooksView({ model, actions }: { model: LooksModel; actions?: LooksActions }) {
  return (
    <WithMessages namespaces={NAMESPACES}>
      <OwnToasts>
        <Looks model={model} actions={actions} />
      </OwnToasts>
    </WithMessages>
  )
}

function Looks({ model, actions }: { model: LooksModel; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const ta = useT('admin')
  usePageViewKeys(actions?.onView, model.dialog !== null || model.stepUp?.open === true)
  return (
    <div className="fw-adm fw-lk">
      <div className="fw-lk-head">
        <DocumentsTabs view="looks" onView={actions?.onView} />
        <CompanySelect companies={model.companies} companyId={model.companyId} onCompany={actions?.onCompany} />
      </div>
      {model.problem && (
        <Banner tone="danger" title={t('wrong.title')} onDismiss={actions?.onDismissProblem}>
          {ta(model.problem)}
        </Banner>
      )}
      {model.read.status === 'ready' ? (
        <Ready model={model} page={model.read.page} actions={actions} />
      ) : (
        <ListState loading={model.read.status === 'loading'} problem={model.read.status === 'failed' ? model.read.problem : null} onRetry={actions?.onRetry} rows={6} />
      )}
      <LooksDialogs model={model} actions={actions} />
      <StepUp model={model.stepUp} onSubmit={actions?.onSubmitStepUp} onClose={actions?.onCancelStepUp} confirmLabel={ta('stepUp.confirm')} />
    </div>
  )
}

function Ready({ model, page, actions }: { model: LooksModel; page: LooksPage; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const cards = cardsOf(page)
  return (
    <div className="fw-lk-page">
      <div className="fw-lk-main">
        <div className={`fw-lk-cards${cards.length > 3 ? ' more' : ''}`}>
          {cards.map((card) => (
            <LookCardView key={card.ready ?? card.inUse!.id} card={card} model={model} page={page} actions={actions} />
          ))}
        </div>
        <p className="fw-lk-shown">{shownWords(t, model.shown)}</p>
        <WhoCard page={page} actions={actions} />
      </div>
      <EveryPaper model={model} page={page} actions={actions} />
    </div>
  )
}

/** "Shown with invoice INV-0046 of Seed Racing", or that the paper is made up. */
export function shownWords(t: (key: string, params?: Record<string, string | number>) => string, shown: ShownWith): string {
  if (!shown.name || !shown.document) return t('shown.madeUp')
  return shown.name.number ? t('shown.invoice', { number: shown.name.number, party: shown.name.party }) : t('shown.draft', { party: shown.name.party })
}

/** A look on its card: in use, or one press away. An own one stands here while everybody gets it. */
function LookCardView({ card, model, page, actions }: { card: LookCard; model: LooksModel; page: LooksPage; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const { ready, inUse } = card
  const { arranged } = paperOnScreen({ basics: page.basics, design: card.design, paper: card.paper, language: model.shown.language, document: card.paper === 'INVOICE' ? model.shown.document : null, today: model.today })
  const name = ready ? t(`look.${ready}`) : t('who.version', { look: t('look.own'), revision: inUse!.revision })
  const busy = ready !== null && model.busy === `use:${ready}`
  const everywhere = inUse !== null && inUse.dresses.length === PAPERS.length
  return (
    <section className={`fw-lk-card${inUse ? ' on' : ''}`} aria-label={name}>
      <PaperView paper={arranged} pictureSrc={pictureSrcOf(page.basics, model.fresh)} label={card.paper === 'INVOICE' ? t('card.picture', { look: name }) : `${t(`paper.${card.paper}`)}: ${name}`} />
      <div className="fw-lk-card-foot">
        <div>
          <h3>{name}</h3>
          {ready && <p>{t(`says.${ready}`)}</p>}
          {inUse && (!ready || !everywhere) && <p>{papersWords(inUse.dresses, t)}</p>}
        </div>
        {inUse ? (
          <Pill tone="success">
            <Check size={12} aria-hidden /> {t('inUse')}
          </Pill>
        ) : (
          page.may.manage &&
          ready && (
            <Button size="sm" variant="primary" disabled={model.busy !== null} aria-busy={busy || undefined} aria-label={t('card.named', { act: t('use'), look: name })} onClick={() => actions?.onUse?.(ready)}>
              {t('use')}
            </Button>
          )
        )}
      </div>
      {page.may.manage && (
        <span className="fw-lk-card-acts">
          <Button size="sm" variant="link" inline disabled={model.busy !== null} aria-label={t('card.named', { act: t('change'), look: name })} onClick={() => actions?.onChange?.(inUse ? { from: inUse.id } : { ready: ready! })}>
            {t('change')}
          </Button>
          {inUse && ready && !everywhere && (
            <Button size="sm" variant="link" inline disabled={model.busy !== null} aria-busy={busy || undefined} onClick={() => actions?.onUse?.(ready)}>
              {t('card.all', { count: PAPERS.length })}
            </Button>
          )}
        </span>
      )}
    </section>
  )
}

// ── who gets which look ──────────────────────────────────────────────────────────────────────────────────────────────

function WhoCard({ page, actions }: { page: LooksPage; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const locale = useLocale()
  const rows = whoRows(page)
  return (
    <Card
      header={t('who.title')}
      headingLevel={2}
      headerAction={
        page.may.manage ? (
          <Button size="sm" onClick={() => actions?.onAskCustomer?.()}>
            <Plus size={14} aria-hidden /> {t('who.own')}
          </Button>
        ) : undefined
      }
    >
      <SummaryTable
        label={t('who.title')}
        density="roomy"
        stackOnPhone
        columns={[t('who.for'), t('who.look'), t('who.papers'), t('who.since'), t('who.do')]}
        widths={['20%', '21%', '23%', '18%', '18%']}
        rows={rows.map((row) => ({
          id: row.id,
          cells: [
            <b key="for">{row.party?.name ?? t('everybody')}</b>,
            <LookCell key="look" row={row} may={page.may.manage} actions={actions} />,
            row.papers.length === 0 ? '—' : papersWords(row.papers, t),
            row.look?.usedAt ? `${formatDate(row.look.usedAt, { locale })}${row.look.usedBy ? ` · ${row.look.usedBy.name}` : ''}` : '—',
            <WhoActions key="do" row={row} may={page.may.manage} actions={actions} />,
          ],
        }))}
      />
    </Card>
  )
}

function LookCell({ row, may, actions }: { row: WhoRow; may: boolean; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const { drafts, look } = row
  return (
    <>
      {look ? t('who.version', { look: t(lookNameKey(look)), revision: look.revision }) : row.papers.length > 0 ? t('look.before') : t('who.asEverybody')}
      {may &&
        drafts.map((draft) => (
          <span key={draft.id} className="nds-summary-sub">
            {t('who.draft', { revision: draft.revision })}{' '}
            <Button size="xs" variant="link" inline onClick={() => actions?.onOpenDraft?.(draft)}>
              {t('who.goOn')}
            </Button>
          </span>
        ))}
    </>
  )
}

function WhoActions({ row, may, actions }: { row: WhoRow; may: boolean; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const locale = useLocale()
  const { look, party, drafts } = row
  return (
    <span className="fw-lk-acts">
      {may && drafts.length === 0 && (
        <Button size="sm" onClick={() => actions?.onChange?.(party ? { partyId: party.id } : look ? { from: look.id } : {})}>
          {t('change')}
        </Button>
      )}
      <Menu
        align="right"
        label={<MoreHorizontal size={16} aria-hidden />}
        triggerProps={{ 'aria-label': t('who.more', { name: party?.name ?? t('everybody') }), className: 'nds-btn sm icon' }}
        items={[
          { id: 'versions', label: t('who.versions'), onSelect: () => actions?.onVersions?.(party) },
          ...(look ? [{ id: 'pdf', label: t('who.pdf'), href: samplePdfHref(look.id, row.papers[0] ?? 'INVOICE', locale === 'en' ? 'en' : 'it'), target: '_blank' as const }] : []),
          ...(may && look ? [{ id: 'stop', label: t(party ? 'who.stopOne' : 'who.stopAll'), onSelect: () => actions?.onStop?.(party) }] : []),
          ...(may ? drafts.map((draft) => ({ id: `delete-${draft.id}`, label: t('who.delete', { revision: draft.revision }), tone: 'danger' as const, onSelect: () => actions?.onDelete?.(draft) })) : []),
        ]}
      />
    </span>
  )
}

// ── what stands on every paper ───────────────────────────────────────────────────────────────────────────────────────

function Note({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="fw-lk-note">
      {icon}
      <div>
        <b>{title}</b>
        <span>{children}</span>
      </div>
    </div>
  )
}

function EveryPaper({ model, page, actions }: { model: LooksModel; page: LooksPage; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const { basics, may } = page
  const ownColour = everybodysLook(page)?.design.colour ?? null
  return (
    <div className="fw-lk-side">
      {basics.missing.length > 0 && (
        <Card header={t('missing.title')} headingLevel={2}>
          <div className="fw-lk-note">
            <Info size={16} aria-hidden />
            <div>
              <b>{t('missing.what')}</b>
              <span>{t('missing.why')}</span>
              <Button size="sm" asChild>
                <Link href={adminHref(model.prefix, `/companies/${encodeURIComponent(basics.companyId)}?tab=legal`)}>{t('missing.add')}</Link>
              </Button>
            </div>
          </div>
        </Card>
      )}
      <Card header={t('every.title')} headingLevel={2}>
        <div className="fw-lk-every">
          <Logo model={model} page={page} actions={actions} />
          {/* Said before the press: these change only with a fresh code. */}
          {(may.branding || model.mayBank) && <p className="fw-adm-hint">{t(!model.mayBank ? 'every.code' : may.branding ? 'every.codeAll' : 'every.codeBank')}</p>}
          <div>
            <span className="fw-lk-label">{t('every.colour')}</span>
            <ColourDots value={basics.colour} label={t('every.colour')} disabled={!may.branding || model.busy !== null} onPick={actions?.onColour} />
            {ownColour && <p className="fw-adm-hint">{t('every.ownColour')}</p>}
          </div>
          <Bank model={model} actions={actions} />
          <Foot key={basics.companyId} words={basics.footWords ?? ''} may={may.foot} busy={model.busy !== null} onSave={actions?.onFoot} />
          <Note icon={<Lock size={16} aria-hidden />} title={t('law.always')}>
            {t('law.alwaysWhat')}
          </Note>
          {basics.inItaly && (
            <Note icon={<FileText size={16} aria-hidden />} title={t('law.file')}>
              {t('law.fileWhat')}
            </Note>
          )}
          {may.branding && (
            <Link className="fw-adm-docs-link" href={`${adminHref(model.prefix, '/documents')}?view=branding&company=${encodeURIComponent(basics.companyId)}`}>
              {t('every.portal')}
            </Link>
          )}
        </div>
      </Card>
    </div>
  )
}

function Logo({ model, page, actions }: { model: LooksModel; page: LooksPage; actions?: LooksActions }) {
  const t = useT('admin-looks')
  const { basics, may } = page
  const src = pictureSrcOf(basics, model.fresh)('LOGO')
  const busy = model.busy === 'logo'
  return (
    <div>
      <span className="fw-lk-label">{t('every.logo')}</span>
      {src ? (
        <div className="fw-lk-logo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={t('every.logoOf', { company: basics.companyName })} />
          {may.branding && (
            <label className={`nds-btn sm fw-lk-file${model.busy ? ' disabled' : ''}`}>
              {busy ? t('every.logoBusy') : t('every.logoChange')}
              <input
                type="file"
                accept={PICTURE_ACCEPT}
                disabled={model.busy !== null}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) actions?.onLogo?.(file)
                }}
              />
            </label>
          )}
        </div>
      ) : may.branding ? (
        <FileDropzone accept={PICTURE_ACCEPT} disabled={model.busy !== null} labels={{ prompt: t('every.logoDrop') }} hint={busy ? t('every.logoBusy') : t('every.logoHint')} onFiles={(files) => files[0] && actions?.onLogo?.(files[0])} />
      ) : (
        <p className="fw-adm-hint">{t('every.logoNone')}</p>
      )}
      {model.logoProblem && (
        <p className="fw-lk-error" role="alert">
          {t(model.logoProblem)}
        </p>
      )}
    </div>
  )
}

function Bank({ model, actions }: { model: LooksModel; actions?: LooksActions }) {
  const t = useT('admin-looks')
  if (model.bank.status === 'hidden') return null
  const kept = model.bank.status === 'ready' ? model.bank.details.bank : null
  // An account of a bank without IBANs is named by its number.
  const iban = kept?.iban ? ibanWords(kept.iban) : (kept?.accountNumber ?? null)
  return (
    <div>
      <span className="fw-lk-label">{t('every.bank')}</span>
      {model.bank.status === 'loading' ? (
        <span className="fw-adm-hint">{t('every.bankLoading')}</span>
      ) : model.bank.status === 'failed' ? (
        <span className="fw-adm-hint">{t('every.bankFailed')}</span>
      ) : model.mayBank ? (
        <button type="button" className="fw-lk-field" disabled={model.busy !== null} onClick={() => actions?.onAskBank?.()}>
          {iban ?? t('every.bankAdd')}
        </button>
      ) : (
        <span className="fw-lk-field still">{iban ?? t('every.bankNone')}</span>
      )}
      {model.bank.status === 'ready' && !iban && <p className="fw-adm-hint">{t('every.bankMissing')}</p>}
    </div>
  )
}

/** The foot words: typed here, kept with "Save" (Enter). */
function Foot({ words, may, busy, onSave }: { words: string; may: boolean; busy: boolean; onSave?: (words: string) => void }) {
  const t = useT('admin-looks')
  // The company is read again with every change of the looks beside it: the words half typed stay.
  const form = useTypedForm<{ readonly foot: string }>({ read: { foot: words }, named: (_, says) => [t('every.foot'), says.foot], onSave: (now) => onSave?.(now.foot.trim()) })
  const typed = form.draft?.foot ?? words
  const changed = typed.trim() !== words.trim()
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (changed && !busy) form.save()
      }}
    >
      <Field label={t('every.foot')}>
        <Input value={typed} maxLength={FOOT_WORDS_MAX} readOnly={!may} placeholder={may ? t('every.footHint') : undefined} onChange={(event) => form.setDraft({ foot: event.target.value })} />
      </Field>
      {changed && (
        <span className="fw-lk-acts fw-lk-save">
          <Button size="sm" type="button" onClick={form.discard}>
            {t('cancel')}
          </Button>
          <Button size="sm" variant="primary" type="submit" disabled={busy}>
            {t('save')}
          </Button>
        </span>
      )}
    </form>
  )
}
