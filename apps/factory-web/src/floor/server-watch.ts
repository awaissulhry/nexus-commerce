import type { ApiClient, BytesOptions, HttpMethod, RequestOptions } from '../lib/api/client'
import { isApiError } from '../lib/api/errors'
import { gatewayDown } from './tasks/shared/task-api'

/**
 * Does the factory's server answer? The browser only knows of the network (`navigator.onLine`): with the server away for a minute (an update, a cable) it
 * says "online", and every page of the floor believed it: "No network" stood on the leader's page long after the server was back, and a tap on a basket
 * loaded the whole app anew. So the app looks itself:
 *
 *   a call of a page got no answer   one look at the server. It answers: nothing happened (weak Wi-Fi loses one in fifty, and no page may blink for that)
 *   no answer to that look either    AWAY: for the pages that is "no network" (FloorApp `online`): acts are kept on the phone, and nothing opens that is not here
 *   away                             it looks again every three seconds; any answer, to a page's own call too, ends it at once, and the pages read anew
 */
export const LOOK_AGAIN_MS = 3_000
const LOOK_WAIT_MS = 2_500

export class ServerWatch {
  private away = false
  private looking = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly look: () => Promise<boolean>) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  isAway = (): boolean => this.away

  answered = (): void => {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.set(false)
  }

  failed = (): void => {
    if (this.looking || this.timer !== null) return
    void this.ask()
  }

  private async ask(): Promise<void> {
    this.timer = null
    this.looking = true
    const answers = await this.look().catch(() => false)
    this.looking = false
    if (answers) return this.answered()
    this.set(true)
    this.timer = setTimeout(() => void this.ask(), LOOK_AGAIN_MS)
  }

  private set(away: boolean): void {
    if (this.away === away) return
    this.away = away
    for (const listener of this.listeners) listener()
  }
}

/** The API behind the web, not only the web: an update takes both away. A 5xx of the way there is no answer; the API's own is one. */
export async function apiAnswers(): Promise<boolean> {
  if (!navigator.onLine) return false
  try {
    const answer = await fetch('/api/health', { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(LOOK_WAIT_MS) })
    return answer.status < 500
  } catch {
    return false
  }
}

/** The app's calls, looked at as they come back (as session-heartbeat.ts watchSignedOut). A call its page gave up says nothing. */
export function watchServer(api: ApiClient, watch: Pick<ServerWatch, 'answered' | 'failed'>): ApiClient {
  const seen = <T>(call: Promise<T>): Promise<T> =>
    call.then(
      (value) => {
        watch.answered()
        return value
      },
      (error: unknown) => {
        if (isApiError(error)) (gatewayDown(error.code) ? watch.failed : watch.answered)()
        throw error
      },
    )
  return {
    request<T>(method: HttpMethod, path: string, options?: RequestOptions<T>) {
      return seen(api.request(method, path, options))
    },
    get<T>(path: string, options?: RequestOptions<T>) {
      return seen(api.get(path, options))
    },
    post<T>(path: string, options?: RequestOptions<T>) {
      return seen(api.post(path, options))
    },
    bytes(path: string, options?: BytesOptions) {
      return seen(api.bytes(path, options))
    },
  }
}
