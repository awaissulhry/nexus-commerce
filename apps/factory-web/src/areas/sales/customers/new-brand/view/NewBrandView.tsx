'use client'

import { useId, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Bell, Check, CheckCircle2, Info, Send, Users } from 'lucide-react'
import { Banner, Disclosure, Field } from '@nexus/ui/components'
import { CodeInput } from '@nexus/ui/components/CodeInput/index'
import { Button, Checkbox, Input, SegmentedControl, Select } from '@nexus/ui/primitives'
import { useDsWords } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import type { Problems } from '../../../../parties/_shared/model'
import { CountrySelect, IdentityFields } from '../../../../parties/_shared/view/dialogs'
import type { Look, Ready } from '../api'
import { asksCode, calledName, givesLogin, inFold, LOGIN_ROLES, loginStop, missingOf, NS, TYPES, type NewBrandDraft } from '../model'
import '../../../../parties/_shared/parties.css'
import '../new-brand.css'

/**
 * "New brand" — one window: the brand (or a shop, a club, one rider), the person who orders, a tick for the login, the code of the
 * authenticator app when the last one is older than 5 minutes, and a fold for what may wait. What is missing stands in the window with
 * the button that solves it (the portal rules); a brand or an address that is known shows while typing. Fetches nothing.
 */

export interface NewBrandModel {
  readonly open: boolean
  readonly draft: NewBrandDraft
  readonly ready: Ready | null
  readonly look: Look | null
  readonly problems: Problems
  /** The person pressed once: every problem shows. */
  readonly tried: boolean
  /** What the press answered: at a field, or above everything. */
  readonly refused: { readonly field: string | null; readonly key: string } | null
  readonly code: string
  /** Why the code was not taken, in words. */
  readonly codeProblem: string | null
  readonly busy: boolean
  readonly companies: ReadonlyArray<{ readonly id: string; readonly name: string }>
  readonly asked: 'no' | 'going' | 'yes'
  /** The page of the portal rules (Read and publish…). */
  readonly rulesHref: string
  readonly hrefOf: (partyId: string, customer: boolean) => string
}

export interface NewBrandActions {
  readonly onDraft?: (draft: NewBrandDraft) => void
  readonly onCode?: (code: string) => void
  readonly onAsk?: () => void
  readonly onSubmit?: () => void
  readonly onClose?: () => void
}

const TITLE = { BRAND: 'title', SHOP: 'titleShop', RIDER: 'titleRider' } as const

/** One line of the window's facts: a mark and a sentence. */
export function Fact({ icon, good = false, children }: { readonly icon: ReactNode; readonly good?: boolean; readonly children: ReactNode }) {
  return (
    <li className={`fw-nb-fact${good ? ' is-good' : ''}`}>
      <span aria-hidden>{icon}</span>
      <span>{children}</span>
    </li>
  )
}

/** What the press still needs, right beside the button that waits for it. */
export function Missing({ children }: { readonly children: ReactNode }) {
  return (
    <span className="fw-nb-missing" role="status">
      {children}
    </span>
  )
}

