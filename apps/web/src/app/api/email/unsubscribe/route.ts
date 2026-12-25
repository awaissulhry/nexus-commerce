/**
 * The unsubscribe link of our review mails. The mails name this site (`<web>/api/email/unsubscribe?token=…&channel=…`), and no
 * route stood here: the buyer landed on our sign-in page and the mail program's own "Unsubscribe" button did nothing. The
 * server records it and answers with the page to show (GET), or plainly yes or no (POST, RFC 8058 one click).
 */
import { getBackendUrl } from '@/lib/backend-url'
import { BUYER } from '../../../_outside/buyerWords'
import { buyerLang } from '../../../_outside/languages'

export const dynamic = 'force-dynamic'

const target = () => `${(process.env.NEXUS_API_PROXY_TARGET ?? getBackendUrl()).replace(/\/+$/, '')}/api/email/unsubscribe`
/** Who pressed it, for the record the server keeps. */
const buyer = (request: Request) => ({ 'user-agent': request.headers.get('user-agent') ?? '', 'x-forwarded-for': request.headers.get('x-forwarded-for') ?? '' })
/** Our server does not answer: said in the language of the mail (`lang` in its link). Nothing here says that it worked. */
const failed = (request: Request) => { const words = BUYER[buyerLang(new URL(request.url).searchParams.get('lang'), undefined, request.headers.get('accept-language'))]; return new Response(`${words.mails.offTitle}. ${words.downS}`, { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }) }

export async function GET(request: Request): Promise<Response> {
  try {
    const answer = await fetch(`${target()}${new URL(request.url).search}`, { redirect: 'manual', cache: 'no-store', headers: buyer(request) })
    const location = answer.headers.get('location')
    if (location) return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'private, no-store' } })
    return new Response(await answer.text(), { status: answer.status, headers: { 'Content-Type': answer.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'private, no-store' } })
  } catch { return failed(request) }
}

/** The mail program sends the token in the address and only "List-Unsubscribe=One-Click" in the body. */
export async function POST(request: Request): Promise<Response> {
  const query = new URL(request.url).searchParams
  try {
    const answer = await fetch(target(), {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...buyer(request) },
      body: JSON.stringify({ token: query.get('token') ?? undefined, email: query.get('email') ?? undefined, channel: query.get('channel') ?? undefined }),
    })
    const body = (await answer.json().catch(() => ({}))) as { ok?: boolean }
    return Response.json({ ok: body.ok === true }, { status: answer.ok && body.ok === true ? 200 : 400 })
  } catch { return failed(request) }
}
