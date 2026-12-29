import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import type { Answer } from '../../../../../lib/i18n/word-lists.browser'
import { readList } from '../../../../../lib/i18n/word-lists'
import { speaks, wordsVersion } from '../../../../../lib/i18n/word-version'
import { packOf } from '../../../packs'

/**
 * `/words/<version>/<language>/<list>.json` — one word list for the browser (lib/i18n/word-lists.browser.ts), flat, with the version of the app that says
 * it: `{"version": "…", "words": {"nav.admin.users": "Users", …}}`. The app's own words, nothing of anybody's work; signed in or not, as the programs that
 * held all of them until now. With this build's version the answer holds for good; a tab of another build gets this build's words, sees that by the version
 * and says so, and keeps none of them. A list nobody wrote is an empty one. `~<pack>.json` answers the lists of a pack at once (../../../packs.ts):
 * `{"version": "…", "lists": {"floor": {…}, …}}`.
 */
export async function GET(request: Request, { params }: { params: Promise<{ version: string; language: string; list: string }> }): Promise<Response> {
  const { version, language, list } = await params
  if (!list.endsWith('.json') || !speaks(language)) return new Response(null, { status: 404 })
  const name = list.slice(0, -'.json'.length)
  const pack = packOf(name)
  const words = pack ? undefined : readList(language, name)
  const answer = pack ? { version: wordsVersion(), lists: Object.fromEntries(pack.map((list) => [list, readList(language, list) ?? {}])) } : words ? answerOf(words) : null
  const how = wayOf(request.headers.get('accept-encoding') ?? '')
  const body = answer ? await packed(`${language}/${name}`, answer, how) : JSON.stringify(answerOf({}))
  return new Response(body, {
    headers: {
      'content-type': 'application/json',
      'cache-control': version === wordsVersion() ? 'public, max-age=31536000, immutable' : 'no-store',
      vary: 'accept-encoding',
      ...(answer && how !== 'plain' ? { 'content-encoding': how } : {}),
    },
  })
}

const answerOf = (words: Answer['words']): Answer => ({ version: wordsVersion(), words })

/** The smallest way this browser takes. Next packs its pages and programs by itself, but not what a route like this one answers. */
type Way = 'br' | 'gzip' | 'plain'
const wayOf = (accepts: string): Way => (/\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : 'plain')
const PACK: Readonly<Record<Exclude<Way, 'plain'>, (text: string) => Promise<Buffer>>> = {
  br: (text) => promisify(brotliCompress)(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT } }),
  gzip: (text) => promisify(gzip)(text),
}
/** Each list is packed once, then kept: the words of a build never change, and there is a fixed number of them. */
const PACKED = new Map<string, Promise<Uint8Array<ArrayBuffer>>>()
function packed(name: string, answer: object, how: Way): Promise<Uint8Array<ArrayBuffer>> | string {
  if (how === 'plain') return JSON.stringify(answer)
  const key = `${how} ${name}`
  let ready = PACKED.get(key)
  if (!ready) PACKED.set(key, (ready = PACK[how](JSON.stringify(answer)).then((bytes) => new Uint8Array(bytes))))
  return ready
}
