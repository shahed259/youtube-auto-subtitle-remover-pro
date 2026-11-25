/**
 * How an adapter reports failure. The queue decides what to do from the kind alone, so an adapter
 * that is unsure must pick the more cautious one.
 *
 * - `transient`     worth trying again later (network hiccup, page still loading)
 * - `permanent`     trying again cannot help (video gone, page shape unsupported)
 * - `rate-limited`  the platform asked us to slow down: the whole job pauses
 * - `refused`       permission, sign-in or CAPTCHA: the whole job pauses for a person
 */
export type AdapterErrorKind = 'transient' | 'permanent' | 'rate-limited' | 'refused';

export class AdapterError extends Error {
  readonly kind: AdapterErrorKind;

  constructor(kind: AdapterErrorKind, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AdapterError';
    this.kind = kind;
  }
}
