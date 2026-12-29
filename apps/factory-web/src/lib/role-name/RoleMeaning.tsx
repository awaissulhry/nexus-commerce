'use client'

import { WithMessages } from '../../record-panels/i18n'
import { useLocale, useT } from '../i18n/provider'
import { roleName } from './role-name'

export interface MeantRole {
  readonly key: string
  readonly name: string
  readonly description: string | null
  readonly system: boolean
  /** The role it was copied from (a role of the office's own). */
  readonly like: { readonly key: string; readonly name: string } | null
}

/**
 * What a role means, in one line and in the reader's language: a ready-made role by the words of Admin › Roles (the server keeps them in English),
 * one that the office made as the office wrote it. `own`: the sentence of an own role ("Its rights are like: …").
 */
export function RoleMeaning({ role, own }: { readonly role: MeantRole | null; readonly own: (like: string) => string }) {
  return role ? (
    <WithMessages namespaces={['admin']}>
      <Line role={role} own={own} />
    </WithMessages>
  ) : null
}

function Line({ role, own }: { readonly role: MeantRole; readonly own: (like: string) => string }) {
  const t = useT('admin')
  const locale = useLocale()
  const key = `roles.system.${role.key}.description`
  const word = role.system ? t(key) : key
  const said = [word === key ? role.description?.trim() || null : word, role.like ? own(roleName(role.like, locale)) : null].filter(Boolean).join(' ')
  return said ? <>{said}</> : null
}
