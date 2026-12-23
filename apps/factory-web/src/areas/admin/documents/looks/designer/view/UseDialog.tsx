'use client'

import { Check, History, Lock, Users } from 'lucide-react'
import { PAPERS, type Paper } from '@nexus/factory-domain/documents/look/papers'
import { Banner } from '@nexus/ui/components'
import { Button, FilterChip, RadioCard } from '@nexus/ui/primitives'
import { Modal } from '../../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../../lib/i18n/provider'
import { saysOf, unsaidOn } from '../model'
import type { DesignerActions, DesignerModel, Whom } from '../state'

/** "Use this look": for whom, and on which papers. The paper it was made on is always one of them. */
export function UseDialog({ model, actions }: { model: DesignerModel; actions?: DesignerActions }) {
  const t = useT('admin-looks')
  const ta = useT('admin')
  const { dialog, read, invoice, shown, paper } = model
  if (!dialog || read.status !== 'ready') return null
  const { page } = read
  const customer = customerOf(model)
  const choices = whomChoices(model)
  const set = (change: Partial<typeof dialog>) => actions?.onDialog?.({ problem: null, ...change })
  const close = () => actions?.onClose?.()
  const says: Readonly<Record<Whom, { title: string; more: string | null }>> = {
    EVERYBODY: { title: t('everybody'), more: t('useIt.everybodyIs', { company: page.basics.companyName }) },
    CUSTOMER: { title: t('useIt.only', { name: customer?.name ?? '' }), more: null },
    INVOICE: { title: t('useIt.invoice'), more: t('useIt.invoiceIs', { name: (invoice ?? shown)?.party.name ?? '' }) },
  }
  const one = dialog.whom === 'INVOICE'
  // Made for one customer: what it says to them would stand on everybody's papers.
  const on = PAPERS.filter((name) => name === paper || dialog.papers.includes(name))
  const told = dialog.whom === 'EVERYBODY' && page.look.party ? saysOf(model.design, on, model.language) : null
  // Words in one language only are left out of a paper in the other one.
  const missing = one ? unsaidOn(model.design, [paper], invoice ? [invoice.language] : undefined) : unsaidOn(model.design, [paper, ...on.filter((name) => name !== paper)])
  // "You can go back": only where the version before is known, the one of these people.
  const back = page.before && ((dialog.whom === 'EVERYBODY' && page.look.scope === 'EVERYBODY') || (dialog.whom === 'CUSTOMER' && page.look.scope === 'CUSTOMER')) ? t('useIt.back', { revision: page.before.revision }) : one ? t('useIt.backOne') : t('useIt.backAny')
  return (
    <Modal
      open
      icon={null}
      title={t('useIt.title')}
      onClose={close}
      footer={
        <>
          <span className="fw-adm-hint fw-lkd-back">{back}</span>
          <span className="fw-lkd-go">
            <Button onClick={close}>{t('cancel')}</Button>
            <Button variant="primary" disabled={model.busy !== null} aria-busy={model.busy === 'use' || undefined} onClick={() => actions?.onUse?.()}>
              <Check size={14} aria-hidden /> {t('useIt.go')}
            </Button>
          </span>
        </>
      }
    >
      <div className="fw-lk-form">
        <fieldset className="fw-lkd-whom">
          <legend className="fw-lk-label">{t('useIt.whom')}</legend>
          {choices.map((whom) => (
            <RadioCard key={whom} name="fw-lkd-whom" title={says[whom].title} description={says[whom].more ?? undefined} selected={dialog.whom === whom} checked={dialog.whom === whom} onChange={() => set({ whom })} />
          ))}
        </fieldset>
        {!one && (
          <div>
            <span className="fw-lk-label">{t('useIt.papers')}</span>
            <div className="fw-lkd-chips">
              {PAPERS.map((other) => {
                const stays = other === paper
                const on = stays || dialog.papers.includes(other)
                return (
                  <FilterChip key={other} checked={on} aria-disabled={stays || undefined} onClick={() => !stays && set({ papers: on ? dialog.papers.filter((entry) => entry !== other) : [...dialog.papers, other] })}>
                    {stays ? <Lock size={11} aria-hidden /> : on ? <Check size={11} aria-hidden /> : null} {t(`paper.${other satisfies Paper}`)}
                  </FilterChip>
                )
              })}
            </div>
          </div>
        )}
        {told && (told.words || told.pictures) && (
          <div className="fw-lk-note" role="status">
            <Users size={16} aria-hidden />
            <div>
              {told.words && <span>{t('useIt.says', { name: page.look.party!.name, words: told.words })}</span>}
              {told.pictures && <span>{t('useIt.pictures', { name: page.look.party!.name })}</span>}
            </div>
          </div>
        )}
        {missing && (
          <Banner
            tone="warning"
            title={t(`useIt.unsaid.${missing.language}`, { paper: t(`paper.${missing.paper}`) })}
            action={
              <Button size="sm" onClick={() => actions?.onWriteOther?.(missing)}>
                {t(`useIt.write.${missing.language}`)}
              </Button>
            }
          />
        )}
        <div className="fw-lk-note">
          <History size={16} aria-hidden />
          <div>
            <span>{one ? t('useIt.nowOne') : t('useIt.now')}</span>
            {!one && page.issuedInvoices > 0 && <b>{t('useIt.old', { count: page.issuedInvoices })}</b>}
          </div>
        </div>
        {dialog.problem && (
          <p className="fw-lk-error" role="alert">
            {ta(dialog.problem)}
          </p>
        )}
      </div>
    </Modal>
  )
}

/** The customer the look could be for: its own, else the one of the paper it is shown with. */
export function customerOf(model: Pick<DesignerModel, 'read' | 'invoice' | 'shown'>): { readonly id: string; readonly name: string } | null {
  return (model.read.status === 'ready' ? model.read.page.look.party : null) ?? model.invoice?.party ?? model.shown?.party ?? null
}

/** For whom it may be used: everybody and a customer by who keeps the looks; this one invoice from its draft. */
export function whomChoices(model: Pick<DesignerModel, 'read' | 'invoice' | 'shown'>): Whom[] {
  if (model.read.status !== 'ready') return []
  const { look, may } = model.read.page
  return [...(may.manage ? (['EVERYBODY', ...(customerOf(model) ? ['CUSTOMER'] : [])] as Whom[]) : []), ...(look.scope === 'PAPER' && model.invoice ? (['INVOICE'] as Whom[]) : [])]
}
