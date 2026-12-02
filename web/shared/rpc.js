// Calls to the local NodeForge host.
export const token = new URLSearchParams(location.search).get('k') || '';

export async function call(name, args = {}, options = {}) {
  let res;
  try {
    res = await fetch('/api/' + name, { method: 'POST', headers: { 'X-NF-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(args), ...options });
  } catch {
    throw new Error('Lost the connection to the application host.');
  }
  if (!res.ok) throw new Error(`Request "${name}" failed (${res.status}).`);
  const body = await res.json();
  if (body.error) throw new Error(body.error);
  return body.result;
}

export function listen(onMessage, onState) {
  const source = new EventSource('/events?k=' + token);
  source.onmessage = (e) => { const m = JSON.parse(e.data); onMessage(m.type, m.data); };
  source.onopen = () => onState?.(true);
  source.onerror = () => onState?.(false);
  return source;
}

export function assetURL(path) {
  if (/^(data|https?):/i.test(path)) return path;
  return `/asset/${token}/` + String(path).split('/').map(encodeURIComponent).join('/');
}
