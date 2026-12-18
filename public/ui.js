export const $ = (selector, root = document) => root.querySelector(selector);
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
export const icon = (name, size = 18) => `<i data-lucide="${name}" width="${size}" height="${size}"></i>`;
export function icons() { window.lucide?.createIcons(); }
export async function request(path, method = 'GET', body, headers = {}) {
  const response = await fetch(path, { method, headers:{ ...(method === 'GET' ? {} : { 'Content-Type':'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '요청을 처리할 수 없습니다.');
  return result;
}
export function https(value) {
  try { return new URL(value).protocol === 'https:' ? esc(value) : ''; }
  catch { return ''; }
}
export function linkedText(value) {
  return String(value).split(/(https:\/\/[^\s<>]+)/g).map((part,index) =>
    index % 2 && https(part) ? `<a href="${https(part)}" target="_blank" rel="noopener noreferrer">${esc(part)}</a>` : esc(part)).join('');
}
