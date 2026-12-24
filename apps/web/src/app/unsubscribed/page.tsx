/**
 * RV.9.5 — Public unsubscribe confirmation page.
 *
 * The API /email/unsubscribe endpoint redirects here after recording
 * the suppression. No auth — anonymous customer landing page.
 *
 * It speaks the language of the mail (`lang`, from the server; without it the browser's) and names the business the mail came
 * from (`from`, a public link of that business). A business that is not known is not named: never another one's name or address.
 */
import { headers } from 'next/headers'

import { getBackendUrl } from '@/lib/backend-url'
import { sellerOf, unsubscribedLanguage, type PublicSeller, type UnsubscribedLanguage } from '@/lib/public-seller'

export const dynamic = 'force-dynamic'

interface PageProps {
  searchParams: Promise<{ channel?: string; lang?: string; from?: string }>
}

const COPY: Record<UnsubscribedLanguage, { title: string; body: string; channelLabel: string; resub: (address: string) => string }> = {
  it: {
    title: 'Iscrizione annullata',
    body: 'Hai annullato l\'iscrizione. Non ti invieremo più email di richiesta recensione.',
    channelLabel: 'Canale',
    resub: (address) => `Per riattivare, scrivi a ${address}.`,
  },
  de: {
    title: 'Abgemeldet',
    body: 'Du hast Dich abgemeldet. Wir senden Dir keine Bewertungsanfragen mehr.',
    channelLabel: 'Kanal',
    resub: (address) => `Zum Wiederanmelden schreibe an ${address}.`,
  },
  fr: {
    title: 'Désinscription confirmée',
    body: 'Tu es désinscrit. Nous ne t\'enverrons plus de demandes d\'avis.',
    channelLabel: 'Canal',
    resub: (address) => `Pour te réinscrire, écris à ${address}.`,
  },
  es: {
    title: 'Suscripción cancelada',
    body: 'Has cancelado la suscripción. No te enviaremos más solicitudes de reseña.',
    channelLabel: 'Canal',
    resub: (address) => `Para reactivar, escribe a ${address}.`,
  },
  en: {
    title: 'Unsubscribed',
    body: 'You\'ve unsubscribed. We won\'t send you any more review request emails.',
    channelLabel: 'Channel',
    resub: (address) => `To re-subscribe, email ${address}.`,
  },
}

/** Asked from the server by the link's business: a name or an address in the page's own address could be anybody's. */
async function readSeller(from: string | undefined): Promise<PublicSeller | null> {
  if (!from) return null
  try {
    const res = await fetch(`${process.env.NEXUS_API_PROXY_TARGET ?? getBackendUrl()}/api/public/seller/${encodeURIComponent(from)}`, { cache: 'no-store' })
    return res.ok ? sellerOf(((await res.json()) as { seller?: unknown }).seller) : null
  } catch { return null }
}

export default async function UnsubscribedPage({ searchParams }: PageProps) {
  const { channel, lang, from } = await searchParams
  const language = unsubscribedLanguage(lang, (await headers()).get('accept-language'))
  const seller = await readSeller(from)
  const copy = COPY[language]
  const channelDisplay = channel === 'all' || !channel ? '—' : channel

  return (
    <div lang={language} className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white border border-default rounded-lg shadow-sm p-8 text-center">
        <div className="text-5xl mb-3">✓</div>
        <h1 className="text-xl font-semibold text-slate-900 mb-2">{copy.title}</h1>
        <p className="text-sm text-slate-600 mb-4">{copy.body}</p>
        <div className="text-xs text-slate-500 border-t border-subtle pt-3 space-y-1">
          <div>
            <span className="text-tertiary">{copy.channelLabel}:</span>{' '}
            <code className="bg-slate-100 px-1 rounded">{channelDisplay}</code>
          </div>
          {seller && <div className="text-tertiary">{copy.resub(seller.email)}</div>}
        </div>
        {seller && <div className="mt-4 text-[10px] tracking-widest text-rose-700 font-bold">{seller.name.toUpperCase()}</div>}
      </div>
    </div>
  )
}
