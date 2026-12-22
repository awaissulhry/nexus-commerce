'use client'

import type { ReactNode } from 'react'
import { useT } from '../../../../../lib/i18n/provider'
import { NS } from '../model'

/**
 * Where the app password is, in three small drawings: the page of the mail service, a switch that must be on, a name to type, the
 * sixteen letters to copy. Drawn here (nobody's logo, nobody's page): the words beside them say what to press. The drawings are
 * decoration for a screen reader; the sentences carry everything.
 */

const text = { fontFamily: 'inherit', fontSize: 9, fill: 'currentColor' } as const
const Frame = ({ children }: { readonly children: ReactNode }) => (
  <svg viewBox="0 0 160 92" aria-hidden="true" focusable="false">
    <rect x="0" y="0" width="160" height="14" fill="var(--nds-surface-sunken)" />
    <circle cx="8" cy="7" r="2.5" fill="var(--nds-border)" />
    <circle cx="16" cy="7" r="2.5" fill="var(--nds-border)" />
    <circle cx="24" cy="7" r="2.5" fill="var(--nds-border)" />
    {children}
  </svg>
)

function SwitchOn({ label, on }: { readonly label: string; readonly on: string }) {
  return (
    <Frame>
      <rect x="10" y="26" width="140" height="30" rx="4" fill="none" stroke="var(--nds-border)" />
      <text x="18" y="44" {...text}>
        {label}
      </text>
      <rect x="120" y="35" width="22" height="12" rx="6" fill="var(--nds-success)" />
      <circle cx="136" cy="41" r="4.5" fill="var(--nds-surface)" />
      <text x="142" y="68" textAnchor="end" fontWeight={600} {...text}>
        {on}
      </text>
    </Frame>
  )
}

function NameIt({ name, make }: { readonly name: string; readonly make: string }) {
  return (
    <Frame>
      <rect x="10" y="24" width="140" height="20" rx="3" fill="none" stroke="var(--nds-primary)" strokeWidth="1.5" />
      <text x="18" y="37.5" {...text}>
        {name}
      </text>
      <rect x="96" y="56" width="54" height="20" rx="10" fill="var(--nds-primary)" />
      <text x="123" y="69" textAnchor="middle" fontWeight={600} {...text} fill="var(--nds-on-primary, var(--nds-surface))">
        {make}
      </text>
    </Frame>
  )
}

function Letters() {
  return (
    <Frame>
      <rect x="10" y="26" width="140" height="44" rx="4" fill="var(--nds-warning-soft)" stroke="var(--nds-border)" />
      <text x="80" y="52" textAnchor="middle" fontWeight={600} {...text} fontSize={10.5} fontFamily="var(--nds-font-mono)">
        abcd efgh ijkl mnop
      </text>
    </Frame>
  )
}

/** The page where Google makes app passwords. */
export const APP_PASSWORDS_PAGE = 'https://myaccount.google.com/apppasswords'
export const TWO_STEP_PAGE = 'https://myaccount.google.com/signinoptions/twosv'

export function AppPasswordSteps() {
  const t = useT(NS)
  const outside = (href: string, words: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {words}
    </a>
  )
  return (
    <>
      <ol className="fw-cnx-steps">
        <li className="fw-cnx-step">
          <SwitchOn label={t('steps.twoStep')} on={t('steps.on')} />
          <b>{t('steps.1.title')}</b>
          <span className="fw-cnx-sub">{t('steps.1.body')}</span>
          {outside(TWO_STEP_PAGE, t('steps.1.open'))}
        </li>
        <li className="fw-cnx-step">
          <NameIt name={t('steps.name')} make={t('steps.make')} />
          <b>{t('steps.2.title')}</b>
          <span className="fw-cnx-sub">{t('steps.2.body')}</span>
          {outside(APP_PASSWORDS_PAGE, t('steps.2.open'))}
        </li>
        <li className="fw-cnx-step">
          <Letters />
          <b>{t('steps.3.title')}</b>
          <span className="fw-cnx-sub">{t('steps.3.body')}</span>
        </li>
      </ol>
      <p className="fw-cnx-sub">{t('steps.company')}</p>
      <p className="fw-cnx-sub">{t('steps.later')}</p>
    </>
  )
}
