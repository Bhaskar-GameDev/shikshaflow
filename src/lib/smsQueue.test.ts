import { describe, expect, it } from 'vitest';
import type { SmsItem, SmsStatus } from '../types';
import { smsNotSent, smsOpened, smsSent, smsWaiting } from './smsQueue';

const item = (id: string, status: SmsStatus): SmsItem => ({ id, commitId: 'c1', studentName: `Student ${id}`, roll: '1', phone: '9876543210', lang: 'en', text: 'Hello', status, createdAt: '2026-12-01 09:00' });
const statuses = (q: SmsItem[]): string => q.map((m) => m.status).join(',');

describe('SMS status: a tap on the link is not "sent" (SF-40)', () => {
  const queue = [item('a', 'Queued'), item('b', 'Queued'), item('c', 'Sent')];

  it('opening the SMS app records Opened, never Sent', () => {
    expect(statuses(smsOpened(queue, 'a'))).toBe('Opened,Queued,Sent');
    expect(statuses(smsOpened(queue))).toBe('Opened,Opened,Sent');
  });
  it('"Open again" on a sent or opened message leaves its status alone', () => {
    expect(statuses(smsOpened(queue, 'c'))).toBe('Queued,Queued,Sent');
    const opened = smsOpened(queue, 'a');
    expect(smsOpened(opened, 'a')).toEqual(opened);
  });
  it('"Yes, sent" moves the opened message to Sent', () => {
    expect(statuses(smsSent(smsOpened(queue, 'a'), 'a'))).toBe('Sent,Queued,Sent');
  });
  it('"Yes, all sent" only touches opened messages, not untouched drafts', () => {
    expect(statuses(smsSent(smsOpened(queue, 'a')))).toBe('Sent,Queued,Sent');
  });
  it('"Not yet" puts an opened message back to Queued', () => {
    expect(statuses(smsNotSent(smsOpened(queue), 'b'))).toBe('Opened,Queued,Sent');
    expect(statuses(smsNotSent(smsOpened(queue)))).toBe('Queued,Queued,Sent');
  });
  it('"Not yet" never un-sends a confirmed message', () => {
    expect(statuses(smsNotSent(queue, 'c'))).toBe('Queued,Queued,Sent');
  });
  it('"Mark sent" works on a draft the teacher sent some other way', () => {
    expect(statuses(smsSent(queue, 'b'))).toBe('Queued,Sent,Sent');
  });
  it('opened messages still count as waiting', () => {
    expect(smsWaiting(smsOpened(queue))).toBe(2);
    expect(smsWaiting(smsSent(smsOpened(queue)))).toBe(0);
  });
});
