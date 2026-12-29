import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * When the server did not answer, nobody knows whether it was done: the act may have arrived, and only its answer was lost. So no sentence for a silent server says
 * "nothing was saved". The true ones say that no answer came, and what to do: check the connection, try again (the same press again is done once: lib/api/same-press.ts).
 */

/** Sentences that may say it, each with why it is true there. */
const TRUE_HERE: Readonly<Record<string, string>> = {
  'admin-integration-health aih.reason.account_disabled': 'we ourselves did not send it',
  'admin-integration-health aih.reason.account_paused': 'we ourselves did not send it',
  'admin-integration-health aih.test.refused.gateway_unavailable': 'the server says so: refused before it was sent',
  'complaints offline.body': 'the page holds the changes back while the browser has no network',
  'finance problem.write.sdiPaused': 'the server says so: the way out is switched off',
  'floor-incident sent.waits': 'it waits in the tablet and goes when the network is back',
  'floor-scans stack.failed': 'the scans stay in the tablet',
  'floor-warehouse delivery.refused.unavailable': 'the server says so: its code',
  'floor-warehouse pallet.refused.unavailable': 'the server says so: its code',
  'floor-warehouse returns.refused.unavailable': 'the server says so: its code',
  'floor frame.moveHeld': 'a page that is not opened',
  'home-mywork push.unavailableBody': 'the server says so: the service is not connected',
  'link-claim problem.readBody': 'the page could not be read, so nothing could be sent from it',
  'link-invite problem.readBody': 'the page could not be read, so nothing could be changed from it',
  'link-measure problem.unavailableBody': 'not twice',
  'link-tracking state.error.body': 'the page only reads',
  'orders problem.write.sdiPaused': 'the server says so: the way out is switched off',
  'pack-window problem.lost': 'not twice',
  'parties vies.refused': 'the server says so: nobody was asked',
  'plant-chemicals problem.read': 'the page could not be read',
  'portal-ordering refusal.unavailable': 'what was typed is still there',
  'portal-production bulk.failed.unavailable': 'not twice',
  'products-bom-depth hold.offline': 'the button waits while the browser has no network',
  'products-cost problem.unavailable': 'the server says so: it went wrong there, and it took all back',
  'products-route problem.unavailable': 'the server says so: it went wrong there, and it took all back',
  'quality-check pressFailed': 'not twice',
  'say-protection problem.lost': 'not twice',
  'shell mailNow.not.NO_ANSWER': 'the server says so: the post did not take the mail, which waits',
  'shipping-delivery rl.offline': 'the button waits while the browser has no network',
  'warehouse-lots-counts ld.split.refused.offline': 'not twice',
}
const DENIES = /(nothing (?:was|has been|is) (?:saved|changed|recorded|sent|done|lost|written|booked|made)|(?:was|were) not (?:saved|sent|recorded|changed)|not saved|not sent\b|no change was)/i
/** "Perhaps", and what waits in the tablet until the network is back. */
const OPEN = /(perhaps|\b(?:sent yet|yet sent)\b)/i
const SILENCE = /(did not answer|no answer|not answer|not reach|cannot be reached|could not be reached|can't be reached|connection|offline|network)/i
const NAMED = /(unavailable|offline|network|unreachable)/i

function* sentences(value: unknown, path: readonly string[] = []): Generator<[string, string]> {
  if (typeof value === 'string') yield [path.join('.'), value]
  else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) yield* sentences(inner, [...path, key])
}

describe('the server did not answer', () => {
  it('no page says then that nothing was saved, sent or changed', () => {
    const folder = new URL('../../../messages/en/', import.meta.url)
    const denied = readdirSync(folder)
      .filter((file) => file.endsWith('.json'))
      .flatMap((file) =>
        [...sentences(JSON.parse(readFileSync(new URL(file, folder), 'utf8')))]
          .filter(([key, words]) => DENIES.test(words) && !OPEN.test(words) && (SILENCE.test(words) || NAMED.test(key)))
          .map(([key]) => `${file.replace('.json', '')} ${key}`),
      )
    expect(denied.filter((key) => !Object.hasOwn(TRUE_HERE, key)), 'say that no answer came and what to do; or name it above with why it is true').toEqual([])
    expect(Object.keys(TRUE_HERE).filter((key) => !denied.includes(key)), 'named above, and not said any more').toEqual([])
  })
})
