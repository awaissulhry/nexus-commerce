import { NotFoundError, type BothWords } from '@nexus/factory-domain/core/errors'
import { CARRIER_OPERATIONS, type CarrierLabel, type CarrierLabelRequest, type CarrierPort, type CarrierProofOfDelivery, type CarrierTrackingEvent, type LabelDocument, type LabelFormat, type TrackedLabel, type VoidOutcome } from '@nexus/factory-domain/ports/carrier'
import type { AdapterAccount } from '@nexus/factory-domain/ports/provider'
import type { LabelEnvironment } from '@nexus/factory-domain/shipping/labels/labels'
import { FakeSendcloud } from '../../../adapters/sendcloud/fake'
import { sendcloudAdapter } from '../../../adapters/sendcloud/sendcloud'
import type { CommandCaller } from '../../../core/command'
import { loadFactoryEnv } from '../../../env'
import { gatewayAccount, GatewayCallFailed, GatewayRefusal, ProviderError, type Gateway } from '../../../platform/gateway/gateway'
import { processGateway } from '../../../platform/gateway/service'
import { testCarrier, type TestCarrier } from '../test-mode/label'

/**
 * The carrier behind the gateway (B-W1-48; plan A1 §4; Commerce hard rule 4 for the factory). Each carrier operation is
 * ONE gateway call for the shipment's Sendcloud account — re-read and checked (mode, the PAUSED kill switch, circuit,
 * rate limit), recorded as one IntegrationCall row — and inside it the adapter of the account's mode: FAKE → the fake
 * (adapters/sendcloud/fake.ts; local and test only), LIVE and SANDBOX → Sendcloud's API v3 (adapters/sendcloud/
 * sendcloud.ts). Only office sessions and the system call it (the gateway refuses floor callers). Never inside a
 * command's transaction.
 *
 *   carrier.create_label    carrier.label_document    carrier.void_label    carrier.tracking    carrier.proof_of_delivery (B-W2b-398)
 */

export interface CarrierRuntime {
  readonly environment: LabelEnvironment
  /** The FAKE of this process (local and test), or null. */
  readonly fake: FakeSendcloud | null
  /**
   * B-W2b-390 (LOG-035): the TEST carrier of a site in test mode: in the process, no gateway call, no account, nothing sent or
   * charged; its labels are marked TEST (test-mode/label.ts). Every environment has it (training costs nothing).
   */
  readonly test: TestCarrier
  createLabel(caller: CommandCaller, accountId: string, request: CarrierLabelRequest): Promise<CarrierLabel>
  labelDocument(caller: CommandCaller, accountId: string, providerId: string, format: LabelFormat): Promise<LabelDocument>
  voidLabel(caller: CommandCaller, accountId: string, providerId: string): Promise<VoidOutcome>
  tracking(caller: CommandCaller, accountId: string, label: TrackedLabel): Promise<readonly CarrierTrackingEvent[]>
  /** B-W2b-398 (LOG-065): a delivered parcel's proof of delivery (null: the carrier has none). */
  proofOfDelivery(caller: CommandCaller, accountId: string, label: TrackedLabel): Promise<CarrierProofOfDelivery | null>
}

export interface CarrierRuntimeOptions {
  readonly gateway: Gateway
  readonly environment: LabelEnvironment
  readonly fake: FakeSendcloud | null
  /** LIVE and SANDBOX accounts; default Sendcloud's API v3. */
  readonly remote?: CarrierPort
}

export function createCarrierRuntime(options: CarrierRuntimeOptions): CarrierRuntime {
  const remote = options.remote ?? sendcloudAdapter()
  function adapterFor(account: AdapterAccount): CarrierPort {
    if (account.provider !== 'SENDCLOUD') throw new ProviderError('This account is not a Sendcloud account.', { retryable: false })
    if (account.mode !== 'FAKE') return remote
    if (!options.fake) throw new ProviderError('A FAKE Sendcloud account needs the fake Sendcloud, which this environment does not have.', { retryable: false })
    return options.fake
  }
  return Object.freeze({
    environment: options.environment,
    fake: options.fake,
    // B-W2b-390 (LOG-035)
    test: testCarrier,
    createLabel: (caller, accountId, request) =>
      options.gateway.call(
        gatewayAccount(caller, accountId),
        { ...CARRIER_OPERATIONS.createLabel, idempotencyKey: request.externalReference, request: { shipmentNumber: request.shipmentNumber, seq: request.seq, serviceCode: request.serviceCode, carrierCode: request.carrierCode, weightKg: request.weightKg, ...bookedWith(request) } },
        (call) => adapterFor(call.account).createLabel(call, request),
      ),
    labelDocument: (caller, accountId, providerId, format) =>
      options.gateway.call(gatewayAccount(caller, accountId), { ...CARRIER_OPERATIONS.labelDocument, request: { providerId, format } }, (call) => adapterFor(call.account).labelDocument(call, providerId, format)),
    voidLabel: (caller, accountId, providerId) =>
      options.gateway.call(gatewayAccount(caller, accountId), { ...CARRIER_OPERATIONS.voidLabel, idempotencyKey: `void:${providerId}`, request: { providerId } }, (call) => adapterFor(call.account).voidLabel(call, providerId)),
    tracking: (caller, accountId, label) =>
      options.gateway.call(gatewayAccount(caller, accountId), { ...CARRIER_OPERATIONS.tracking, request: { providerId: label.providerId } }, (call) => adapterFor(call.account).tracking(call, label)),
    // B-W2b-398 (LOG-065)
    proofOfDelivery: (caller, accountId, label) =>
      options.gateway.call(gatewayAccount(caller, accountId), { ...CARRIER_OPERATIONS.proofOfDelivery, request: { providerId: label.providerId } }, (call) => adapterFor(call.account).proofOfDelivery(call, label)),
  } satisfies CarrierRuntime)
}

