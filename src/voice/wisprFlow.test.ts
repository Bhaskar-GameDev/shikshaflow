import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractText, transcribeWithWispr } from './wisprFlow';

/**
 * Fixture tests for the Wispr client (SF-25). They pin down how the client reacts to the server,
 * not the wire format itself, which still has to be checked against Wispr's current API docs.
 */

class FailingSocket {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor() {
    setTimeout(() => this.onerror?.(), 0);
  }
  send(): void {}
  close(): void {}
}

const g = globalThis as unknown as Record<string, unknown>;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Wispr Flow client', () => {
  it('finds the transcript in the known response shapes', () => {
    expect(extractText({ text: ' hello ' })).toBe('hello');
    expect(extractText({ body: { text: 'nested' } })).toBe('nested');
    expect(extractText({ status: 'info' })).toBeNull();
  });

  it('falls back to REST when the socket fails, and reports a rejected key so the next engine is used', async () => {
    vi.stubGlobal('WebSocket', FailingSocket);
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
    const err = await transcribeWithWispr('k', 'AAAA').catch((e: Error) => e.message);
    expect(err).toMatch(/socket: socket error; REST: API key rejected \(401\)/);
  });

  it('treats any other 4xx from REST as a failure too', async () => {
    vi.stubGlobal('WebSocket', FailingSocket);
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 422 })));
    await expect(transcribeWithWispr('k', 'AAAA')).rejects.toThrow(/HTTP 422/);
  });

  it('returns the REST transcript when the socket is unavailable', async () => {
    vi.stubGlobal('WebSocket', FailingSocket);
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ text: 'Ravi absent' }), { status: 200 })));
    const r = await transcribeWithWispr('k', 'AAAA');
    expect(r).toMatchObject({ text: 'Ravi absent', path: 'rest' });
    expect(g.fetch).toHaveBeenCalledOnce();
  });
});
