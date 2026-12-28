'use client'
/**
 * MCP.5 — what a person sees when Claude asks to connect: which app, where it returns, which one
 * business, what it may do, and a fresh 2FA code. Presentational only: page.tsx owns the requests,
 * so this renders the same in the page, in tests and in the design lab.
 *
 * MCP full control C4 — when Claude signs in at one business's own Nexus address (/mcp/w/<business>), the business is
 * locked: the form names it and offers no other (the API refuses any other too).
 *
 * C5 — when the app asks for nexus.run, one more tick, unticked to start: Claude may then run the changes the business
 * set to run by rule (auto, inside its limits) without a person. It needs "ask for changes".
 */
import { useId, type FormEvent } from 'react'
import { Check, Plug } from 'lucide-react'
import { Banner, Field, KeyValue } from '@/design-system/components'
import { CodeInput } from '@/design-system/components/CodeInput'
import { Button, Checkbox, Select, Spinner } from '@/design-system/primitives'
import { Hero } from '../../_outside/OutsideFrame'
import { fill } from '../../_outside/teamWords'
import { CONSENT, type ConsentWords } from './consentWords'
import s from '../../_outside/outside.module.css'

export interface ConsentView {
  clientName: string
  redirectHost: string
  loopback: boolean
  scopes: Array<'nexus.read' | 'nexus.write' | 'nexus.run'>
  mfaEnrolled: boolean
  businesses: Array<{ id: string; name: string; canConnect: boolean }>
  /** C4 — the business the connection's address names; `businesses` then holds that one at most. */
  lockedWorkspaceId: string | null
}

export interface ConsentFormProps {
  view: ConsentView
  workspaceId: string
  allowWrite: boolean
  /** C5 — nexus.run: run the changes the business set to run by rule. */
  allowRun: boolean
  code: string
  busy: boolean
  error: string | null
  onWorkspace: (id: string) => void
  onAllowWrite: (allow: boolean) => void
  onAllowRun: (allow: boolean) => void
  onCode: (code: string) => void
  onApprove: () => void
  onDeny: () => void
  words?: ConsentWords
}

export function ConsentForm(props: ConsentFormProps) {
  const { view, words = CONSENT.en } = props
  const app = view.clientName
  const say = (text: string, more: Record<string, string> = {}) => fill(text, { app, ...more })
  const scopesLabel = useId()
  const connectable = view.businesses.filter((business) => business.canConnect)
  const locked = view.lockedWorkspaceId ? view.businesses.find((business) => business.id === view.lockedWorkspaceId) : undefined
  const chosen = connectable.some((b) => b.id === props.workspaceId)
  const held = props.busy ? words.connecting : !chosen ? words.needBusiness : /^\d{6}$/.test(props.code) ? null : words.needCode
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!held) props.onApprove()
  }
  const cancel = <Button size="lg" touch className={s.big} onClick={props.onDeny} heldReason={props.busy ? words.connecting : null}>{words.cancel}</Button>
  return (
    <>
      <Hero icon={<Plug size={24} />} title={say(words.title)} sub={say(view.scopes.includes('nexus.run') ? words.subRun : words.sub)} />
      <form className={s.form} method="post" onSubmit={submit} noValidate aria-busy={props.busy}>
        <p className={s.quiet}>{words.returns} <b>{view.redirectHost}</b></p>
        {view.loopback && <Banner tone="warning">{say(words.loopback)}</Banner>}
        {props.error && <Banner tone="danger">{props.error}</Banner>}
        {!view.mfaEnrolled ? (
          <>
            <Banner tone="warning">{say(words.factorFirst)}</Banner>
            <Button asChild variant="primary" size="lg" touch className={s.big}><a href="/settings/profile">{words.factorB}</a></Button>
            {cancel}
          </>
        ) : connectable.length === 0 ? (
          <><Banner tone="warning">{say(view.lockedWorkspaceId ? words.noneLocked : words.none)}</Banner>{cancel}</>
        ) : (
          <>
            {locked ? (
              <KeyValue items={[{ label: words.business, value: locked.name, hint: say(words.lockedHint, { shop: locked.name }) }]} />
            ) : (
              <Field label={words.business} hint={say(words.oneHint)}>
                <Select touch value={props.workspaceId} onChange={(event) => props.onWorkspace(event.target.value)} disabled={props.busy}>
                  {view.businesses.map((business) => <option key={business.id} value={business.id} disabled={!business.canConnect}>{business.canConnect ? business.name : say(words.needs, { shop: business.name })}</option>)}
                </Select>
              </Field>
            )}
            <div role="group" aria-labelledby={scopesLabel} className={`${s.block} ${s.pad} ${s.form}`}>
              <h2 id={scopesLabel} className={s.h}>{say(words.may)}</h2>
              {/* Always so: said, not a grey tick that nobody can take away. */}
              <ul className={s.lines}><li><Check size={17} className={s.yes} aria-hidden /><span>{words.read}</span></li></ul>
              {view.scopes.includes('nexus.write') && <Checkbox className={s.tick} checked={props.allowWrite} onChange={(event) => props.onAllowWrite(event.target.checked)} disabled={props.busy} label={words.write} />}
              {view.scopes.includes('nexus.run') && view.scopes.includes('nexus.write') && (
                <Checkbox className={s.tick} checked={props.allowWrite && props.allowRun} onChange={(event) => props.onAllowRun(event.target.checked)} disabled={props.busy || !props.allowWrite} label={words.run} />
              )}
            </div>
            {/* The last number does not connect by itself: this page asks for a clear yes. */}
            <CodeInput value={props.code} onChange={props.onCode} label={words.code} hint={words.codeHint} />
            <Button variant="primary" size="lg" touch className={s.big} type="submit" heldReason={held}>{props.busy && <Spinner size={16} />}{props.busy ? words.connecting : words.connect}</Button>
            {cancel}
          </>
        )}
      </form>
    </>
  )
}
