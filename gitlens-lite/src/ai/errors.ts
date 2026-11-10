export type AiErrorKind = 'config' | 'request' | 'response' | 'cancelled';

export class AiGenerationError extends Error {
  constructor(
    message: string,
    readonly kind: AiErrorKind,
  ) {
    super(message);
    this.name = 'AiGenerationError';
  }
}