/**
 * B-W2b-400: what the booking added to a label, for the call ledger: which services, never a value or an account number
 * (the values are the price grain; a number stays sealed).
 */
function bookedWith(request: CarrierLabelRequest): { booking?: Record<string, unknown> } {
  const extras = request.extras
  if (!extras) return {}
  return { booking: { express: extras.express, dutyPayer: extras.dutyPayer, paperless: extras.paperless, insured: extras.insuredValue !== null, ownContract: extras.contract !== null, billing: extras.billing } }
}

let configured: CarrierRuntime | undefined
let fromEnv: CarrierRuntime | undefined

/** Sets the runtime (tests); undefined goes back to the one made from the environment. */
export function useCarrier(runtime: CarrierRuntime | undefined): void {
  configured = runtime
}

export function processCarrier(): CarrierRuntime {
  if (configured) return configured
  if (!fromEnv) {
    const env = loadFactoryEnv()
    const local = env.FACTORY_ENV === 'local' || env.FACTORY_ENV === 'test'
    fromEnv = createCarrierRuntime({ gateway: processGateway(), environment: env.FACTORY_ENV, fake: local ? new FakeSendcloud() : null })
  }
  return fromEnv
}

/**
 * Why a carrier call did not give what was asked, in plain words for the office (no secret: the gateway scrubbed the
 * account's values from its messages). A domain error (the account is gone) keeps its own words.
 */
export const carrierProblem = (error: unknown): string => carrierProblemWords(error).en

/** The same, in both languages. What the carrier itself answered stays in its own words. */
export function carrierProblemWords(error: unknown): BothWords {
  if (error instanceof GatewayRefusal) {
    switch (error.reason) {
      case 'account_paused':
        return { en: 'The Sendcloud connection is paused (the kill switch): nothing was sent.', it: 'Il collegamento Sendcloud è in pausa: non è partito niente.' }
      case 'account_disabled':
        return { en: 'The Sendcloud connection is disabled: nothing was sent.', it: 'Il collegamento Sendcloud è spento: non è partito niente.' }
      case 'fake_in_production':
        return { en: 'The Sendcloud connection is a FAKE one, which production never calls: nothing was sent.', it: 'Il collegamento Sendcloud è finto, solo per le prove: non è partito niente.' }
      case 'circuit_open':
        return { en: 'Sendcloud failed several calls in a row; the connection rests a moment: try again shortly.', it: 'Sendcloud non ha risposto più volte di fila: riprova tra poco.' }
      case 'rate_limited':
        return { en: 'Too many Sendcloud calls just now: try again shortly.', it: 'Troppe richieste a Sendcloud in questo momento: riprova tra poco.' }
      default:
        return { en: 'The gateway cannot reach its limits right now: nothing was sent, try again shortly.', it: 'In questo momento non si può chiamare Sendcloud: non è partito niente, riprova tra poco.' }
    }
  }
  if (error instanceof GatewayCallFailed) {
    if (error.kind === 'timeout') return { en: 'Sendcloud did not answer in time.', it: 'Sendcloud non ha risposto in tempo.' }
    if (error.kind === 'network_error') return { en: 'Sendcloud could not be reached.', it: 'Sendcloud non si raggiunge.' }
    const said = error.message.replace(/^[a-z_.]+ failed after \d+ attempt\(s\): /, '')
    return { en: said.replace(/^Sendcloud answered \d+: /, 'Sendcloud refused it: '), it: said.replace(/^Sendcloud answered \d+: /, 'Sendcloud ha detto di no: ') }
  }
  if (error instanceof NotFoundError) return { en: 'The Sendcloud connection is gone.', it: 'Il collegamento Sendcloud non c’è più.' }
  if (error instanceof ProviderError) return { en: error.message, it: error.message }
  throw error
}

/** The carrier call threw a final refusal (a 4xx it answered), as opposed to "try again". */
export const isCarrierRefusal = (error: unknown): boolean => error instanceof GatewayCallFailed && error.kind === 'provider_error' && !error.retryable
