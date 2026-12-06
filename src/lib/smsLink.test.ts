import { describe, expect, it } from 'vitest';
import { detectSmsPlatform, smsLink, smsPhone } from './smsLink';

describe('sms: link per platform (SF-40)', () => {
  const body = 'Ravi was absent today. Is everything okay?';
  const encoded = 'Ravi%20was%20absent%20today.%20Is%20everything%20okay%3F';

  it('Android and others: ?body=', () => {
    expect(smsLink(['9876543210'], body, 'other')).toBe(`sms:+919876543210?body=${encoded}`);
  });
  it('iOS, one parent: &body=', () => {
    expect(smsLink(['9876543210'], body, 'ios')).toBe(`sms:+919876543210&body=${encoded}`);
  });
  it('iOS, several parents: /open?addresses=', () => {
    expect(smsLink(['9876543210', '9000000002'], body, 'ios')).toBe(`sms:/open?addresses=%2B919876543210,%2B919000000002&body=${encoded}`);
  });
  it('Android, several parents: comma-separated before ?body=', () => {
    expect(smsLink(['9876543210', '9000000002'], body, 'other')).toBe(`sms:+919876543210,+919000000002?body=${encoded}`);
  });
  it('drops duplicate and empty numbers, so one parent with two children gets one message', () => {
    expect(smsLink(['9876543210', '98765 43210', ''], 'Hi', 'other')).toBe('sms:+919876543210?body=Hi');
    expect(smsLink(['9876543210', '98765 43210', ''], 'Hi', 'ios')).toBe('sms:+919876543210&body=Hi');
  });
  it('encodes Hindi text, & and new lines so they cannot end the link early', () => {
    const link = smsLink(['9876543210'], 'रवि & सीता\nline 2', 'ios');
    expect(link.startsWith('sms:+919876543210&body=')).toBe(true);
    expect(link.slice('sms:+919876543210&body='.length)).not.toMatch(/[&\s]/);
    expect(decodeURIComponent(link.split('&body=')[1])).toBe('रवि & सीता\nline 2');
  });
});

describe('smsPhone', () => {
  it('adds +91 to a 10-digit number and keeps an international one', () => {
    expect(smsPhone('98765 43210')).toBe('+919876543210');
    expect(smsPhone('+91 98765-43210')).toBe('+919876543210');
    expect(smsPhone('12345')).toBe('12345');
  });
});

describe('detectSmsPlatform', () => {
  it('iPhone and iPad user agents are iOS', () => {
    expect(detectSmsPlatform({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' })).toBe('ios');
    expect(detectSmsPlatform({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15' })).toBe('ios');
  });
  it('an iPad that reports itself as a Mac is iOS; a real Mac is not', () => {
    const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15';
    expect(detectSmsPlatform({ userAgent: ua, platform: 'MacIntel', maxTouchPoints: 5 })).toBe('ios');
    expect(detectSmsPlatform({ userAgent: ua, platform: 'MacIntel', maxTouchPoints: 0 })).toBe('other');
  });
  it('Android, desktop and no navigator at all are "other"', () => {
    expect(detectSmsPlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A135F) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36', platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe('other');
    expect(detectSmsPlatform({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0' })).toBe('other');
    expect(detectSmsPlatform(undefined)).toBe('other');
  });
});
