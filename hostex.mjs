export function messageFromHostex(message) {
  const { id, sender_role, sender_name, sources, content, created_at, display_type, attachment } = message;
  let kind = 'unknown';
  if (sender_role === 'guest') kind = 'guest';
  if (sender_role === 'host') {
    if (/host\s*gpt/i.test(sender_name || '') || (Array.isArray(sources) && sources.length)) kind = 'ai';
    else if (message.is_automated === true || message.is_automation === true ||
      /^(automation|automated|system)$/i.test(message.sender_type || '') ||
      /^(automation|system)$/i.test(sender_name || '')) kind = 'auto';
    else if (sender_name) kind = 'staff';
  }
  const rawUrl = attachment?.url || attachment?.file_url;
  const url = typeof rawUrl === 'string' && /^https:\/\//i.test(rawUrl) ? rawUrl : '';
  return { id: String(id), kind, at: new Date(created_at).toISOString(),
    content: content || (display_type === 'HouseLinkCard' ? '체크인 안내 카드' : display_type === 'FileAttachment' ? '첨부 파일' : '채널 메시지'), url };
}

export function hostexClient(token, base = 'https://api.hostex.io/v3') {
  async function request(path, body) {
    let response;
    try {
      response = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'Hostex-Access-Token': token, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(12000)
      });
    } catch {
      throw new Error(body ? '호스텍스 전송 결과를 확인할 수 없습니다. 대화 기록을 확인해 주세요.' : '호스텍스 연결에 실패했습니다.');
    }
    if (response.status === 429 && !body) {
      const delay = Number(response.headers.get('retry-after') || 5);
      await new Promise(resolve => setTimeout(resolve, Math.max(1, Math.min(delay || 5, 60)) * 1000));
      return null;
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || Number(result.error_code || 0) !== 0) {
      throw new Error(`호스텍스 요청에 실패했습니다 (HTTP ${response.status}).`);
    }
    return result.data;
  }
  async function get(path) {
    const result = (await request(path)) ?? (await request(path));
    if (!result) throw new Error('호스텍스 조회 응답을 가져오지 못했습니다.');
    return result;
  }
  return {
    detail: id => get('/conversations/' + encodeURIComponent(id)),
    send: (id, message) => request('/conversations/' + encodeURIComponent(id), { message }),
    async *conversations() {
      for (let offset = 0; ; offset += 100) {
        const data = await get(`/conversations?limit=100&offset=${offset}`);
        const rows = data.conversations;
        if (!Array.isArray(rows)) throw new Error('호스텍스 대화 목록 형식을 확인해 주세요.');
        for (const row of rows) yield row;
        if (rows.length < 100) break;
      }
    }
  };
}
