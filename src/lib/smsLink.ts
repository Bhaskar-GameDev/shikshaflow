/**
 * Builds the `sms:` link that hands a drafted message to the phone's own messaging app.
 *
 * The body separator is not standard: Android (and everything else that follows RFC 5724) wants
 * `sms:<number>?body=…`, while iOS only fills in the text with `sms:<number>&body=…`, and for
 * several recipients needs `sms:/open?addresses=a,b&body=…`. With the wrong form the app opens with
 * an empty message, or with the text pasted into the recipient box (SF-40).
 */

export type SmsPlatform = 'ios' | 'other';

/** The few navigator fields the check needs, so tests can pass a plain object. */
export interface PlatformHints {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
}

export function detectSmsPlatform(nav: PlatformHints | undefined = typeof navigator === 'undefined' ? undefined : navigator): SmsPlatform {
  if (!nav) return 'other';
  if (/iPad|iPhone|iPod/.test(nav.userAgent ?? '')) return 'ios';
  // iPadOS 13+ says it is a Mac; a real Mac has no touch screen.
  if (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1) return 'ios';
  return 'other';
}

/** A 10-digit Indian mobile number gets +91; anything else is passed on as typed (digits and a leading + only). */
export function smsPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '');
  return digits.startsWith('+') ? digits : digits.length === 10 ? `+91${digits}` : digits;
}

/** One link, one message text, one or more parents. Duplicate and empty numbers are dropped. */
export function smsLink(phones: string[], body: string, platform: SmsPlatform): string {
  const to = [...new Set(phones.map(smsPhone).filter(Boolean))];
  const text = encodeURIComponent(body);
  if (platform === 'ios') {
    // %2B, not +: inside a query a bare + can be read as a space, which would break +91… numbers.
    return to.length > 1 ? `sms:/open?addresses=${to.map(encodeURIComponent).join(',')}&body=${text}` : `sms:${to[0] ?? ''}&body=${text}`;
  }
  return `sms:${to.join(',')}?body=${text}`;
}
