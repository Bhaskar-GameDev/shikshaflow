import { SarvamAIClient } from 'sarvamai';

/**
 * Temporary Vercel function: one Sarvam chat completion with a fixed prompt, to check the key.
 * GET /api/sarvam-test. The key comes from the SARVAM_API_KEY environment variable in Vercel.
 * Remove this file once the key is confirmed: anyone with the URL can make it spend credit.
 */
export async function GET(): Promise<Response> {
  const apiSubscriptionKey = process.env.SARVAM_API_KEY;
  if (!apiSubscriptionKey) return Response.json({ error: 'SARVAM_API_KEY is not set in Vercel.' }, { status: 503 });

  try {
    const client = new SarvamAIClient({ apiSubscriptionKey });
    const response = await client.chat.completions({
      model: 'sarvam-105b-conversations',
      messages: [{ role: 'user', content: 'Say hello in Hindi and English, in one short line.' }],
    });
    return Response.json({ reply: response.choices[0]?.message.content ?? null });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Sarvam call failed.' }, { status: 502 });
  }
}
