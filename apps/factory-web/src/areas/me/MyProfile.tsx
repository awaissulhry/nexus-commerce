'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ServerCrash } from 'lucide-react'
import { EmptyState } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { PhoneTouchProvider } from '@nexus/ui/patterns'
import type { OfficeMe } from '../../lib/api/office'
import { writeCookie } from '../../lib/cookies'
import { LOCALE_COOKIE, type Locale } from '../../lib/i18n/locales'
import { useT } from '../../lib/i18n/provider'
import { SETUP_PARAM } from '../../lib/session/authenticator-door'
import { useOfficeApi } from '../../lib/session/context'
import { useTheme } from '../../lib/theme/use-theme'
import { StepUpModal } from '../../lib/i18n/ds-parts'
import { isStepUpCancelled, useStepUp } from '../finance/_shared/hooks'
import { cancelTotpSetup, changePassword, confirmTotp, confirmTotpReplace, disableTotp, renewRecoveryCodes, setLocale, signOutHere, startTotpReplace, startTotpSetup } from './me-api'
import { authenticatorAtRest, authenticatorWaits, profileModel, type AuthenticatorCard, type MeProblem, type MyProfileViewModel, type PasswordCard } from './me-model'
import { keepSetup, keptSetup, setupMemory, setupOwnerOf } from './setup-kept'
import { MyProfileView, type MeAction } from './view/MyProfileView'
import { StartPageCard } from '../../shell/scope/start/StartPageCard'
import { MySessions } from './sessions/MySessions'
import { MyData } from './my-data/MyData'

/**
 * The live SCR-007: the person from `GET /auth/office/me` (loaded by the page), drawn by `MyProfileView`. The cards
 * rest on what the API says; a flow (a form open, the set-up, the codes shown once) is this component's own state.
 * After a change the API keeps (language, two-factor), the server's pages load again (`router.refresh()`), so the
 * office speaks the new language and, once two-factor is on, shows the areas the person's roles open.
 */
export function MyProfile({ me, failure }: { me: OfficeMe | null; failure?: string }) {
  return me ? <Profile me={me} /> : <ProfileUnavailable code={failure ?? 'internal'} />
}

