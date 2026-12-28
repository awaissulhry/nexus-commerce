import { runProfileTimer } from '../lib/cron/workspace-timer.js'
import { logger } from '../utils/logger.js'
import { processAplusSends } from '../services/aplus/aplus-send.service.js'

/**
 * Finishes what a person pressed with "Send to Amazon" (Content › A+ content and Brand Story, aplus-send.service.ts). It starts
 * nothing by itself. One business at a time under the timer's lease; a send has a lease of its own.
 */
const BUSY_MS = 2_000, QUIET_MS = 8_000

export function startAplusSendWorker(): () => Promise<void> {
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, running: Promise<void> | undefined
  const tick = () => {
    let busy = false
    running = runProfileTimer('aplus-send', async () => { busy = (await processAplusSends()) > 0 || busy }, 1_000)
      .catch(error => logger.error('aplus send poll failed', { error: error instanceof Error ? error.message : String(error) }))
      .then(() => { if (!stopped) { timer = setTimeout(tick, busy ? BUSY_MS : QUIET_MS); timer.unref?.() } })
  }
  timer = setTimeout(tick, 3_000); timer.unref?.()
  return async () => { stopped = true; if (timer) clearTimeout(timer); await running }
}
