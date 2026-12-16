const beforeSending = new Set(['EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

function errorCode(error) {
  return error.cause?.code ?? error.code;
}

export async function googleRequest(request, url, options, { timeout, safeToRepeat = false }) {
  const send = () => request(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeout) });
  try {
    return await send();
  } catch (error) {
    const code = errorCode(error);
    // An OAuth code is single-use. Retry a POST only when the connection failed before sending it.
    if (!beforeSending.has(code) && !(safeToRepeat && (error.name === 'TimeoutError' || code === 'UND_ERR_SOCKET' || code === 'ECONNRESET'))) throw error;
    return send();
  }
}

export function describeGoogleConnection(error, host) {
  const code = errorCode(error);
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `The local reader couldn't resolve ${host} through Windows DNS.`;
  if (error.name === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') return `The local reader's connection to ${host} timed out.`;
  if (/^(CERT_|ERR_TLS_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_)/.test(code ?? '')) return `The local reader couldn't verify the HTTPS certificate for ${host}.`;
  return `The local reader couldn't connect to ${host}.`;
}
