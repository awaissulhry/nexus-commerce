'use client'

import { Phone, Send } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { CodeInput } from '@nexus/ui/components/CodeInput/index'
import { Checkbox } from '@nexus/ui/primitives'
import { useDsWords } from '../../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import type { Waited } from '../api'
import { NS } from '../model'
import '../../../../sales/customers/new-brand/new-brand.css'
import '../home.css'

/**
 * "Send them…": what was made while no mail could go, looked at first, then sent in one press. The links are ticked; a paper is not (it
 * may have been given by hand). A link given by hand stops when the new one goes, and the window says it before the press.
 */

export interface WaitedWindowModel {
  readonly waited: Waited
  readonly ticked: ReadonlySet<string>
  readonly asksCode: boolean
  readonly code: string
  readonly codeProblem: string | null
  readonly refused: string | null
  readonly busy: boolean
  /** While they go: how many went. */
  readonly gone: number | null
}

export interface WaitedWindowActions {
  readonly onTick?: (id: string, on: boolean) => void
  readonly onCode?: (code: string) => void
  readonly onSubmit?: () => void
  readonly onClose?: () => void
}

const PAPER_KINDS = ['QUOTE', 'CONFIRMATION', 'INVOICE', 'PURCHASE_ORDER'] as const

export function WaitedWindow({ model, actions }: { readonly model: WaitedWindowModel; readonly actions?: WaitedWindowActions }) {
  const t = useT(NS)
  const ds = useDsWords()
  const locale = useLocale()
  const { waited, ticked } = model
  const day = (at: string) => formatDate(at, { locale })
  const count = ticked.size
  // A new link goes with an invitation, a quote and a purchase order: one given by hand stops.
  const anyLink = waited.people.some((person) => ticked.has(person.invitationId)) || waited.papers.some((paper) => paper.newLink && ticked.has(paper.id))
  return (
    <WindowShell
      open
      onClose={() => actions?.onClose?.()}
      title={t('waited.title')}
      subtitle={t('waited.subtitle')}
      icon={Send}
      tone="blue"
      size="lg"
      act={{ words: model.gone !== null ? t('waited.going', { gone: model.gone, count }) : count === 0 ? t('waited.goNone') : t('waited.go', { count }), held: count === 0 ? t('waited.none') : null, busy: model.busy, onAct: () => actions?.onSubmit?.() }}
    >
      <div className="fw-cnx-window">
        {model.refused && <Banner tone="danger" title={model.refused} />}
        {waited.people.length > 0 && (
          <section aria-label={t('waited.links')}>
            <b>{t('waited.links')}</b>
            <ul className="fw-cnx-picks">
              {waited.people.map((person) => (
                <li key={person.invitationId}>
                  <Checkbox checked={ticked.has(person.invitationId)} disabled={person.blocked} onChange={(event) => actions?.onTick?.(person.invitationId, event.target.checked)} label={person.party ? t('waited.person', { name: person.name, party: person.party.name }) : person.name} />
                  <span className="fw-cnx-sub">{person.blocked ? t('waited.blocked', { email: person.email }) : t('waited.since', { email: person.email, date: day(person.since) })}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {PAPER_KINDS.map((kind) => {
          const papers = waited.papers.filter((paper) => paper.kind === kind)
          return (
            papers.length > 0 && (
              <section key={kind} aria-label={t(`waited.paperKind.${kind}`)}>
                <b>{t(`waited.paperKind.${kind}`)}</b>
                <p className="fw-cnx-sub">{t('waited.papersLine')}</p>
                <ul className="fw-cnx-picks">
                  {papers.map((paper) => (
                    <li key={paper.id}>
                      <Checkbox checked={ticked.has(paper.id)} disabled={paper.to === null || paper.blocked} onChange={(event) => actions?.onTick?.(paper.id, event.target.checked)} label={t('waited.paper', { number: paper.number, customer: paper.party })} />
                      <span className="fw-cnx-sub">{!paper.to ? t('waited.noAddress') : paper.blocked ? t('waited.blocked', { email: paper.to }) : t('waited.since', { email: paper.to, date: day(paper.since) })}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )
          )
        })}
        {anyLink && <p className="fw-cnx-sub">{t('waited.oldLink')}</p>}
        {waited.ended > 0 && <p className="fw-cnx-sub">{t('waited.ended', { count: waited.ended })}</p>}
        {model.asksCode && (
          <div className="fw-nb-code">
            <span className="fw-nb-login-words">
              <b>{t('code.title')}</b>
              <span>{t('code.hint')}</span>
            </span>
            <CodeInput value={model.code} onChange={(code) => actions?.onCode?.(code)} label={t('code.title')} hint={null} error={model.codeProblem} busy={model.busy} autoFocus labels={ds.codeInput} />
          </div>
        )}
      </div>
    </WindowShell>
  )
}

export interface CodeToTell {
  readonly name: string
  readonly code: string
}

/** The codes that go with the invitations just mailed: the mail stays readable in this mailbox, so each person is told theirs by voice. Said once. */
export function CodesWindow({ codes, onClose }: { readonly codes: readonly CodeToTell[]; readonly onClose?: () => void }) {
  const t = useT(NS)
  return (
    <WindowShell open onClose={() => onClose?.()} title={t('codes.title', { count: codes.length })} subtitle={t('codes.subtitle')} icon={Phone} tone="orange" act={null}>
      <div className="fw-cnx-window">
        <p>{t('codes.why')}</p>
        <ul className="fw-cnx-picks">
          {codes.map((entry) => (
            <li key={`${entry.name} ${entry.code}`}>
              <span>{entry.name}</span> <strong dir="ltr">{entry.code}</strong>
            </li>
          ))}
        </ul>
      </div>
    </WindowShell>
  )
}
