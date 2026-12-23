'use client'

import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, HelpCircle, Mail, MailX, Pause, Unplug } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { CodeInput } from '@nexus/ui/components/CodeInput/index'
import { SelectableCardGroup } from '@nexus/ui/components/SelectableCard/index'
import { Button, Checkbox, Input, Select } from '@nexus/ui/primitives'
import { MAILBOX_PORTS, MAILBOX_SERVICES, type MailboxPort, type MailboxProblem, type MailboxService } from '@nexus/factory-domain/email/mailbox'
import { PasswordInput, useDsWords } from '../../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import '../../../../sales/customers/new-brand/new-brand.css'
import type { MailboxState, Tried } from '../api'
import { canAskReturned, NS, otherAddress, passwordHint, serviceWord, type DraftProblems, type MailboxDraft } from '../model'
import { AppPasswordSteps } from './AppPasswordSteps'
import { timeOf } from './ConnectionsHomeView'
import '../home.css'

/**
 * "Connect your mailbox": the address, the app password, one press. The code of the authenticator app is asked inside the window only
 * when the last one no longer holds. What the mail service said stands on top, with what to do; a good test says so in the same window.
 * The password stays in this window's field until the press and is forgotten with it. Fetches nothing.
 */

export interface MailboxWindowModel {
  readonly draft: MailboxDraft
  /** The mailbox that is connected already, or was: "Connect again". */
  readonly again: boolean
  /** KEY: only a new password for the mailbox that is connected. */
  readonly only: 'KEY' | null
  /** The address that is connected now, and how many mails wait for it: from another address they do not go. */
  readonly connected: string | null
  /** Do mails leave from it now? */
  readonly works: boolean
  readonly waiting: number
  readonly mode: MailboxState['mode']
  readonly wrong: DraftProblems
  readonly help: boolean
  readonly asksCode: boolean
  readonly code: string
  readonly codeProblem: string | null
  /** What the mail service said. */
  readonly problem: MailboxProblem | null
  /** Why the app itself could not do it, in words. */
  readonly refused: string | null
  readonly busy: boolean
  readonly done: Tried | null
  readonly now: string
  /** How many things waited for a mailbox (said when it works). */
  readonly waited: number
  /** Asked once, when a mailbox was connected without the tick: shall the app look for mails that came back? */
  readonly asksReturned: boolean
}

export interface MailboxWindowActions {
  readonly onDraft?: (draft: MailboxDraft) => void
  readonly onHelp?: (open: boolean) => void
  readonly onCode?: (code: string) => void
  readonly onSubmit?: () => void
  readonly onWaited?: () => void
  /** "Yes, look for these letters only." */
  readonly onReturned?: () => void
  readonly onClose?: () => void
}

/** What the app reads in the mailbox and what it never does, and that the key could open more: said wherever somebody may say yes to it. */
function WhatItReads() {
  const t = useT(NS)
  return (
    <div className="fw-cnx-reads">
      <ul className="fw-cnx-list">
        {(['only', 'takes', 'never', 'then'] as const).map((line) => (
          <li key={line}>{t(`returned.${line}`)}</li>
        ))}
      </ul>
      <p className="fw-cnx-sub">{t('returned.key')}</p>
    </div>
  )
}

/** What the mail service said, and what to do about it. */
export function ProblemSaid({ service, problem }: { readonly service: MailboxService; readonly problem: MailboxProblem }) {
  const t = useT(NS)
  const who = t(`service.${serviceWord(service)}`)
  return (
    <Banner tone="danger" title={t(`problem.${problem}.title`, { service: who })}>
      {t(`problem.${problem}.do`, { service: who })}
    </Banner>
  )
}

