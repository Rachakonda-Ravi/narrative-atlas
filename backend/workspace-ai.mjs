import { WorkspaceError } from './workspace-store.mjs';

const providers = {
  openai: {
    url: () => 'https://api.openai.com/v1/responses',
    headers: key => ({ Authorization: `Bearer ${key}` }),
    body: (model, prompt) => ({ model, input: prompt, store: false, max_output_tokens: 16000 }),
    output: result => result.output?.filter(item => item.type === 'message')
      .flatMap(item => item.content ?? []).filter(part => part.type === 'output_text').map(part => part.text).join('\n'),
    finish: result => result.status,
  },
  gemini: {
    url: model => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    headers: key => ({ 'x-goog-api-key': key }),
    body: (_model, prompt) => ({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 16000 } }),
    output: result => result.candidates?.[0]?.content?.parts?.filter(part => !part.thought && typeof part.text === 'string').map(part => part.text).join('\n'),
    finish: result => result.candidates?.[0]?.finishReason === 'STOP' ? 'completed' : 'incomplete',
  },
};

export async function generateText(input, request = fetch) {
  const { provider, model, apiKey, prompt } = input ?? {};
  const config = Object.hasOwn(providers, provider) && providers[provider];
  if (!config || typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/.test(model)) throw new WorkspaceError('Choose a provider and enter a valid model ID.');
  if (typeof apiKey !== 'string' || !/^[!-~]{8,300}$/.test(apiKey)) throw new WorkspaceError('Enter an API key for this request.');
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 100000) throw new WorkspaceError('Enter a prompt of up to 100,000 characters.');
  let response;
  try {
    response = await request(config.url(model), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(180000),
      headers: { 'Content-Type': 'application/json', ...config.headers(apiKey) }, body: JSON.stringify(config.body(model, prompt)) });
  } catch {
    throw new WorkspaceError('The provider could not be reached or did not finish in time.', 502);
  }
  if (!response.ok) throw new WorkspaceError(`The provider returned HTTP ${response.status}. Check the API key, model access, or quota.`, 502);
  const result = await response.json().catch(() => null);
  const text = result && config.output(result);
  if (!text?.trim()) throw new WorkspaceError('The provider returned no usable text.', 502);
  return { text, provider, model, incomplete: config.finish(result) !== 'completed' };
}
