import { runProfileTimer } from '../lib/cron/workspace-timer.js'
import { logger } from '../utils/logger.js'
import { confirmSentPhotos, processPhotoPublishes } from '../services/images/media-publish.service.js'

/**
 * Finishes what a person pressed with "Publish photos" (media-publish.service.ts) and, after a send, reads the place again
 * until the photos are seen on sale. It starts nothing by itself. Quick while there is work, slow when it is quiet, one
 * business at a time under the timer's lease; a run has a lease of its own.
 */
const BUSY_MS = 1_000, QUIET_MS = 4_000

export function startMediaPublishWorker(): () => Promise<void> {
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, running: Promise<void> | undefined
  const tick = () => {
    let busy = false
    running = runProfileTimer('media-publish', async () => { const sent = await processPhotoPublishes(); const looked = sent ? 0 : await confirmSentPhotos(); busy = busy || sent + looked > 0 }, 1_000)
      .catch(error => logger.error('photo publish poll failed', { error: error instanceof Error ? error.message : String(error) }))
      .then(() => { if (!stopped) { timer = setTimeout(tick, busy ? BUSY_MS : QUIET_MS); timer.unref?.() } })
  }
  timer = setTimeout(tick, 2_000); timer.unref?.()
  return async () => { stopped = true; if (timer) clearTimeout(timer); await running }
}