function Profile({ me }: { me: OfficeMe }) {
  const router = useRouter()
  const api = useOfficeApi()
  const { mode, setTheme } = useTheme()
  const [language, setLanguage] = useState<{ busy?: boolean; problem?: MeProblem; pending?: Locale }>({})
  const [password, setPassword] = useState<PasswordCard>({ state: 'closed' })
  const [authenticator, setAuthenticator] = useState<AuthenticatorCard | null>(null)
  const [signOut, setSignOut] = useState<MyProfileViewModel['signOut']>()
  // B-W2b-F58: the authenticator card comes first while the roles wait for two-factor, and stays first for this visit (after
  // the code, router.refresh() fills the navigation; the card does not jump away while the recovery codes show).
  const [authenticatorFirst] = useState(() => authenticatorWaits(me.mfa))

  // The new language is the page's once the server's pages came back in it.
  useEffect(() => {
    if (language.pending && me.user.locale === language.pending) setLanguage({})
  }, [me.user.locale, language.pending])

  const base = profileModel(me, mode)
  const model: MyProfileViewModel = {
    ...base,
    locale: language.pending ?? base.locale,
    language: { busy: language.busy, problem: language.problem },
    password,
    authenticator: authenticator ?? authenticatorAtRest(me.mfa),
    signOut,
    autoFocus: true,
    authenticatorFirst,
  }
  const required = me.mfa.required
  const [memory] = useState(setupMemory)
  const owner = setupOwnerOf(me)
  // gh-b-5: Replace authenticator and New recovery codes ask a fresh code (the shared step-up window).
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const stepT = useT('me')
  const atRestOn = (): AuthenticatorCard => authenticatorAtRest(me.mfa)
  const withCode = async <T,>(work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work()
    } catch (error) {
      if (isStepUpCancelled(error)) return null
      throw error
    }
  }

  const forget = (problem: MeProblem) => {
    memory.remove()
    setAuthenticator({ ...authenticatorAtRest(me.mfa), problem } as AuthenticatorCard)
    router.refresh()
  }

  const onAction = async (action: MeAction) => {
    switch (action.type) {
      case 'locale': {
        setLanguage({ busy: true, pending: action.locale })
        const answer = await setLocale(api, action.locale)
        if (!answer.ok) return setLanguage({ problem: answer.problem })
        writeCookie(LOCALE_COOKIE, action.locale)
        return router.refresh()
      }
      case 'theme':
        return setTheme(action.mode)
      case 'password-open':
        return setPassword({ state: 'open' })
      case 'password-cancel':
        return setPassword({ state: 'closed' })
      case 'password': {
        setPassword({ state: 'open', busy: true })
        const answer = await changePassword(api, action)
        return setPassword(answer.ok ? { state: 'closed', done: { sessionsEnded: answer.value.sessionsEnded } } : { state: 'open', problem: answer.problem })
      }
      case 'totp-setup': {
        setAuthenticator({ state: 'off', required, busy: true })
        const answer = await startTotpSetup(api)
        if (answer.ok) keepSetup(memory, owner, { replace: false }, Date.now())
        return setAuthenticator(answer.ok ? { state: 'setup', key: answer.value } : { state: 'off', required, problem: answer.problem })
      }
      case 'totp-cancel': {
        const setup = model.authenticator
        // "Cancel" of "Turn off": nothing was begun.
        if (setup.state !== 'setup') return setAuthenticator(null)
        memory.remove()
        // First the answer, then the card at rest: a new set-up pressed at once must not lose its key to this one.
        setAuthenticator({ ...setup, busy: true, problem: null })
        // Not heard (no network): the key that waits is good for an hour only.
        await cancelTotpSetup(api)
        setAuthenticator(null)
        // The page reads again that none waits.
        return router.refresh()
      }
      case 'totp-replace': {
        const card = atRestOn()
        if (card.state !== 'on') return
        setAuthenticator({ ...card, busy: true })
        const answer = await withCode(() => startTotpReplace(api, guard))
        if (answer === null) return setAuthenticator(null)
        if (answer.ok) keepSetup(memory, owner, { replace: true }, Date.now())
        return setAuthenticator(answer.ok ? { state: 'setup', replace: true, key: answer.value } : { ...card, problem: answer.problem })
      }
      case 'codes-renew': {
        const card = atRestOn()
        if (card.state !== 'on') return
        setAuthenticator({ ...card, busy: true })
        const answer = await withCode(() => renewRecoveryCodes(api, guard))
        if (answer === null) return setAuthenticator(null)
        return setAuthenticator(answer.ok ? { state: 'codes', recoveryCodes: answer.value.recoveryCodes, renewed: true } : { ...card, problem: answer.problem })
      }
      case 'totp-confirm': {
        const setup = model.authenticator
        if (setup.state !== 'setup') return
        setAuthenticator({ ...setup, busy: true, problem: null })
        if (setup.replace) {
          const replaced = await confirmTotpReplace(api, action.code)
          // Nothing waits any more (the new app was accepted and the answer got lost, or it began somewhere else): the card as it is now.
          if (!replaced.ok && replaced.problem === 'changed') return forget(replaced.problem)
          if (!replaced.ok) return setAuthenticator({ ...setup, busy: false, problem: replaced.problem })
          memory.remove()
          return setAuthenticator({ state: 'codes', recoveryCodes: replaced.value.recoveryCodes, replaced: true })
        }
        const answer = await confirmTotp(api, action.code)
        if (!answer.ok && answer.problem === 'changed') return forget(answer.problem)
        if (!answer.ok) return setAuthenticator({ ...setup, busy: false, problem: answer.problem })
        memory.remove()
        setAuthenticator({ state: 'codes', recoveryCodes: answer.value.recoveryCodes })
        // Two-factor is proved on this session now: the office's areas appear.
        return router.refresh()
      }
      case 'codes-saved': {
        const shown = model.authenticator
        const left = shown.state === 'codes' ? shown.recoveryCodes.length : me.mfa.recoveryCodesLeft
        // gh-b-5: after a replace or new codes the card says that, not "switched on"
        if (shown.state === 'codes' && (shown.replaced || shown.renewed)) return setAuthenticator({ state: 'on', required, recoveryCodesLeft: left, replaced: shown.replaced, renewed: shown.renewed })
        return setAuthenticator({ state: 'on', required, recoveryCodesLeft: left, turnedOn: true })
      }
      case 'totp-disable-open':
        return setAuthenticator({ state: 'disable' })
      case 'totp-disable': {
        setAuthenticator({ state: 'disable', busy: true })
        const answer = await disableTotp(api, action.password)
        if (!answer.ok) return setAuthenticator({ state: 'disable', problem: answer.problem })
        setAuthenticator({ state: 'off', required, turnedOff: true })
        return router.refresh()
      }
      case 'sign-out': {
        memory.remove()
        setSignOut({ busy: true })
        const answer = await signOutHere(api)
        // As the top bar's sign-out: the sign-in page (lib/session/server SIGN_IN_PATH, a server-only module).
        if (answer.ok || answer.problem === 'signedOut') return router.replace('/sign-in')
        return setSignOut({ problem: answer.problem })
      }
    }
  }

  // A set-up that waits for its code goes on after a reload (the authenticator app took the phone away); a door that says "set it up" begins it.
  const asked = useSearchParams()?.get(SETUP_PARAM) === '1'
  const begun = useRef(false)
  useEffect(() => {
    const kept = keptSetup(memory, owner, me.mfa, Date.now())
    if (asked) window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`)
    if (authenticator !== null || begun.current) return
    if (kept) return setAuthenticator({ state: 'setup', key: null, ...(kept.replace ? { replace: true } : {}) })
    if (!asked || me.mfa.enabled) return
    begun.current = true
    // One waits already, perhaps with its key in the app since the computer: a new key would make that one useless. The page asks.
    if (me.mfa.setupWaits) return setAuthenticator({ state: 'setup', key: null })
    void onAction({ type: 'totp-setup' })
    // Once for each arrival: what the person does on the page meanwhile is theirs.
  }, [asked])

  return (
    <>
      <MyProfileView model={model} onAction={(action) => void onAction(action)} whereIWork={<StartPageCard />} signedIn={<MySessions />} myData={<MyData />} />
      {/* ds-look-end-2 N3: the window reads the page's phone touch (DS Modal usePhoneTouch), as the page itself (MyProfileView). */}
      <PhoneTouchProvider value>
      <StepUpModal
        open={stepUp.open}
        title={stepT('stepUp.title')}
        sentence={stepUp.sentence ? stepT(stepUp.sentence) : ''}
        busy={stepUp.busy}
        error={stepUp.problem ? stepT(stepUp.problem) : null}
        onSubmit={(code) => void submitStepUp(code)}
        onClose={cancelStepUp}
        confirmLabel={stepT('stepUp.confirm')}
      />
      </PhoneTouchProvider>
    </>
  )
}

/** The person could not be read (the API went away between the office's check and this page). */
function ProfileUnavailable({ code }: { code: string }) {
  const t = useT('shell')
  const router = useRouter()
  return (
    <EmptyState
      icon={<ServerCrash size={28} aria-hidden />}
      title={t('unavailable.api.title')}
      description={t('unavailable.api.body', { code })}
      action={<Button onClick={() => router.refresh()}>{t('unavailable.api.action')}</Button>}
    />
  )
}
