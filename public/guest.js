import { $, esc, icon, icons, linkedText, request } from './ui.js';
const code = location.pathname.split('/').at(-1);
const url = '/api/guest/' + encodeURIComponent(code);
const storageKey = 'guestdesk:' + code;
let session = sessionStorage.getItem(storageKey);
let previous = '';
let sending = false;
let revision = 0;
const form = $('#guest-form'), log = $('#guest-log');
const headers = () => session ? { 'X-Guest-Session':session } : {};
function render(data) {
  session = data.session || null;
  if (session) sessionStorage.setItem(storageKey,session);
  $('#guest-room').textContent = data.room.name;
  $('#guest-name').hidden = Boolean(session);
  form.elements.name.required = !session;
  form.hidden = false;
  const version = JSON.stringify(data.messages);
  if (version === previous) return;
  previous = version;
  log.innerHTML = data.messages.length ? data.messages.map(m => `<div class="guest-message ${m.kind === 'guest' ? 'mine' : ''}"><b>${m.kind === 'guest' ? '나' : m.kind === 'auto' ? '자동 답변' : '숙소 운영팀'}</b><div>${linkedText(m.content)}</div><time>${esc(new Intl.DateTimeFormat('ko-KR',{hour:'2-digit',minute:'2-digit'}).format(new Date(m.at)))}</time></div>`).join('') :
    `<div class="empty guest-empty">${icon('messages-square',29)}<b>무엇을 도와드릴까요?</b><p>문의 내용을 입력하면 숙소 운영팀이 확인합니다.</p></div>`;
  log.scrollTop = log.scrollHeight;
  icons();
}
async function refresh() {
  if (sending) return;
  const started = revision;
  try {
    const data = await request(url,'GET',undefined,headers());
    if (revision === started) render(data);
  }
  catch (failure) {
    if (revision !== started) return;
    if (session && failure.message === '이 채팅 세션을 사용할 수 없습니다.') {
      sessionStorage.removeItem(storageKey);
      session = null;
      return refresh();
    }
    if (failure.message === '이 QR 코드는 사용할 수 없습니다.') form.hidden = true;
    $('#guest-room').textContent = failure.message;
  }
}
form.addEventListener('submit',async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const button = $('button',form);
  if (sending) return;
  sending = true;
  revision += 1;
  button.disabled = true;
  $('#guest-error').textContent = '';
  try {
    render(await request(url,'POST',data,headers()));
    form.elements.text.value = '';
    form.elements.text.focus();
  } catch (failure) { $('#guest-error').textContent = failure.message; }
  finally { sending = false; button.disabled = false; }
});
icons();
await refresh();
setInterval(refresh,4000);
