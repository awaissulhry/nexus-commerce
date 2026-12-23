import { color } from '@nexus/ui/tokens/colors'
import { emergencyLink } from '@nexus/factory-domain/safety/incidents/emergency'
import { dirOf, type FloorLocale } from '../../lib/i18n/locales'
import type { Translate } from '../../lib/i18n/messages'

/**
 * The one page a device of the floor keeps for a load while no server answers (the worker shows it, sw/push.ts): the number of this site, shout,
 * try again. In the language of the screen, with no name and nothing of the factory's data, and not the red button: a call can only be kept by the
 * app itself, and this page is not the app. When reports wait on the device it says that they are safe; never of a call for a person hurt that waits:
 * nobody knows of that one. Plain HTML with its own few styles, for nothing else can be loaded then.
 *
 * It looks for the server itself, every five seconds and when the browser says the network is back, and opens the app: a call for help that waits
 * on this device only goes out from there. Once the server answered it asks no more for a minute: a second load would throw away the first one, which
 * a server that has just started may take many seconds for.
 */

const LOOK = `(function(){var busy=false,gone=0;function look(){if(busy||Date.now()-gone<60000)return;busy=true;var stop=window.AbortController?new AbortController():null;var end=setTimeout(function(){if(stop)stop.abort()},4000);fetch('/floor/version',{cache:'no-store',signal:stop?stop.signal:undefined}).then(function(a){if(a.ok){gone=Date.now();location.reload()}}).catch(function(){}).then(function(){clearTimeout(end);busy=false})}addEventListener('online',look);setInterval(look,5000)})()`

export const NO_NETWORK_HEADERS = Object.freeze({
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
})

const plain = (text: string): string => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)

export interface NoNetworkWords {
  readonly title: string
  readonly hurt: string
  readonly shout: string
  readonly again: string
  /** Reports wait on this device; null: none. */
  readonly saved: string | null
}

/**
 * The words, all of them said elsewhere on the floor already. `say(namespace)`: its translator in the language of the screen; `waits`: reports wait here.
 * Null: one of them is not on this device yet (they come in lists): no page then, never one that shows a key.
 */
export function noNetworkWords(say: (namespace: string) => Translate, number: string, waits = false): NoNetworkWords | null {
  let whole = true
  const word = (namespace: string, key: string, params?: Readonly<Record<string, string>>): string => {
    const said = say(namespace)(key, params)
    if (said === key) whole = false
    return said
  }
  const words = {
    title: word('floor-help', 'noNetwork.title'),
    hurt: word('floor-incident', 'emergency.title'),
    shout: word('floor-calls', 'heard.shout', { number }),
    again: word('floor', 'start.retry'),
    saved: waits ? word('floor-help', 'noNetwork.saved') : null,
  }
  return whole ? words : null
}

export function noNetworkPage({ locale, number, words }: { readonly locale: FloorLocale; readonly number: string; readonly words: NoNetworkWords }): string {
  return `<!doctype html>
<html lang="${locale}" dir="${dirOf(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${plain(words.title)}</title>
<style>
*{box-sizing:border-box}
html{color-scheme:light;background:${color.bg};color:${color.text};font:20px/1.5 Inter,system-ui,sans-serif}
html[lang=ur]{line-height:1.9}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;align-content:center;gap:16px;max-width:560px;margin-inline:auto;padding:24px}
h1,p{margin:0}
h1{font-size:28px;line-height:1.3}
strong{display:block;font-size:22px}
a{display:grid;place-items:center;min-height:64px;padding:8px 16px;border-radius:12px;font-weight:700;text-decoration:none}
a:focus-visible{outline:4px solid ${color.text};outline-offset:3px}
.call{min-height:112px;background:${color.dangerStrong};color:${color.textInverse};font-size:56px;line-height:1.1}
.again{background:${color.surface};color:${color.textLink};border:2px solid ${color.textLink}}
</style>
</head>
<body>
<h1>${plain(words.title)}</h1>${words.saved === null ? '' : `\n<p>${plain(words.saved)}</p>`}
<p><strong>${plain(words.hurt)}</strong>${plain(words.shout)}</p>
<a class="call" href="${plain(emergencyLink(number))}" aria-label="${plain(words.shout)}"><bdi dir="ltr">${plain(number)}</bdi></a>
<a class="again" href="">${plain(words.again)}</a>
<script>${LOOK}</script>
</body>
</html>
`
}
