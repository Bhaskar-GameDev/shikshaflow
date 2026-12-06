import type { SmsItem } from '../types';

/**
 * Status changes for the parent-message queue. Tapping "Open in SMS app" only proves the link was
 * tapped: the SMS app may not exist (laptop), or the teacher may back out without pressing send.
 * So a tap moves Queued -> Opened, and only the teacher's own "Yes, sent" moves it to Sent (SF-40).
 * With no `id`, each function acts on every message in the state it starts from.
 */

/** Queued -> Opened. A message already Opened or Sent keeps its status ("Open again" must not un-send it). */
export function smsOpened(queue: SmsItem[], id?: string): SmsItem[] {
  return queue.map((m) => (m.status === 'Queued' && (id === undefined || m.id === id) ? { ...m, status: 'Opened' } : m));
}

/** With an id: that message -> Sent, whatever it was (the teacher says so). Without: every Opened message -> Sent. */
export function smsSent(queue: SmsItem[], id?: string): SmsItem[] {
  return queue.map((m) => ((id === undefined ? m.status === 'Opened' : m.id === id && m.status !== 'Sent') ? { ...m, status: 'Sent' } : m));
}

/** "Not yet": Opened -> back to Queued, so it shows as a draft again and can be undone with its commit. */
export function smsNotSent(queue: SmsItem[], id?: string): SmsItem[] {
  return queue.map((m) => (m.status === 'Opened' && (id === undefined || m.id === id) ? { ...m, status: 'Queued' } : m));
}

/** Messages the teacher still has to deal with: drafts, and opened ones not yet confirmed as sent. */
export function smsWaiting(queue: SmsItem[]): number {
  return queue.filter((m) => m.status !== 'Sent').length;
}
