'use client'
/** The sign-in inside the layer of `SignedOut`: the same form as the page `/login`, but it goes nowhere: the page behind it comes back. */
import { useState } from 'react'
import { SignIn } from '@/app/login/SignIn'
import { teamLang } from '@/app/_outside/languages'

const kept = () => { try { return localStorage.getItem('nexus:locale') } catch { return null } }
export default function SignInAgain({ mail }: { mail: string | null }) {
  const [lang] = useState(() => teamLang(kept()))
  return <SignIn lang={lang} next={null} newPassword={false} again={{ mail }} />
}
