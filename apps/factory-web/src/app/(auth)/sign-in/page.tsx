import { pageTitle } from '../../../lib/i18n/page-title'
import { cookies } from 'next/headers'
import { Ahead } from '../../../lib/ahead/Ahead'
import { officeNext, TENANT_COOKIE } from '../_auth/auth-model'
import { OfficeAuth } from '../_auth/OfficeAuth'

export const generateMetadata = pageTitle('titles:auth.signIn')

type Search = Promise<Record<string, string | string[] | undefined>>

/**
 * `/sign-in` — where the office sends a person without a session (SCR-001). `?next=<office path>` (glitch hunt B25): the page
 * that sent them here (the office layouts), where the new session goes; anything but an office address of this site is
 * ignored.
 */
export default async function SignInPage({ searchParams }: { searchParams: Search }) {
  const { next } = await searchParams
  return (
    <>
      <OfficeAuth start="sign-in" company={(await cookies()).get(TENANT_COOKIE)?.value ?? ''} next={officeNext(typeof next === 'string' ? next : null)} />
      <Ahead door="office" />
    </>
  )
}
