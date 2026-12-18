import { $, esc, icon, icons, request, https, linkedText } from './ui.js';

const main = $('#main'), dialog = $('#dialog');
const pages = {
  inbox: ['통합 메시지함','inbox','모든 채널의 손님 메시지를 한곳에서 확인하고 답변하세요.'],
  night: ['심야 메시지','moon','자정 이후 도착한 문의를 한곳에서 확인하세요.'],
  qr: ['QR 문의함','qr-code','객실 QR 코드로 접수된 손님 문의를 확인하고 답변하세요.'],
  templates: ['답변 템플릿','file-text','자주 사용하는 답변을 카테고리별로 관리하세요.'],
  auto: ['자동 답변','zap','손님이 직접 문의했을 때 보낼 답변을 설정하세요.'],
  links: ['객실 링크','link-2','호스텍스에서 제공한 객실별 체크인 가이드와 여권 확인 링크를 관리하세요.'],
  rooms: ['객실 QR 관리','scan-line','객실별 채팅 QR을 생성하고 다운로드하세요.'],
  settings: ['연동 설정','settings','호스텍스 연동 상태와 동기화 내역을 확인하세요.']
};
const labels = {guest:'손님 문의',auto:'자동 메시지',ai:'AI 답변',staff:'직접 답변',unknown:'발신 유형 미확인'};
const colors = ['lavender','mint','rose','sand','sky'];
let state;
let page = 'inbox', filter = 'all', selected = '', search = '', oldest = false, mobileOpen = false, listOnly = true;
let toastTimer;
const drafts = new Map();
const time = (at, options) => new Intl.DateTimeFormat('ko-KR', { timeZone:state.timezone,...options }).format(new Date(at));
const hm = at => time(at,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const day = at => time(at,{year:'numeric',month:'long',day:'numeric',weekday:'short'});
const latest = thread => thread.messages.at(-1);
const room = thread => state.rooms.find(r => r.id === thread.roomId)
  || (thread.propertyId && state.rooms.find(r => r.propertyId === thread.propertyId));
const night = m => m && hm(m.at) < state.nightEnd;
const pageMessage = thread => page === 'night' ? thread.messages.findLast(night) : latest(thread);
const roomName = thread => room(thread)?.name || thread.roomLabel || '객실 미지정';
const badge = (text, className = '') => `<span class="badge ${className}">${esc(text)}</span>`;
const action = (key, text, glyph, type = 'outline', id = '') =>
  `<button type="button" class="button ${type}" data-action="${key}" data-id="${esc(id)}">${glyph ? icon(glyph,16) : ''}${esc(text)}</button>`;
const iconButton = (key, label, glyph, id = '') =>
  `<button type="button" class="icon-button" data-action="${key}" data-id="${esc(id)}" aria-label="${esc(label)}" title="${esc(label)}">${icon(glyph,17)}</button>`;
const avatar = (thread, size = '') => {
  const name = thread.name || '손님';
  const first = /^[a-z]/i.test(name) ? name.split(/\s+/).slice(0,2).map(v => v[0]).join('') : name.slice(-2);
  const position = [...thread.id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % colors.length;
  return `<span class="avatar ${colors[position]} ${size}">${esc(first)}</span>`;
};
function toast(text, error = false) {
  const box = $('#toast');
  box.textContent = text;
  box.className = error ? 'visible error' : 'visible';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.className = ''; },4200);
}
async function refresh(renderPage = true) {
  state = await request('/api/state');
  if (renderPage) render();
}
function countData() {
  const threads = state.threads.filter(t => t.messages.length);
  return {
    total:threads.length, unread:threads.filter(t => t.unread).length,
    night:threads.filter(t => t.messages.some(night)).length,
    qr:threads.filter(t => t.source === 'qr').length
  };
}
function navigation() {
  const counts = countData();
  const groups = [['메시지',['inbox','night','qr']],['운영 관리',['templates','auto','links','rooms']]];
  const link = key => `<a href="#${key}" class="nav-link ${page === key ? 'active' : ''}" ${page === key ? 'aria-current="page"' : ''}>${icon(pages[key][1],18)}<span>${pages[key][0]}</span>${({inbox:counts.unread,night:counts.night,qr:counts.qr})[key] ? `<small>${({inbox:counts.unread,night:counts.night,qr:counts.qr})[key]}</small>` : ''}</a>`;
  $('#navigation').innerHTML = groups.map(([name,keys]) => `<div class="nav-group"><div class="nav-label">${name}</div>${keys.map(link).join('')}</div>`).join('');
  $('#sidebar-bottom').innerHTML = `${link('settings')}<div class="property"><div class="property-icon">${icon('building-2',18)}</div><div><b>숙소 운영팀</b><small>관리자 워크스페이스</small></div></div>`;
  $('#sidebar').classList.toggle('open',mobileOpen);
  $('#crumb').textContent = pages[page][0];
  $('#connection').innerHTML = `<span class="status-dot ${state.hostex && state.sync.at && !state.sync.error ? '' : 'idle'}"></span>${state.sync.error ? '호스텍스 확인 필요' : state.hostex && state.sync.at ? '호스텍스 연결됨' : state.hostex ? '호스텍스 동기화 대기' : state.demo ? '데모 모드' : '호스텍스 연결 대기'}`;
}
function header(extra = '') {
  return `<div class="page-heading"><div><div class="eyebrow"><span></span> ${page === 'inbox' || page === 'night' || page === 'qr' ? 'GUEST INBOX' : 'WORKSPACE SETTINGS'}</div><h1>${pages[page][0]}</h1><p>${page === 'night' ? `00:00–${esc(state.nightEnd)} 사이에 도착한 손님 메시지를 확인하세요.` : pages[page][2]}</p></div>${extra}</div>`;
}
function overview() {
  const counts = countData();
  const metrics = [
    ['전체 대화','total','messages-square','purple','all'],
    ['읽지 않음','unread','mail','blue','unread'],
    ['심야 문의','night','moon','indigo','night'],
    ['객실 QR 문의','qr','qr-code','green','qr']
  ];
  return `<div class="metrics">${metrics.map(([title,key,glyph,color,target]) => `
    <button class="metric" data-action="metric" data-id="${target}">
      <span class="metric-icon ${color}">${icon(glyph,20)}</span><span class="metric-copy"><span>${title}</span><strong>${counts[key]}</strong></span>${icon('arrow-up-right',15)}
    </button>`).join('')}</div>`;
}
function allThreads() {
  return state.threads.filter(t => t.messages.length && (page !== 'qr' || t.source === 'qr') &&
    (page !== 'night' || t.messages.some(night)));
}
function visibleThreads() {
  return allThreads().filter(t => {
    const key = search.toLowerCase().trim();
    if (key && ![t.name,t.channel,roomName(t),...t.messages.map(m => m.content)].some(v => String(v).toLowerCase().includes(key))) return false;
    if (filter === 'unread') return t.unread;
    if (filter === 'closed') return t.closed;
    if (filter === 'guest' || filter === 'ai' || filter === 'auto') return t.messages.some(m => m.kind === filter);
    return true;
  }).sort((a,b) => (oldest ? 1 : -1) * (Date.parse(pageMessage(a).at) - Date.parse(pageMessage(b).at)));
}
function rows() {
  const list = visibleThreads();
  if (!list.some(t => t.id === selected)) selected = list[0]?.id || '';
  if (!list.length) return `<div class="empty">${icon('inbox',30)}<b>표시할 대화가 없습니다</b><p>검색어나 필터를 변경해 보세요.</p></div>`;
  return list.map(t => {
    const roomLabel = roomName(t).split(' · ')[0];
    const shown = pageMessage(t);
    return `<button class="thread ${t.id === selected ? 'chosen' : ''}" data-action="select" data-id="${esc(t.id)}" aria-pressed="${t.id === selected}">
      ${avatar(t)}<span class="thread-body"><span class="thread-top"><b>${esc(t.name)}</b><time>${day(shown.at) === day(new Date()) ? hm(shown.at) : time(shown.at,{month:'numeric',day:'numeric'})}</time></span>
      <span class="preview">${shown.kind === 'ai' ? badge('AI','ai') : shown.kind === 'auto' ? badge('자동','auto') : ''}<span>${esc(shown.content)}</span></span>
      <span class="thread-meta">${badge(t.channel,t.source === 'qr' ? 'qr' : 'channel')}<span>${esc(roomLabel)}</span>${t.unread ? '<i class="unread-dot" aria-label="읽지 않음"></i>' : ''}</span></span>
    </button>`;
  }).join('');
}
function chatLog(thread) {
  let previous = '';
  return thread.messages.map(m => {
    const label = day(m.at);
    const divider = label === previous ? '' : `<div class="date-divider"><span></span><time>${label}</time><span></span></div>`;
    previous = label;
    const inbound = m.kind === 'guest';
    return `${divider}<div class="message-line ${inbound ? 'inbound' : 'outbound'} ${page === 'night' && night(m) ? 'night-message' : ''}">
      <div class="message-icon ${m.kind}">${inbound ? avatar(thread,'tiny') : icon(m.kind === 'ai' ? 'sparkles' : m.kind === 'auto' ? 'zap' : 'building-2',16)}</div>
      <div class="message-inner"><div class="message-caption">${badge(m.kind === 'ai' ? 'AI' : labels[m.kind],m.kind)}<b>${inbound ? esc(thread.name) : m.kind === 'ai' ? 'HostGPT' : '숙소 운영팀'}</b>${night(m) ? badge('심야','night') : ''}</div>
      <div class="bubble ${m.kind}">${linkedText(m.content)}${https(m.url) ? `<a class="attachment" href="${https(m.url)}" target="_blank" rel="noopener noreferrer">${icon('paperclip',14)} 첨부 열기</a>` : ''}</div><time>${hm(m.at)}</time></div></div>`;
  }).join('');
}
function details(thread) {
  const r = room(thread);
  return `<aside class="details"><h3>${icon('panel-right',17)} 대화 정보</h3>
    <div class="details-profile">${avatar(thread,'big')}<b>${esc(thread.name)}</b>${badge(thread.channel,thread.source === 'qr' ? 'qr' : 'channel')}</div>
    <dl class="info-list"><div><dt>${icon('door-open',15)} 객실</dt><dd>${esc(roomName(thread))}</dd></div>
    <div><dt>${icon('message-circle',15)} 채널</dt><dd>${esc(thread.channel)}</dd></div>
    <div><dt>${icon('circle-dot',15)} 상태</dt><dd>${badge(thread.closed ? '처리 완료' : thread.unread ? '답변 대기' : '진행 중',thread.closed ? 'qr' : 'waiting')}</dd></div>
    ${thread.checkIn ? `<div><dt>${icon('calendar',15)} 체크인</dt><dd>${esc(thread.checkIn)}</dd></div>` : ''}
    ${thread.checkOut ? `<div><dt>${icon('calendar',15)} 체크아웃</dt><dd>${esc(thread.checkOut)}</dd></div>` : ''}</dl>
    <div class="quick-links"><h4>${icon('link-2',16)} 객실 바로가기</h4>
    ${https(r?.guide) ? `<a href="${https(r.guide)}" target="_blank" rel="noopener noreferrer">${icon('book-open',16)}<span>체크인 가이드</span>${icon('external-link',14)}</a>` : ''}
    ${https(r?.passport) ? `<a href="${https(r.passport)}" target="_blank" rel="noopener noreferrer">${icon('shield-check',16)}<span>여권 사진 확인</span>${icon('external-link',14)}</a>` : ''}
    ${!r?.guide && !r?.passport ? '<p>등록된 객실 링크가 없습니다.</p>' : ''}
    <a class="manage-link" href="#links">객실 링크 관리 ${icon('arrow-right',14)}</a></div></aside>`;
}
function conversation() {
  const thread = state.threads.find(t => t.id === selected);
  if (!thread) return `<div class="empty no-chat">${icon('messages-square',34)}<b>대화를 선택해 주세요</b><p>선택한 손님과 주고받은 메시지가 여기에 표시됩니다.</p></div>`;
  return `<section class="chat"><div class="chat-heading">
    ${iconButton('back','대화 목록','arrow-left')}
    ${avatar(thread)}<div class="chat-title"><h2>${esc(thread.name)}</h2><span>${esc(roomName(thread).split(' · ')[0])} <i></i> ${esc(thread.channel)}</span></div>
    <div class="chat-actions">${iconButton('unread',thread.unread ? '읽음으로 표시' : '읽지 않음으로 표시',thread.unread ? 'mail-open' : 'mail',thread.id)}${action('close',thread.closed ? '다시 열기' : '처리 완료','check','outline',thread.id)}</div></div>
    <div class="chat-log" id="chat-log">${chatLog(thread)}</div>
    <form class="composer" id="reply"><textarea name="text" aria-label="답변 메시지" placeholder="답변을 입력하세요…" maxlength="3500" required>${esc(drafts.get(thread.id) || '')}</textarea>
      <div class="composer-tools"><div>${action('choose','템플릿','file-text','soft')}${action('insert-guide','객실 링크','link-2','soft')}</div><button type="submit" class="button primary">${icon('send',16)}<span>전송</span></button></div>
    </form></section>${details(thread)}`;
}
function inboxView() {
  const tabs = [['all','전체'],['unread','읽지 않음'],['guest','손님'],['ai','AI'],['auto','자동'],['closed','완료']];
  const list = rows();
  return `${header(`<div class="date-chip">${icon('calendar-days',17)} ${day(new Date())}</div>`)}
    ${page === 'inbox' ? overview() : ''}
    <div class="inbox-board ${listOnly ? 'list-only' : ''}">
    <section class="thread-list"><div class="list-top"><div class="list-heading"><h2>대화 목록 <span>${allThreads().length}</span></h2>${iconButton('sort',oldest ? '최신순 정렬' : '오래된순 정렬','arrow-down-up')}</div>
    <label class="search">${icon('search',17)}<input id="search" type="search" placeholder="이름, 객실, 메시지 검색" value="${esc(search)}"></label>
    <div class="filters" aria-label="메시지 종류">${tabs.map(([value,label]) => `<button data-action="filter" data-id="${value}" aria-pressed="${filter === value}" class="${filter === value ? 'current' : ''}">${label}</button>`).join('')}</div></div>
    <div class="thread-rows" id="thread-rows">${list}</div></section><div id="conversation" class="conversation">${conversation()}</div></div>`;
}
function roomView() {
  const qr = page === 'rooms';
  return `${header(action('new-room','객실 추가','plus','primary'))}<div class="cards">
    ${state.rooms.map(r => `<article class="management-card"><div class="management-head"><div class="metric-icon ${qr ? 'green' : 'purple'}">${icon(qr ? 'qr-code' : 'door-open',21)}</div><div><h2>${esc(r.name)}</h2><p>${r.propertyId ? '호스텍스 객실 ID ' + esc(r.propertyId) : '호스텍스 객실 ID 미등록'}</p></div>${qr ? badge(r.qr ? '활성' : '미생성',r.qr ? 'qr' : '') : ''}</div>
      ${qr ? `<div class="management-content qr-preview">${r.qr ? `<img src="/api/rooms/${encodeURIComponent(r.id)}/qr" alt="${esc(r.name)} 채팅 QR 코드" width="100" height="100"><span>스캔하여 객실 문의 시작</span>` : `${icon('scan-line',31)}<span>QR 코드를 생성해 주세요.</span>`}</div>` :
        `<div class="management-content link-items">${[['guide','book-open','체크인 가이드'],['passport','shield-check','여권 사진 확인'],['passportSubmit','upload','여권 제출 안내']].map(([key,glyph,name]) => https(r[key]) ? `<a href="${https(r[key])}" target="_blank" rel="noopener noreferrer">${icon(glyph,17)}<b>${name}</b><span>열기 ${icon('external-link',13)}</span></a>` : `<div>${icon(glyph,17)}<b>${name}</b><span>미등록</span></div>`).join('')}</div>`}
      <div class="card-actions">${qr ? (r.qr ? action('view-qr','QR 열기','maximize','outline',r.id) + action('delete-qr','QR 삭제','trash-2','danger-soft',r.id) : action('create-qr','QR 생성','plus','primary',r.id)) :
        action('edit-room','수정','pencil','outline',r.id) + action('delete-room','삭제','trash-2','danger-soft',r.id)}</div></article>`).join('') || `<div class="empty">${icon('door-open',30)}<b>등록된 객실이 없습니다</b><p>객실을 추가해 고객 안내 링크와 QR을 관리하세요.</p></div>`}</div>`;
}
function templateView() {
  const scope = page === 'auto' ? 'auto' : 'manual';
  const categories = state.categories.filter(c => c.scope === scope);
  return `${header(`<div class="heading-actions">${action('new-category','카테고리 추가','folder-plus','outline',scope)}${action('new-template','템플릿 추가','plus','primary',scope)}</div>`)}
    ${scope === 'auto' ? `<div class="notice">${icon('zap',18)}<div><b>손님 문의가 도착하면 자동으로 발송됩니다</b><p>채널과 키워드가 맞는 활성 템플릿 중 한 개를 발송합니다. 키워드가 없는 템플릿은 기본 답변으로 사용됩니다.</p></div></div>` : ''}
    <div class="category-stack">${categories.map(c => `<article class="category-panel"><div class="category-head"><span class="metric-icon purple">${icon('folder',19)}</span><div><h2>${esc(c.name)}</h2><p>${state.templates.filter(t => t.category === c.id).length}개 템플릿</p></div><div class="card-actions">${action('template-in','추가','plus','outline',c.id)}${action('edit-category','수정','pencil','outline',c.id)}${action('delete-category','삭제','trash-2','danger-soft',c.id)}</div></div>
    ${state.templates.filter(t => t.category === c.id).map(t => `<div class="template-row"><div><h3>${esc(t.title)} ${scope === 'auto' ? badge(t.enabled ? '활성' : '꺼짐', t.enabled ? 'qr' : '') : ''}</h3><p>${esc(t.text)}</p>${scope === 'auto' ? `<small>${esc(({all:'모든 채널',qr:'QR 문의',hostex:'호스텍스'})[t.channel])} · ${t.match ? '키워드 ' + esc(t.match) : '모든 문의'}</small>` : ''}</div><div>${iconButton('edit-template','템플릿 수정','pencil',t.id)}${iconButton('delete-template','템플릿 삭제','trash-2',t.id)}</div></div>`).join('') || '<p class="category-empty">등록된 템플릿이 없습니다.</p>'}</article>`).join('') || `<div class="empty">${icon('folder-open',30)}<b>카테고리를 추가해 주세요</b></div>`}</div>`;
}
function settingsView() {
  return `${header()}<div class="category-stack"><article class="category-panel"><div class="category-head"><span class="metric-icon purple">${icon('plug',20)}</span><div><h2>호스텍스 OpenAPI</h2><p>${state.hostex ? 'API 토큰이 설정되어 있습니다.' : '서버에 호스텍스 API 토큰과 웹훅 비밀 값을 설정하면 연결됩니다.'}</p></div>${state.hostex ? action('sync','지금 동기화','refresh-cw','primary') : ''}</div><div class="settings-body">
    <p><b>동기화</b> ${state.sync.running ? '진행 중' : state.sync.at ? esc(day(state.sync.at) + ' ' + hm(state.sync.at)) : '기록 없음'}</p>
    <p><b>시간대</b> ${esc(state.timezone)}</p><p><b>심야 시간</b> 00:00–${esc(state.nightEnd)}</p>
    ${state.sync.error ? `<p class="problem">${esc(state.sync.error)}</p>` : ''}</div></article>
    ${state.autoFailures.length ? `<article class="category-panel"><div class="category-head"><h2>확인이 필요한 자동 발송</h2></div><div class="settings-body">${state.autoFailures.map(f => `<p>${esc(f.conversation)} · ${esc(f.error)}</p>`).join('')}</div></article>` : ''}</div>`;
}
function render() {
  navigation();
  const log = $('#chat-log');
  const oldScroll = log?.scrollTop;
  const nearBottom = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 65;
  const list = $('#thread-rows');
  const listScroll = list?.scrollTop || 0;
  main.innerHTML = ['inbox','night','qr'].includes(page) ? inboxView() :
    ['links','rooms'].includes(page) ? roomView() :
    ['templates','auto'].includes(page) ? templateView() : settingsView();
  if ($('#thread-rows')) $('#thread-rows').scrollTop = listScroll;
  if ($('#chat-log')) $('#chat-log').scrollTop = nearBottom ? $('#chat-log').scrollHeight : oldScroll;
  icons();
}
function updateInbox() {
  $('#thread-rows').innerHTML = rows();
  $('#conversation').innerHTML = conversation();
  if ($('#chat-log')) $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
  icons();
}
function modal(title, subtitle, content) {
  dialog.innerHTML = `<div class="dialog-head"><div><h2>${esc(title)}</h2><p>${esc(subtitle)}</p></div>${iconButton('dismiss','닫기','x')}</div>${content}`;
  if (!dialog.open) dialog.showModal();
  icons();
}
function editor(title, subtitle, fields, endpoint, method, done, values = {}) {
  const controls = fields.map(f => {
    const [name,label,type,placeholder,options] = f;
    const current = values[name] ?? '';
    if (type === 'checkbox') return `<label class="check-field"><input type="checkbox" name="${name}" ${current ? 'checked' : ''}>${label}</label>`;
    const elem = type === 'textarea' ? `<textarea required name="${name}" maxlength="3500" rows="4" placeholder="${esc(placeholder)}">${esc(current)}</textarea>` :
      type === 'select' ? `<select name="${name}" required>${options.map(([key,text]) => `<option value="${esc(key)}" ${key === current ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>` :
      `<input type="${type === 'url' ? 'url' : 'text'}" name="${name}" value="${esc(current)}" maxlength="${type === 'url' ? 2000 : 100}" placeholder="${esc(placeholder)}" ${type === 'required' ? 'required' : ''}>`;
    return `<label class="form-field"><span>${label}</span>${elem}</label>`;
  }).join('');
  modal(title,subtitle,`<form class="editor">${controls}<p class="form-error" role="alert"></p><div class="dialog-actions">${action('dismiss','취소','','outline')}<button class="button primary" type="submit">저장</button></div></form>`);
  $('.editor').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = { ...values, ...Object.fromEntries(new FormData(form)) };
    for (const input of form.querySelectorAll('[type=checkbox]')) data[input.name] = input.checked;
    const submit = $('button[type=submit]',form);
    submit.disabled = true;
    try { await request(endpoint,method,data); dialog.close(); await refresh(); toast(done); }
    catch (error) { $('.form-error',form).textContent = error.message; }
    finally { submit.disabled = false; }
  };
}
function roomEditor(r) {
  editor(r ? '객실 수정' : '객실 추가','객실과 호스텍스 링크를 등록하세요.',[
    ['name','객실명','required','예: 201호'],
    ['propertyId','호스텍스 객실 ID','text','선택 사항'],
    ['guide','체크인 가이드 URL','url','https://'],
    ['passport','여권 사진 확인 URL · 관리자용','url','https://'],
    ['passportSubmit','손님용 여권 제출 URL','url','https://']
  ],'/api/rooms' + (r ? '/' + encodeURIComponent(r.id) : ''),r ? 'PUT' : 'POST','객실을 저장했습니다.',r);
}
function categoryEditor(scope,c) {
  editor(c ? '카테고리 수정' : '카테고리 추가','템플릿을 분류할 카테고리 이름을 입력하세요.',
    [['name','카테고리 이름','required','예: 체크인 안내']],'/api/categories' + (c ? '/' + c.id : ''),c ? 'PUT' : 'POST','카테고리를 저장했습니다.',{scope,...c});
}
function templateEditor(scope,t,category) {
  const categories = state.categories.filter(c => c.scope === scope);
  if (!categories.length) return categoryEditor(scope);
  const fields = [
    ['category','카테고리','select','',categories.map(c => [c.id,c.name])],
    ['title','템플릿 이름','required','예: 체크인 안내'],
    ['text','답변 내용','textarea','안녕하세요, {{guest}}님.']
  ];
  if (scope === 'auto') fields.push(['channel','발송 채널','select','',[['all','모든 채널'],['hostex','호스텍스'],['qr','객실 QR']]],
    ['match','포함할 키워드','text','비워 두면 모든 문의에 적용'],['enabled','자동 발송 활성화','checkbox']);
  editor(t ? '템플릿 수정' : '템플릿 추가','{{guest}}, {{room}}, {{guide}}, {{passport_form}} 값을 답변에 사용할 수 있습니다.',
    fields,'/api/templates' + (t ? '/' + t.id : ''),t ? 'PUT' : 'POST','템플릿을 저장했습니다.',{ category:category || categories[0].id, channel:'all', ...t });
}
function confirmDelete(title, instruction, path) {
  modal(title,instruction,`<form class="editor"><p class="form-error" role="alert"></p><div class="dialog-actions">${action('dismiss','취소','','outline')}<button class="button danger" type="submit">삭제</button></div></form>`);
  $('.editor').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = $('button[type=submit]',form);
    submit.disabled = true;
    try { await request(path,'DELETE'); dialog.close(); await refresh(); toast('삭제했습니다.'); }
    catch (error) { $('.form-error',form).textContent = error.message; }
    finally { submit.disabled = false; }
  };
}
function chooseTemplate(thread) {
  const categories = state.categories.filter(c => c.scope === 'manual');
  const r = room(thread);
  modal('답변 템플릿','선택하면 답변 입력란에 추가됩니다.',`<div class="template-picker">
    ${categories.map(c => `<h3>${esc(c.name)}</h3>${state.templates.filter(t => t.category === c.id).map(t =>
      `<button class="picker-item" data-action="apply" data-id="${esc(t.id)}">${icon('file-text',16)}<span><b>${esc(t.title)}</b><small>${esc(t.text)}</small></span>${icon('arrow-up-right',15)}</button>`).join('')}`).join('')}
    ${r?.guide || r?.passportSubmit ? `<h3>객실 링크</h3>${r.guide ? action('guide','체크인 가이드 넣기','link-2','outline') : ''} ${r.passportSubmit ? action('passport-form','여권 제출 링크 넣기','upload','outline') : ''}` : ''}</div>`);
}
function insert(text) {
  const box = $('#reply textarea');
  if (!box) return;
  const start = box.selectionStart ?? box.value.length;
  const end = box.selectionEnd ?? start;
  const prefix = start && !/\s$/.test(box.value.slice(0,start)) ? '\n' : '';
  box.setRangeText(prefix + text,start,end,'end');
  drafts.set(selected,box.value);
  dialog.close();
  box.focus();
}
function qrView(r) {
  const base = state.publicUrl || location.origin;
  const chat = new URL('/chat/' + r.qr,base).href;
  const src = '/api/rooms/' + encodeURIComponent(r.id) + '/qr';
  modal(r.name,'객실 QR을 내려받거나 채팅 주소를 복사하세요.',`<div class="qr-modal"><img src="${src}" width="240" height="240" alt="객실 문의 QR 코드"><input aria-label="객실 채팅 주소" readonly value="${esc(chat)}"><div class="dialog-actions">${action('copy','주소 복사','copy','outline',chat)}<a class="button primary" href="${src}" download="guestdesk-room-qr.png">${icon('download',16)}PNG 다운로드</a></div><a href="${esc(chat)}" target="_blank" rel="noopener noreferrer">채팅 페이지 열기 ${icon('external-link',14)}</a></div>`);
}

function setPage() {
  const next = location.hash.slice(1);
  page = Object.hasOwn(pages,next) ? next : 'inbox';
  filter = 'all'; search = ''; selected = ''; mobileOpen = false; listOnly = true;
  if (state) render();
}
window.addEventListener('hashchange',setPage);
document.addEventListener('input',event => {
  if (event.target.id === 'search') { search = event.target.value; updateInbox(); }
  if (event.target.matches('#reply textarea')) drafts.set(selected,event.target.value);
});
document.addEventListener('submit',async event => {
  if (event.target.id !== 'reply') return;
  event.preventDefault();
  const id = selected, form = event.target, button = $('button[type=submit]',form);
  const value = new FormData(form).get('text').trim();
  if (!value) return;
  button.disabled = true;
  try {
    await request('/api/threads/' + encodeURIComponent(id) + '/reply','POST',{text:value,key:crypto.randomUUID()});
    drafts.delete(id);
    await refresh();
    toast('답변을 전송했습니다.');
  } catch (error) { toast(error.message,true); }
  finally { button.disabled = false; }
});
document.addEventListener('click',async event => {
  const target = event.target.closest('[data-action]');
  if (!target || !state) return;
  const {action:key,id} = target.dataset;
  const thread = state.threads.find(t => t.id === selected);
  const r = state.rooms.find(item => item.id === id);
  const t = state.templates.find(item => item.id === id);
  const c = state.categories.find(item => item.id === id);
  try {
    switch (key) {
      case 'menu': mobileOpen = !mobileOpen; navigation(); icons(); break;
      case 'dismiss': dialog.close(); break;
      case 'sync':
        if (state.hostex) await request('/api/sync','POST',{});
        await refresh();
        toast(state.hostex ? '호스텍스 동기화를 시작했습니다.' : '메시지함을 새로고침했습니다.');
        break;
      case 'metric':
        if (id === 'night' || id === 'qr') location.hash = id;
        else { filter = id; render(); }
        break;
      case 'filter': filter = id; render(); break;
      case 'sort': oldest = !oldest; render(); toast(oldest ? '오래된 대화부터 표시합니다.' : '최근 대화부터 표시합니다.'); break;
      case 'select':
        selected = id; listOnly = false;
        $('.inbox-board').classList.remove('list-only');
        updateInbox();
        break;
      case 'back': listOnly = true; $('.inbox-board').classList.add('list-only'); break;
      case 'close':
      case 'unread':
        await request('/api/threads/' + encodeURIComponent(id),'PATCH',key === 'close' ? {closed:!thread.closed} : {unread:!thread.unread});
        await refresh();
        break;
      case 'choose': chooseTemplate(thread); break;
      case 'apply':
        insert(t.text.replace(/\{\{(guest|room|guide|passport_form)\}\}/g,(_, token) =>
          ({guest:thread.name,room:roomName(thread),guide:room(thread)?.guide || '',passport_form:room(thread)?.passportSubmit || ''})[token]));
        break;
      case 'passport-form':
        if (room(thread)?.passportSubmit) insert('여권 제출 안내: ' + room(thread).passportSubmit);
        break;
      case 'insert-guide':
        if (room(thread)?.guide && room(thread)?.passportSubmit) {
          modal('객실 링크','공유할 링크를 답변에 추가하세요.',`<div class="template-picker">${action('guide','체크인 가이드','book-open')} ${action('passport-form','여권 제출 안내','upload')}</div>`);
          break;
        }
        if (room(thread)?.passportSubmit) { insert('여권 제출 안내: ' + room(thread).passportSubmit); break; }
      case 'guide':
        if (room(thread)?.guide) insert('체크인 가이드: ' + room(thread).guide);
        else toast('이 객실의 체크인 가이드가 등록되어 있지 않습니다.',true);
        break;
      case 'new-room': roomEditor(); break;
      case 'edit-room': roomEditor(r); break;
      case 'delete-room': confirmDelete('객실 삭제','등록된 객실 링크와 활성 QR이 삭제됩니다. 대화 기록은 보존됩니다.','/api/rooms/' + r.id); break;
      case 'create-qr':
        await request('/api/rooms/' + r.id + '/qr','POST',{});
        await refresh();
        qrView(state.rooms.find(item => item.id === id));
        break;
      case 'view-qr': qrView(r); break;
      case 'delete-qr': confirmDelete('QR 코드 삭제','출력된 QR과 채팅 URL을 더 이상 사용할 수 없습니다. 대화 기록은 보존됩니다.','/api/rooms/' + r.id + '/qr'); break;
      case 'copy': await navigator.clipboard.writeText(id); toast('채팅 주소를 복사했습니다.'); break;
      case 'new-category': categoryEditor(id); break;
      case 'edit-category': categoryEditor(c.scope,c); break;
      case 'delete-category': confirmDelete('카테고리 삭제','카테고리를 삭제합니다.','/api/categories/' + id); break;
      case 'new-template': templateEditor(id); break;
      case 'template-in': templateEditor(c.scope,null,id); break;
      case 'edit-template': templateEditor(state.categories.find(item => item.id === t.category).scope,t); break;
      case 'delete-template': confirmDelete('템플릿 삭제','저장한 템플릿을 삭제합니다.','/api/templates/' + id); break;
    }
  } catch (error) { toast(error.message,true); }
});
setPage();
refresh().catch(error => {
  main.innerHTML = `<div class="empty"><b>${esc(error.message)}</b></div>`;
  icons();
});
setInterval(async () => {
  if (!state || dialog.open || document.hidden || document.activeElement?.matches('input,textarea,select')) return;
  try {
    const next = await request('/api/state');
    if (JSON.stringify(next) !== JSON.stringify(state)) { state = next; render(); }
  } catch {}
},5000);