export function MailboxWindow({ model, actions }: { readonly model: MailboxWindowModel; readonly actions?: MailboxWindowActions }) {
  const t = useT(NS)
  const ds = useDsWords()
  const locale = useLocale()
  const { draft, wrong, done } = model
  const set = (patch: Partial<MailboxDraft>) => actions?.onDraft?.({ ...draft, ...patch })
  const top = useRef<HTMLDivElement>(null)
  // Opened again: the address stands there, so the cursor waits in the password.
  const [known] = useState(draft.address !== '')
  // What was said stands above the fields: it comes into view, and the reader hears it.
  useEffect(() => {
    if (model.problem || model.refused) top.current?.scrollIntoView({ block: 'nearest' })
  }, [model.problem, model.refused])

  if (done?.test) {
    return (
      <WindowShell open onClose={() => actions?.onClose?.()} title={t('done.title')} subtitle={done.state.mailbox?.address} icon={CheckCircle2} tone="emerald" act={model.waited > 0 ? { words: t('done.sendWaited', { count: model.waited }), onAct: () => actions?.onWaited?.() } : null} {...(model.waited > 0 ? { leave: t('done.later') } : {})}>
        <div className="fw-cnx-window" role="status">
          <Banner tone="success" title={t(model.mode === 'FAKE' ? 'done.testPractice' : 'done.test', { to: done.test.to })}>
            {t(model.mode === 'FAKE' ? 'done.practice' : 'done.testAt', { at: timeOf(done.test.at, model.now, locale) })}
          </Banner>
          <p>{t('done.from', { address: done.state.mailbox?.address ?? '' })}</p>
          {done.gone > 0 && <p>{t('done.gone', { count: done.gone })}</p>}
          {model.only === 'KEY' && model.mode !== 'FAKE' && draft.service === 'GMAIL' && <p>{t('done.oldKey')}</p>}
          {model.waited > 0 && <p>{t('done.waited', { count: model.waited })}</p>}
        </div>
        {model.asksReturned && (
          <div className="fw-cnx-window">
            {done.state.mailbox?.returned.on ? (
              <p role="status">{t('returned.on')}</p>
            ) : (
              <div className="fw-cnx-ask">
                <span className="fw-cnx-service">
                  <MailX size={18} aria-hidden />
                  <span className="fw-cnx-cell">
                    <b>{t('done.ask')}</b>
                    <span className="fw-cnx-sub">{t('done.askLine')}</span>
                  </span>
                </span>
                <Button type="button" size="sm" disabled={model.busy} onClick={() => actions?.onReturned?.()}>
                  {t('done.askYes')}
                </Button>
              </div>
            )}
          </div>
        )}
      </WindowShell>
    )
  }

  const leaves = otherAddress(draft, model.connected) && model.waiting > 0
  const service = (id: string | null) => id && set({ service: id as MailboxService })
  return (
    <WindowShell
      open
      onClose={() => actions?.onClose?.()}
      title={t(model.only === 'KEY' ? 'connect.titleKey' : model.again ? 'connect.titleAgain' : 'connect.title')}
      subtitle={model.only === 'KEY' ? draft.address : t('connect.subtitle')}
      icon={Mail}
      tone="blue"
      more={<span className="fw-cnx-sub">{t('connect.locked')}</span>}
      act={{ words: t('connect.go'), onAct: () => actions?.onSubmit?.(), busy: model.busy }}
    >
      <form
        method="post"
        className="fw-cnx-window"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault()
          if (!model.busy) actions?.onSubmit?.()
        }}
      >
        <div ref={top} role="alert" className="fw-cnx-said">
          {model.refused ? <Banner tone="danger" title={model.refused} /> : model.problem && <ProblemSaid service={draft.service} problem={model.problem} />}
        </div>
        {model.only === 'KEY' && <p>{model.waiting > 0 ? t('connect.keyKeeps', { count: model.waiting }) : t(model.works ? 'connect.keyStays' : 'connect.keyAgain')}</p>}
        {model.only !== 'KEY' && (
          <SelectableCardGroup
            label={t('connect.which')}
            mode="single"
            minCardWidth="9rem"
            value={draft.service}
            onChange={service}
            labels={ds.selectableCard}
            options={MAILBOX_SERVICES.map((id) => ({ id, title: t(`connect.service.${id}.title`), children: t(`connect.service.${id}.line`) }))}
          />
        )}
        {draft.service === 'OUTLOOK' && <Banner tone="warning" title={t('connect.outlook.title')}>{t('connect.outlook.body')}</Banner>}
        {model.only !== 'KEY' && (
          <Field label={t('connect.address')} hint={t('connect.onlyYou')} error={wrong.address ? t(`connect.wrong.${wrong.address}`) : undefined}>
            <Input type="email" inputMode="email" autoComplete="off" autoFocus={!known} data-autofocus={!known || undefined} value={draft.address} onChange={(event) => set({ address: event.target.value })} />
          </Field>
        )}
        {leaves && <Banner tone="warning" title={t('connect.other.title', { count: model.waiting, address: model.connected ?? '' })}>{t('connect.other.body')}</Banner>}
        {draft.service === 'OTHER' && model.only !== 'KEY' && (
          <div className="fw-cnx-fields">
            <Field label={t('connect.host')} hint={t('connect.hostHint')} error={wrong.host ? t(`connect.wrong.${wrong.host}`) : undefined}>
              <Input autoComplete="off" spellCheck={false} value={draft.host} onChange={(event) => set({ host: event.target.value })} />
            </Field>
            <Field label={t('connect.port')}>
              <Select value={String(draft.port)} onChange={(event) => set({ port: Number(event.currentTarget.value) as MailboxPort })}>
                {MAILBOX_PORTS.map((port) => (
                  <option key={port} value={port}>
                    {port}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        <Field
          label={t(draft.service === 'OTHER' ? 'connect.passwordOther' : 'connect.password')}
          hint={t(passwordHint(draft) ? 'connect.passwordLength' : draft.service === 'GMAIL' ? 'connect.passwordHint' : draft.service === 'OUTLOOK' ? 'connect.passwordHintOutlook' : 'connect.passwordHintOther', { count: draft.password.replace(/\s/g, '').length })}
          error={wrong.password ? t(`connect.wrong.${wrong.password}`) : undefined}
        >
          <PasswordInput autoComplete="new-password" autoFocus={known} data-autofocus={known || undefined} spellCheck={false} value={draft.password} onChange={(event) => set({ password: event.target.value })} />
        </Field>
        {draft.service === 'GMAIL' && (
          <div className="fw-cnx-ask">
            <span className="fw-cnx-service">
              <HelpCircle size={18} aria-hidden />
              <span className="fw-cnx-cell">
                <b>{t('connect.where')}</b>
                <span className="fw-cnx-sub">{t('connect.whereLine')}</span>
              </span>
            </span>
            <Button type="button" size="sm" aria-expanded={model.help} onClick={() => actions?.onHelp?.(!model.help)}>
              {t(model.help ? 'connect.hide' : 'connect.show')}
            </Button>
            {model.help && <AppPasswordSteps />}
          </div>
        )}
        {model.only !== 'KEY' && canAskReturned(draft, model.mode) && (
          <div className="fw-cnx-reads">
            <Checkbox checked={draft.returned} onChange={(event) => set({ returned: event.target.checked })} label={t('connect.returned')} />
            {draft.returned ? <WhatItReads /> : <span className="fw-cnx-sub">{t('connect.returnedLine')}</span>}
          </div>
        )}
        {model.mode !== 'LIVE' && <p className="fw-cnx-sub">{t(`connect.practice.${model.mode}`)}</p>}
        {model.asksCode && <CodeAsked model={model} onCode={actions?.onCode} />}
        {/* Enter in a field does the act too. */}
        <button type="submit" hidden />
      </form>
    </WindowShell>
  )
}

/** The fresh code, asked inside the window that needs it. */
function CodeAsked({ model, onCode }: { readonly model: { readonly code: string; readonly codeProblem: string | null; readonly busy: boolean }; readonly onCode?: ((code: string) => void) | undefined }) {
  const t = useT(NS)
  const ds = useDsWords()
  return (
    <div className="fw-nb-code">
      <CodeInput value={model.code} onChange={(code) => onCode?.(code)} label={t('code.title')} hint={t('code.hint')} error={model.codeProblem} busy={model.busy} autoFocus labels={ds.codeInput} />
    </div>
  )
}

export interface DisconnectModel {
  readonly address: string
  readonly waiting: number
  readonly asksCode: boolean
  readonly code: string
  readonly codeProblem: string | null
  readonly refused: string | null
  readonly busy: boolean
}

/** "Disconnect…": what happens is said before the press; the key cannot come back. */
export function DisconnectWindow({ model, actions }: { readonly model: DisconnectModel; readonly actions?: Pick<MailboxWindowActions, 'onCode' | 'onSubmit' | 'onClose'> }) {
  const t = useT(NS)
  return (
    <WindowShell open onClose={() => actions?.onClose?.()} title={t('disconnect.title')} subtitle={model.address} icon={Unplug} tone="red" act={{ words: t('disconnect.go'), danger: true, busy: model.busy, onAct: () => actions?.onSubmit?.() }}>
      <div className="fw-cnx-window">
        {model.refused && <Banner tone="danger" title={model.refused} />}
        <ul className="fw-cnx-list">
          <li>{t('disconnect.key')}</li>
          <li>{t('disconnect.stops')}</li>
          {model.waiting > 0 && <li>{t('disconnect.waiting', { count: model.waiting })}</li>}
        </ul>
        <p className="fw-cnx-sub">{t('disconnect.back')}</p>
        {model.asksCode && <CodeAsked model={model} onCode={actions?.onCode} />}
      </div>
    </WindowShell>
  )
}

/** "Let the app look for mails that came back": what it may do and what it never does stands before the press. */
export function ReturnedWindow({ model, actions }: { readonly model: Omit<DisconnectModel, 'waiting'>; readonly actions?: Pick<MailboxWindowActions, 'onCode' | 'onSubmit' | 'onClose'> }) {
  const t = useT(NS)
  return (
    <WindowShell open onClose={() => actions?.onClose?.()} title={t('returned.title')} subtitle={model.address} icon={MailX} tone="blue" act={{ words: t('returned.go'), busy: model.busy, onAct: () => actions?.onSubmit?.() }}>
      <div className="fw-cnx-window">
        {model.refused && <Banner tone="danger" title={model.refused} />}
        <WhatItReads />
        {model.asksCode && <CodeAsked model={model} onCode={actions?.onCode} />}
      </div>
    </WindowShell>
  )
}

/** "Pause", when the code is no longer fresh: no mail of the factory leaves until somebody presses "Go on". */
export function PauseWindow({ model, actions }: { readonly model: Omit<DisconnectModel, 'waiting'>; readonly actions?: Pick<MailboxWindowActions, 'onCode' | 'onSubmit' | 'onClose'> }) {
  const t = useT(NS)
  return (
    <WindowShell open onClose={() => actions?.onClose?.()} title={t('pause.title')} subtitle={model.address} icon={Pause} tone="yellow" act={{ words: t('act.pause'), busy: model.busy, onAct: () => actions?.onSubmit?.() }}>
      <div className="fw-cnx-window">
        {model.refused && <Banner tone="danger" title={model.refused} />}
        <p>{t('pause.body')}</p>
        {model.asksCode && <CodeAsked model={model} onCode={actions?.onCode} />}
      </div>
    </WindowShell>
  )
}
