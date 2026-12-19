'use client'
import { forwardRef, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { mergeLabels } from '../lib/labels'
import { Input, type InputProps } from './Input'
import { PASSWORD_INPUT_LABELS, type PasswordInputLabels } from './PasswordInputLabels'
import { ToolbarButton } from './ToolbarButton'

export interface PasswordInputProps extends Omit<InputProps, 'type' | 'trailing'> {
  /** Its words in the person's language. Default English. */
  labels?: Partial<PasswordInputLabels>
}

/**
 * A password field with a show/hide button inside its border (ds-controls PR-A, 2026-12-19; the Factory design's
 * "Password (show/hide)"). It IS `Input` — every prop, size (`xs` / `sm` / `md`), `touch`, `name`, `autoComplete`, the
 * ref on the `<input>` — with `type` password or text. The button is a DS icon toggle: a Tab stop after the text,
 * `aria-pressed` while the password is shown, the eye crossed out then; never a submit (Enter in the field still sends
 * the form). Shown as text, the phone's keyboard does not capitalise or correct it. A switched-off field switches its
 * button off too. On a touch target (`touch`, a phone-touch area) the button is as tall as the field and 44 px wide.
 *
 *   <PasswordInput name="password" autoComplete="current-password" labels={{ show: 'Mostra password' }} />
 */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(function PasswordInput(
  { labels, size = 'md', disabled, fieldClassName, ...rest },
  ref,
) {
  const words = mergeLabels(PASSWORD_INPUT_LABELS, labels)
  const [shown, setShown] = useState(false)
  const icon = size === 'md' ? 15 : 13
  return (
    <Input
      ref={ref}
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      {...rest}
      size={size}
      disabled={disabled}
      fieldClassName={['nds-field-password', fieldClassName ?? ''].filter(Boolean).join(' ')}
      type={shown ? 'text' : 'password'}
      trailing={
        <ToolbarButton
          className="nds-field-reveal"
          size={size === 'md' ? 'md' : 'sm'}
          icon={shown ? <EyeOff size={icon} aria-hidden /> : <Eye size={icon} aria-hidden />}
          label={words.show}
          active={shown}
          disabled={disabled}
          tooltip={false}
          onClick={() => setShown((was) => !was)}
        />
      }
    />
  )
})
