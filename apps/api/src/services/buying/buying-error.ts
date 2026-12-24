/** A refusal of Buying in plain words, with a code the pages know. Routes answer it with `status`. */
export class BuyingError extends Error {
  constructor(readonly code: string, message: string, readonly status: number = 409, readonly more: Record<string, unknown> = {}) {
    super(message)
    this.name = 'BuyingError'
  }
}
