import { fakeMailbox, mailboxAdapter } from '../../adapters/mailbox/mailbox'
import { FakeSes } from '../../adapters/ses/fake'
import { sesMailAdapter } from '../../adapters/ses/ses'
import { loadFactoryEnv } from '../../env'
import { processFiles } from '../files/service'
import { processLocalStack } from '../local/stack'
import type { FileStorage } from '../files/store'
import type { Gateway } from '../gateway/gateway'
import { processGateway } from '../gateway/service'
import type { IntegrationMode } from '@nexus/factory-domain/ports/provider'
import type { MailAdapter, MailboxAdapter } from './port'
import { mailStorage, type MailStorage } from './store'

/**
 * The process's email runtime: the mail store behind the gateway (store.ts), the fake mailbox of FAKE SES accounts (local
 * and test only; none in staging or production), the file store attachments are read from (platform/files, gateway op
 * files.read), and the web origin the privacy-notice slot and sign-in links point at.
 * Made on first use from apps/factory-api/.env and the process gateway; tests set their own with
 * useEmail(createEmailRuntime({ … })), like useGateway() and useFiles().
 */

export interface EmailRuntime {
  readonly mail: MailStorage
  /** The mailbox of FAKE accounts, or null (staging and production). */
  readonly fake: FakeSes | null
  /** FACTORY_WEB_ORIGIN: the privacy notice's address (footer). */
  readonly webOrigin: string
  /**
   * The mode a mailbox is connected in here: FAKE on a local or test server (nothing leaves it: the practice factory), SANDBOX on
   * staging (only to the mailbox itself), LIVE on a live server.
   */
  readonly mailboxMode: IntegrationMode
  /** The file store the worker reads attachments from (default: the process's, processFiles()). */
  files(): FileStorage
}

export interface EmailRuntimeOptions {
  readonly gateway: Gateway
  readonly fake: FakeSes | null
  readonly webOrigin: string
  /** Default: the real SES adapter. Tests pass one on a fake transport. */
  readonly ses?: MailAdapter
  /** Default: the process's file store (processFiles), made when first needed. */
  readonly files?: FileStorage
  /** Default: the real mailbox adapter (SMTP). Tests pass one on a made-up server. */
  readonly mailbox?: MailboxAdapter
  /** Default: FAKE where there is a fake mailbox, else LIVE. */
  readonly mailboxMode?: IntegrationMode
}

export function createEmailRuntime(options: EmailRuntimeOptions): EmailRuntime {
  return Object.freeze({
    mail: mailStorage(options.gateway, {
      ses: options.ses ?? sesMailAdapter(),
      fake: options.fake,
      mailbox: options.mailbox ?? mailboxAdapter(),
      fakeMailbox: options.fake ? fakeMailbox(options.fake) : null,
    }),
    fake: options.fake,
    mailboxMode: options.mailboxMode ?? (options.fake ? 'FAKE' : 'LIVE'),
    webOrigin: options.webOrigin.replace(/\/+$/, ''),
    files: () => options.files ?? processFiles().storage,
  })
}

let configured: EmailRuntime | undefined
let fromEnv: EmailRuntime | undefined

export function useEmail(runtime: EmailRuntime | undefined): void {
  configured = runtime
}

/** Who looks at the words that the program writes to a customer, before they are queued: the made-up mailbox that a test gave. Nobody in a running house. */
export const wordWatch = (): FakeSes | null => configured?.fake ?? null

export function processEmail(): EmailRuntime {
  if (configured) return configured
  if (!fromEnv) {
    const env = loadFactoryEnv()
    const local = env.FACTORY_ENV === 'local' || env.FACTORY_ENV === 'test'
    const environmentCredentials =
      env.FACTORY_AWS_ACCESS_KEY_ID && env.FACTORY_AWS_SECRET_ACCESS_KEY ? { accessKeyId: env.FACTORY_AWS_ACCESS_KEY_ID, secretAccessKey: env.FACTORY_AWS_SECRET_ACCESS_KEY } : undefined
    fromEnv = createEmailRuntime({
      gateway: processGateway(),
      // B-W2b-F58: on the Owner's local test server (FACTORY_ENV=local only) the fake also keeps each mail in the local mailbox.
      fake: local ? new FakeSes({ mailbox: processLocalStack().mailbox }) : null,
      webOrigin: env.FACTORY_WEB_ORIGIN,
      ses: sesMailAdapter({ environmentCredentials }),
      mailboxMode: local ? 'FAKE' : env.FACTORY_ENV === 'staging' ? 'SANDBOX' : 'LIVE',
    })
  }
  return fromEnv
}