export function NewBrandView({ model, actions }: { readonly model: NewBrandModel; readonly actions?: NewBrandActions }) {
  const t = useT(NS)
  const p = useT('parties')
  const roles = useT('portal-access')
  const ds = useDsWords()
  const loginId = useId()
  const { draft, ready, look, problems } = model
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [changing, setChanging] = useState(false)
  const [fold, setFold] = useState(false)
  const leave = (field: string) => setLeft((now) => new Set(now).add(field))
  const set = (patch: Partial<NewBrandDraft>) => actions?.onDraft?.({ ...draft, ...patch })
  const setPerson = (patch: Partial<NewBrandDraft['person']>) => set({ person: { ...draft.person, ...patch } })
  /** A field's problem, once it was left or the window was pressed; what the press answered stands there too. */
  const own = (field: string): string | undefined => {
    if (model.refused?.field === field) return t(model.refused.key)
    const problem = problems[field]
    return problem && (model.tried || left.has(field)) ? t(problem.key, problem.params) : undefined
  }
  const shared = (field: string): string | undefined => {
    if (model.refused?.field === field) return t(model.refused.key)
    const problem = problems[field]
    return problem && (model.tried || left.has(field)) ? p(problem.key, problem.params) : undefined
  }
  const name = calledName(draft)
  const brand = draft.name.trim() || t(TITLE[draft.type]).toLowerCase()
  const stop = loginStop(ready)
  const gives = givesLogin(draft, ready)
  const wantsCode = asksCode(draft, ready) || model.codeProblem !== null
  const taken = draft.person.email.trim() !== '' && look !== null && look.address !== 'NONE' ? look.address : null
  const count = Object.keys(problems).length
  const foldOpen = fold || (model.tried && inFold(problems)) || (model.refused?.field?.startsWith('identity.') ?? false)
  // What is missing stands beside the button; the button waits for the code, for another address, and after a press for the red lines.
  const missing = missingOf(draft, look, ready, wantsCode, model.code)
  const waits = (taken !== null && draft.login && stop === null) || (model.tried && count > 0) || (gives && wantsCode && model.code.length < 6)
  const held = missing && waits ? t(missing) : null
  const words = gives ? t(draft.type === 'BRAND' ? 'go.both' : 'go.bothOther') : t(`go.${draft.type}`)
  const foot = missing ? null : gives ? t(ready?.mailReady ? 'foot.byMail' : 'foot.byHand', { name }) : draft.login && stop === null ? t('foot.noLogin') : null
  const italian = draft.country === 'IT'
  const setAddress = (patch: Partial<NewBrandDraft['address']>) => set({ address: { ...draft.address, ...patch } })
  return (
    <WindowShell
      open={model.open}
      onClose={() => actions?.onClose?.()}
      icon={Users}
      tone="blue"
      title={t(TITLE[draft.type])}
      subtitle={t('sub')}
      width={760}
      more={foot ? <span className="fw-nb-foot">{foot}</span> : undefined}
      before={missing ? <Missing>{t(missing)}</Missing> : undefined}
      act={{ words, onAct: () => actions?.onSubmit?.(), held, busy: model.busy, icon: <Check size={14} aria-hidden /> }}
    >
      <form
        className="fw-nb"
        onSubmit={(event) => {
          event.preventDefault()
          if (!held && !model.busy) actions?.onSubmit?.()
        }}
      >
        {model.refused && model.refused.field === null && <Banner tone="danger" title={t(model.refused.key)} />}
        <div className="fw-nb-row is-name">
          <Field label={t(`name.${draft.type}`)} required error={own('name')}>
            <Input autoFocus value={draft.name} autoComplete="off" onChange={(event) => set({ name: event.target.value })} onBlur={() => leave('name')} />
          </Field>
          <Field label={t('country')} error={own('country')}>
            <CountrySelect value={draft.country} onChange={(country) => set({ country })} />
          </Field>
        </div>
        {(look?.parties ?? []).map((party) => (
          <Banner
            key={party.id}
            tone="warning"
            title={t('known.one', { name: party.name })}
            action={
              <Button size="sm" asChild>
                <Link href={model.hrefOf(party.id, party.customer)}>{t('known.open')}</Link>
              </Button>
            }
          >
            {party.code} · {party.country} · {t('known.hint')}
          </Banner>
        ))}
        <div>
          <SegmentedControl ariaLabel={t('type.aria')} value={draft.type} onChange={(value) => set({ type: value as NewBrandDraft['type'] })} options={TYPES.map((type) => ({ value: type, label: t(`type.${type}`) }))} />
        </div>

        <fieldset className="fw-nb-part">
          <legend>{t('person')}</legend>
          <div className="fw-nb-row">
            <Field label={t('personName')} error={own('person.name')}>
              <Input value={draft.person.name} placeholder={draft.type === 'RIDER' ? draft.name : undefined} autoComplete="off" onChange={(event) => setPerson({ name: event.target.value })} onBlur={() => leave('person.name')} />
            </Field>
            <Field label={t('email')} error={taken ? undefined : own('person.email')}>
              <Input type="email" value={draft.person.email} autoComplete="off" onChange={(event) => setPerson({ email: event.target.value })} onBlur={() => leave('person.email')} />
            </Field>
          </div>
          {taken && (
            <>
              <Banner tone="warning" title={t(`taken.${taken}`)}>
                {t('taken.hint')}
              </Banner>
              <ul className="fw-nb-facts">
                <Fact icon={<Info size={15} />}>{t('taken.quiet')}</Fact>
              </ul>
            </>
          )}
          <div className="fw-nb-row">
            <Field label={t('phone')} error={own('person.phone')}>
              <Input type="tel" value={draft.person.phone} autoComplete="off" onChange={(event) => setPerson({ phone: event.target.value })} onBlur={() => leave('person.phone')} />
            </Field>
            <Field label={t('language')}>
              <Select value={draft.person.language} onChange={(event) => setPerson({ language: event.target.value === 'en' ? 'en' : 'it' })}>
                <option value="it">{t('lang.it')}</option>
                <option value="en">{t('lang.en')}</option>
              </Select>
            </Field>
          </div>
        </fieldset>

        {stop === 'rules' && ready && (
          <Banner
            tone="warning"
            title={t('rules.title')}
            action={
              ready.mayPublish ? (
                <Button size="sm" asChild>
                  <a href={model.rulesHref} target="_blank" rel="noopener">
                    {t('rules.publish')}
                  </a>
                </Button>
              ) : ready.ask && model.asked !== 'yes' ? (
                <Button size="sm" onClick={() => actions?.onAsk?.()} heldReason={model.asked === 'going' ? t('rules.asking') : null}>
                  <Send size={13} aria-hidden /> {t('rules.ask', { name: ready.ask.name })}
                </Button>
              ) : undefined
            }
          >
            {t('rules.body')} {ready.mayPublish ? null : ready.ask ? (model.asked === 'yes' ? t('rules.asked', { name: ready.ask.name }) : null) : t('rules.nobody')}
          </Banner>
        )}

        {stop === 'right' ? (
          <p className="fw-nb-hint">{t('login.noRight')}</p>
        ) : (
          <div className={`fw-nb-login${gives ? ' is-on' : ''}`}>
            <Checkbox
              id={loginId}
              checked={draft.login && stop === null}
              disabled={stop !== null}
              onChange={(event) => set({ login: event.target.checked })}
              label={
                <span className="fw-nb-login-words">
                  <b>{name ? t('login.tick', { name }) : t('login.tickNobody')}</b>
                  <span>
                    {stop === 'rules'
                      ? t('login.later')
                      : !draft.login
                        ? null
                        : !gives
                          ? t('login.needs')
                          : draft.roleKey === LOGIN_ROLES[0]
                            ? t('login.admin', { name, brand })
                            : t('login.other', { name, brand, line: roles(`roleLine.${draft.roleKey}`) })}
                  </span>
                </span>
              }
            />
            {gives && (
              <Button size="sm" variant="quiet" aria-expanded={changing} onClick={() => setChanging((now) => !now)}>
                {t('login.change')}
              </Button>
            )}
            {gives && changing && (
              <Field label={t('login.mayDo', { name })} hint={roles(`roleLine.${draft.roleKey}`)} className="fw-nb-login-role">
                <Select value={draft.roleKey} onChange={(event) => set({ roleKey: event.target.value })}>
                  {LOGIN_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {roles(`role.${role}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        )}
        {stop === 'rules' && ready && (
          <ul className="fw-nb-facts">
            <Fact good icon={<CheckCircle2 size={15} />}>
              {t('rules.canMake')}
            </Fact>
            {!ready.mayPublish && <Fact icon={<Info size={15} />}>{t('rules.owner')}</Fact>}
            {name && draft.person.email.trim() !== '' && <Fact icon={<Bell size={15} />}>{t('rules.bell', { name })}</Fact>}
          </ul>
        )}

        {gives && wantsCode && (
          <div className="fw-nb-code">
            <CodeInput value={model.code} onChange={(code) => actions?.onCode?.(code)} label={t('code.title')} hint={t('code.hint')} error={model.codeProblem} busy={model.busy} labels={ds.codeInput} />
          </div>
        )}

        <Disclosure open={foldOpen} onToggle={(event) => setFold(event.currentTarget.open)} summary={<>{t('more')} · {t('moreLater')}</>}>
          <div className="fw-nb-fold-body">
            {model.companies.length > 1 && (
              <Field label={t('belongs')}>
                <Select value={draft.companyId ?? ''} onChange={(event) => set({ companyId: event.target.value === '' ? null : event.target.value })}>
                  {ready?.everyCompany !== false && <option value="">{t('everyCompany')}</option>}
                  {model.companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <IdentityFields
              draft={{ ...draft.identity, country: draft.country }}
              prefix="identity."
              withCountry={false}
              undecided={{ on: !draft.withTax, onChange: (none) => set({ withTax: !none }) }}
              shown={shared}
              leave={leave}
              onChange={(identity) => set({ identity, withTax: true })}
            />
            <fieldset className="fw-nb-part">
              <legend>{t('address.title')}</legend>
              <p className="fw-nb-hint">{t('address.hint')}</p>
              <Field label={p('field.line1')} error={shared('address.line1')}>
                <Input value={draft.address.line1} onChange={(event) => setAddress({ line1: event.target.value })} onBlur={() => leave('address.line1')} />
              </Field>
              <div className="fw-nb-row is-three">
                <Field label={p(italian ? 'field.cap' : 'field.postalCode')} error={shared('address.postalCode')}>
                  <Input value={draft.address.postalCode} onChange={(event) => setAddress({ postalCode: event.target.value })} onBlur={() => leave('address.postalCode')} />
                </Field>
                <Field label={p('field.city')} error={shared('address.city')}>
                  <Input value={draft.address.city} onChange={(event) => setAddress({ city: event.target.value })} onBlur={() => leave('address.city')} />
                </Field>
                <Field label={p(italian ? 'field.provinceIt' : 'field.province')} error={shared('address.province')}>
                  <Input value={draft.address.province} maxLength={italian ? 2 : 40} onChange={(event) => setAddress({ province: italian ? event.target.value.toUpperCase() : event.target.value })} onBlur={() => leave('address.province')} />
                </Field>
              </div>
            </fieldset>
            <Field label={t('paymentTerms')} hint={t('paymentHint')} error={own('paymentTerms')}>
              <Input value={draft.paymentTerms} maxLength={500} onChange={(event) => set({ paymentTerms: event.target.value })} onBlur={() => leave('paymentTerms')} />
            </Field>
          </div>
        </Disclosure>
      </form>
    </WindowShell>
  )
}
