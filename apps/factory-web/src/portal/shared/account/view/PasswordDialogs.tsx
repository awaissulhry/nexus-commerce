'use client'

import { useId, useRef, useState } from 'react'
import { Banner, Field } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { passwordFault, type PasswordFault } from '@nexus/factory-domain/auth/password/rules'
import { Modal, PasswordInput } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { NewPasswordField } from '../../../signin/view/PasswordParts'

/**
 * A customer's person and their own password inside the portal: "Confirm it's you" with it (no mail, no wait; a code by e-mail is one press
 * away), and a new one in ONE window — the password they have now confirms it, so no second window asks. Words: `portal-account`, the new
 * password's rule `portal-signin`.
 */

export function PasswordStepUp({ busy, error, onSubmit, onByCode, onClose }: { readonly busy: boolean; readonly error: string | null; readonly onSubmit: (password: string) => void; readonly onByCode: () => void; readonly onClose: () => void }) {
  const t = useT('portal-account')
  const form = useId()
  const [password, setPassword] = useState('')
  const [missing, setMissing] = useState(false)
  const submit = () => {
    setMissing(password === '')
    if (password !== '' && !busy) onSubmit(password)
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t('stepUp.title')}
      footer={
        <>
          <Button onClick={onClose}>{t('dialog.cancel')}</Button>
          <Button type="submit" form={form} variant="primary" heldReason={busy ? t('stepUp.checking') : null}>
            {t('stepUp.confirm')}
          </Button>
        </>
      }
    >
      <form
        method="post"
        id={form}
        className="fw-pacc-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <p className="fw-pacc-muted">{t('stepUp.passwordSentence')}</p>
        <Field label={t('stepUp.password')} error={missing ? t('stepUp.passwordMissing') : (error ?? undefined)}>
          <PasswordInput
            autoFocus
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => {
              setPassword(event.currentTarget.value)
              setMissing(false)
            }}
          />
        </Field>
        <p>
          <Button variant="link" onClick={onByCode}>
            {t('stepUp.byCode')}
          </Button>
        </p>
      </form>
    </Modal>
  )
}

export interface PasswordDialogModel {
  readonly person: { readonly email: string; readonly displayName: string; readonly companies?: readonly string[] }
  /** The person has a password: the one they have now is asked in the same window. */
  readonly has: boolean
  readonly busy: boolean
  /** What is wrong with the password they have now. */
  readonly currentWrong: string | null
  readonly refused: PasswordFault | null
  readonly failed: string | null
}

export function ChangePasswordDialog({ model, onSave, onClose }: { readonly model: PasswordDialogModel; readonly onSave: (input: { current: string | null; password: string }) => void; readonly onClose: () => void }) {
  const t = useT('portal-account')
  const form = useId()
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [tried, setTried] = useState(false)
  const currentField = useRef<HTMLInputElement>(null)
  const newField = useRef<HTMLInputElement>(null)
  const submit = () => {
    setTried(true)
    if (model.has && current === '') return currentField.current?.focus()
    if (passwordFault(password, model.person)) return newField.current?.focus()
    if (!model.busy) onSave({ current: model.has ? current : null, password })
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t(model.has ? 'password.changeTitle' : 'password.setTitle')}
      footer={
        <>
          <Button onClick={onClose}>{t('dialog.cancel')}</Button>
          <Button type="submit" form={form} variant="primary" heldReason={model.busy ? t('state.saving') : null}>
            {t('password.save')}
          </Button>
        </>
      }
    >
      <form
        method="post"
        id={form}
        className="fw-pacc-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        {/* The password manager keeps the new one under this address. */}
        <input type="email" name="email" autoComplete="username" value={model.person.email} readOnly hidden />
        {model.has && (
          <Field label={t('password.current')} error={tried && current === '' ? t('stepUp.passwordMissing') : (model.currentWrong ?? undefined)}>
            <PasswordInput ref={currentField} autoFocus name="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.currentTarget.value)} />
          </Field>
        )}
        <WithMessages namespaces={['portal-signin']}>
          <NewPasswordField inputRef={newField} touch={false} label={t('password.new')} value={password} onChange={setPassword} person={model.person} tried={tried} refused={model.refused} autoFocus={!model.has} />
        </WithMessages>
        <p className="fw-pacc-muted">{t(model.has ? 'password.changeWhat' : 'password.setWhat')}</p>
        {model.failed ? <Banner tone="danger">{model.failed}</Banner> : null}
      </form>
    </Modal>
  )
}
