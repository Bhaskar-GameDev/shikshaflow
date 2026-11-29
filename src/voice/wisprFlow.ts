/**
 * Wispr Flow speech-to-text client.
 *
 * Primary path: one WebSocket session (append the audio, commit, read the text).
 * Fallback: the REST endpoint, when the socket can't connect, errors or times out.
 *
 * ┌──────────────────────────────────────────────────────────────────────────┐
 * │ PROTOCOL - VERIFY AGAINST https://api-docs.wisprflow.ai ONCE THE KEY IS   │
 * │ APPROVED. Public sources disagree on some field names (see notes below), │
 * │ so every wire detail lives in this block and nowhere else.               │
 * └──────────────────────────────────────────────────────────────────────────┘
 */
export const WISPR = {
  wsUrl: 'wss://platform-api.wisprflow.ai/api/v1/dash/ws',
  /** The API key goes in this query parameter on the socket URL. */
  wsKeyParam: 'api_key',
  restUrl: 'https://platform-api.wisprflow.ai/api/v1/dash/api',
  /** Audio is base64 16 kHz 16-bit mono WAV; one packet per append message. */
  appendMessage: (audio: string, position: number) => ({ type: 'append', audio, position }),
  /** Docs table says `total_packets`; one third-party spec says `packet_count`. */
  commitMessage: (totalPackets: number) => ({ type: 'commit', total_packets: totalPackets }),
  restBody: (audio: string) => ({ audio, properties: {} }),
  timeoutMs: 10000,
} as const;

export type WisprPath = 'websocket' | 'rest';

export interface WisprResult {
  text: string;
  path: WisprPath;
  /** Time from sending the audio to receiving the text. */
  latencyMs: number;
}

/** Finds the transcript in a server message, whichever of the known shapes it uses. */
export function extractText(msg: unknown): string | null {
  if (typeof msg !== 'object' || msg === null) return null;
  const o = msg as Record<string, unknown>;
  for (const key of ['text', 'transcript', 'final_text', 'output']) {
    if (typeof o[key] === 'string' && (o[key] as string).trim()) return (o[key] as string).trim();
  }
  for (const key of ['body', 'data', 'result']) {
    const nested = extractText(o[key]);
    if (nested) return nested;
  }
  return null;
}

function extractError(msg: unknown): string | null {
  if (typeof msg !== 'object' || msg === null) return null;
  const o = msg as Record<string, unknown>;
  if (o.type === 'error' || o.status === 'error' || typeof o.error === 'string') {
    return String(o.error ?? o.message ?? o.detail ?? 'error');
  }
  return null;
}

function viaWebSocket(apiKey: string, audio: string): Promise<WisprResult> {
  return new Promise((resolve, reject) => {
    const url = `${WISPR.wsUrl}?${WISPR.wsKeyParam}=${encodeURIComponent(apiKey)}`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      reject(err instanceof Error ? err : new Error('socket failed'));
      return;
    }
    let sentAt = 0;
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* already closed */
      }
      fn();
    };
    const timer = window.setTimeout(() => finish(() => reject(new Error('socket timed out'))), WISPR.timeoutMs);

    ws.onopen = () => {
      sentAt = performance.now();
      ws.send(JSON.stringify(WISPR.appendMessage(audio, 0)));
      ws.send(JSON.stringify(WISPR.commitMessage(1)));
    };
    ws.onmessage = (event) => {
      let msg: unknown;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const error = extractError(msg);
      if (error) {
        finish(() => reject(new Error(error)));
        return;
      }
      const text = extractText(msg);
      if (text !== null) finish(() => resolve({ text, path: 'websocket', latencyMs: performance.now() - sentAt }));
    };
    ws.onerror = () => finish(() => reject(new Error('socket error')));
    ws.onclose = () => finish(() => reject(new Error('socket closed before a transcript arrived')));
  });
}

async function viaRest(apiKey: string, audio: string): Promise<WisprResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), WISPR.timeoutMs);
  const sentAt = performance.now();
  try {
    const res = await fetch(WISPR.restUrl, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(WISPR.restBody(audio)),
    });
    if (!res.ok) throw new Error(res.status === 401 ? 'API key rejected (401)' : `HTTP ${res.status}`);
    const text = extractText((await res.json()) as unknown);
    if (text === null) throw new Error('no transcript in the response');
    return { text, path: 'rest', latencyMs: performance.now() - sentAt };
  } finally {
    window.clearTimeout(timer);
  }
}

/** Transcribes one recording (base64 16 kHz mono WAV): WebSocket first, REST if the socket fails. */
export async function transcribeWithWispr(apiKey: string, wavBase64: string): Promise<WisprResult> {
  try {
    return await viaWebSocket(apiKey, wavBase64);
  } catch (socketErr) {
    try {
      return await viaRest(apiKey, wavBase64);
    } catch (restErr) {
      const a = socketErr instanceof Error ? socketErr.message : 'socket failed';
      const b = restErr instanceof Error ? restErr.message : 'REST failed';
      throw new Error(`Wispr Flow unavailable (socket: ${a}; REST: ${b})`);
    }
  }
}
