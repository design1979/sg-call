import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { seed } from './seed.mjs';
import { hostexClient, messageFromHostex } from './hostex.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const {
  PORT = 3000, HOST = '0.0.0.0', ADMIN_USER = 'admin', ADMIN_PASSWORD,
  PUBLIC_URL, HOSTEX_TOKEN, HOSTEX_WEBHOOK_SECRET, HOTEL_TIMEZONE = 'Asia/Seoul',
  NIGHT_END = '06:00', HOSTEX_SYNC_MINUTES = '15'
} = process.env;
const demo = process.env.DEMO_MODE === '1';
if (!demo && !ADMIN_PASSWORD) throw new Error('Set ADMIN_PASSWORD or explicitly set DEMO_MODE=1.');
if (demo && HOSTEX_TOKEN) throw new Error('Use production mode for Hostex credentials.');
if (!/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(NIGHT_END)) throw new Error('Set NIGHT_END as HH:MM.');
new Intl.DateTimeFormat('ko-KR', { timeZone: HOTEL_TIMEZONE });
const client = HOSTEX_TOKEN ? hostexClient(HOSTEX_TOKEN) : null;
const file = resolve(process.env.DATA_FILE || (demo ? 'data/demo.json' : 'data/inbox.json'));
mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
const db = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : seed(demo, HOTEL_TIMEZONE);
const save = () => {
  writeFileSync(file + '.tmp', JSON.stringify(db), { mode: 0o600 });
  renameSync(file + '.tmp', file);
};
save();
const now = () => new Date().toISOString();
const dateSort = (a,b) => Date.parse(a.at) - Date.parse(b.at);
const err = (status, message) => Object.assign(new Error(message), { status });
const need = (value, message = '항목을 찾을 수 없습니다.') => {
  if (!value) throw err(404, message);
  return value;
};
const clean = (value, max = 100) => typeof value === 'string' ? value.trim().slice(0,max) : '';
const required = (value, max, label) => {
  const text = clean(value, max);
  if (!text) throw err(400, label + '을(를) 입력해 주세요.');
  return text;
};
function httpsUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {}
  throw err(400, 'HTTPS 주소를 입력해 주세요.');
}
function equal(a, b) {
  if (!a || !b) return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x,y);
}
async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 65536) throw err(413,'요청이 너무 큽니다.');
    chunks.push(chunk);
  }
  try {
    const payload = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
    return payload;
  } catch { throw err(400,'요청 형식이 올바르지 않습니다.'); }
}
const publicRoom = r => ({ id: r.id, name: r.name });
const lookupThread = id => Object.hasOwn(db.threads, id) ? db.threads[id] : null;
const append = (thread, kind, content, id = randomUUID()) => {
  thread.messages.push({ id, kind, content, at: now() });
  if (kind === 'guest') {
    thread.unread = true;
    thread.closed = false;
  }
};
function autoTemplate(thread, message) {
  return [...db.templates].filter(t => t.enabled && db.categories.some(c => c.id === t.category && c.scope === 'auto'))
    .sort((a,b) => Number(Boolean(b.match)) - Number(Boolean(a.match)))
    .find(t => (t.channel === 'all' || t.channel === thread.source) &&
      (!t.match || message.content.toLowerCase().includes(t.match.toLowerCase())));
}
function templateText(template, thread) {
  const room = db.rooms.find(r => r.id === thread.roomId);
  const values = { guest: thread.name, room: room?.name || thread.roomLabel || '', guide: room?.guide || '', passport_form: room?.passportSubmit || '' };
  return template.text.replace(/\{\{(guest|room|guide|passport_form)\}\}/g, (_, key) => values[key]);
}
function mergeHostex(detail) {
  if (!detail?.id || !Array.isArray(detail.messages)) throw new Error('호스텍스 대화 형식이 올바르지 않습니다.');
  const id = 'hostex:' + detail.id;
  const activity = [...(detail.activities || [])].reverse().find(a => a.property);
  const property = activity?.property;
  const room = property && db.rooms.find(r => r.propertyId && r.propertyId === String(property.id));
  const thread = lookupThread(id) || { id, source:'hostex', unread:false, messages:[] };
  Object.assign(thread, { externalId: detail.id, name: detail.guest?.name || '호스텍스 손님',
    roomId: room?.id || '', propertyId: property?.id == null ? '' : String(property.id),
    roomLabel: property?.title || '', channel: detail.channel_type || 'Hostex',
    checkIn: activity?.check_in_date, checkOut: activity?.check_out_date });
  const existing = new Map(thread.messages.map(m => [m.id,m]));
  for (const raw of detail.messages) {
    if (!raw.id || !Number.isFinite(Date.parse(raw.created_at))) continue;
    const incoming = messageFromHostex(raw);
    if (!existing.has(incoming.id) && incoming.kind === 'guest') {
      thread.unread = true;
      thread.closed = false;
    }
    const match = incoming.kind !== 'guest' && incoming.kind !== 'ai' && [...existing.values()].find(m =>
      m.local && m.content === incoming.content &&
      Math.abs(Date.parse(m.at) - Date.parse(incoming.at)) <= 120000);
    if (match) {
      incoming.kind = match.kind;
      existing.delete(match.id);
    }
    const previous = existing.get(incoming.id);
    if (previous?.kind === 'auto' && incoming.kind !== 'ai' && incoming.kind !== 'guest') incoming.kind = 'auto';
    existing.set(incoming.id,incoming);
  }
  thread.messages = [...existing.values()].sort(dateSort);
  db.threads[id] = thread;
  save();
  return thread;
}
function recordSent(thread, kind, content) {
  append(thread, kind, content);
  thread.messages.at(-1).local = true;
  if (kind === 'staff') thread.unread = false;
  save();
}
let working = false;
async function processJobs() {
  if (!client || working) return;
  working = true;
  try {
    for (const [id, job] of Object.entries(db.jobs)) {
      if (job.status !== 'queued' || job.due > Date.now()) continue;
      let thread, message;
      try {
        thread = mergeHostex(await client.detail(job.conversation));
        message = thread.messages.find(m => m.id === job.message);
        if (!message) throw new Error('메시지 동기화 대기 중입니다.');
      } catch (failure) {
        job.attempts += 1;
        job.due = Date.now() + 15000 * job.attempts;
        if (job.attempts >= 5) Object.assign(job, { status:'failed', error: failure.message });
        save();
        continue;
      }
      const template = message.kind === 'guest' && autoTemplate(thread, message);
      const content = template && templateText(template, thread).trim();
      if (!content) {
        job.status = 'done';
        save();
        continue;
      }
      job.status = 'sending';
      save();
      try {
        await client.send(thread.externalId, content);
        recordSent(thread,'auto',content);
        job.status = 'done';
      } catch (failure) {
        Object.assign(job,{ status:'failed', error:failure.message });
      }
      save();
    }
  } finally { working = false; }
}
async function synchronize() {
  if (!client || db.sync.running) return;
  Object.assign(db.sync,{ running:true, error:'' });
  save();
  try {
    for await (const row of client.conversations()) {
      const thread = lookupThread('hostex:' + row.id);
      if (thread && row.last_message_at &&
          thread.messages.some(m => !m.local && Date.parse(m.at) === Date.parse(row.last_message_at))) continue;
      mergeHostex(await client.detail(row.id));
    }
    db.sync.at = now();
  } catch (failure) { db.sync.error = failure.message; }
  finally { db.sync.running = false; save(); }
}
db.sync.running = false;
for (const job of Object.values(db.jobs)) {
  if (job.status === 'sending') Object.assign(job, { status:'failed', error:'이전 전송 결과를 확인해 주세요.' });
}
save();
if (client) {
  setInterval(() => void processJobs(), 15000).unref();
  setInterval(() => void synchronize(), Math.max(2, Number(HOSTEX_SYNC_MINUTES) || 15) * 60000).unref();
  void synchronize();
  void processJobs();
}
const rates = new Map();
const rate = (key, max) => {
  const time = Date.now();
  let entry = rates.get(key);
  if (!entry || entry.until <= time) { entry = { count:0, until:time + 60000 }; rates.set(key,entry); }
  if (++entry.count > max) throw err(429,'잠시 후 다시 시도해 주세요.');
};
setInterval(() => { for (const [key, item] of rates) if (item.until <= Date.now()) rates.delete(key); },60000).unref();
const files = {
  '/': ['public/index.html','text/html'], '/guest.js': ['public/guest.js','text/javascript'],
  '/app.js': ['public/app.js','text/javascript'], '/ui.js': ['public/ui.js','text/javascript'], '/style.css': ['public/style.css','text/css'],
  '/icons.js': ['node_modules/lucide/dist/umd/lucide.min.js','text/javascript'],
  '/font.woff2': ['node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2','font/woff2']
};
const json = (res, obj, code = 200) => {
  res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
};
function requireAdmin(req,res) {
  if (demo) return;
  const expected = 'Basic ' + Buffer.from(ADMIN_USER + ':' + ADMIN_PASSWORD).toString('base64');
  if (equal(req.headers.authorization,expected)) return;
  res.setHeader('WWW-Authenticate','Basic realm="GuestDesk", charset="UTF-8"');
  throw err(401,'관리자 로그인이 필요합니다.');
}
const server = createServer(async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
    const method = req.method;
    const asset = path.startsWith('/chat/') ? ['public/guest.html','text/html'] : files[path];
    if (method === 'GET' && asset) {
      if (path === '/') requireAdmin(req,res);
      const content = readFileSync(resolve(root,asset[0]));
      res.writeHead(200, { 'Content-Type':asset[1] + (asset[1].startsWith('text/') ? '; charset=utf-8' : '') });
      return res.end(content);
    }
    if (path === '/api/hostex/webhook' && method === 'POST') {
      if (!client || !equal(HOSTEX_WEBHOOK_SECRET,req.headers['hostex-webhook-secret-token'])) throw err(401,'인증이 필요합니다.');
      const event = await body(req);
      if (event.event === 'message_created' && event.conversation_id && event.message_id) {
        const key = JSON.stringify([event.conversation_id,event.message_id]);
        if (!Object.hasOwn(db.jobs,key)) {
          db.jobs[key] = { conversation:String(event.conversation_id), message:String(event.message_id), status:'queued', due:Date.now(), attempts:0 };
          save();
        }
        json(res,{ ok:true });
        void processJobs();
        return;
      }
      return json(res,{ ok:true });
    }
    if (method !== 'GET' && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))
      throw err(415,'JSON 요청이 필요합니다.');
    if (parts[0] === 'api' && parts[1] === 'guest' && parts.length === 3) {
      const room = need(db.rooms.find(r => r.qr && r.qr === parts[2]),'이 QR 코드는 사용할 수 없습니다.');
      const session = req.headers['x-guest-session'];
      const candidate = session && lookupThread('qr:' + session);
      const thread = candidate?.qr === room.qr ? candidate : null;
      if (session && !thread) throw err(404,'이 채팅 세션을 사용할 수 없습니다.');
      const guestView = value => ({ room:publicRoom(room), session:value?.id.slice(3), messages:value?.messages || [] });
      if (method === 'GET') return json(res,guestView(thread));
      if (method === 'POST') {
        rate('guest:' + room.id,40);
        const input = await body(req);
        const content = required(input.text,3500,'메시지');
        const target = thread || { id:'qr:' + randomUUID(), qr:room.qr, source:'qr', roomId:room.id,
          name:required(input.name,60,'이름'), channel:'객실 QR', unread:true, messages:[] };
        db.threads[target.id] = target;
        append(target,'guest',content);
        const template = autoTemplate(target,target.messages.at(-1));
        const response = template && templateText(template,target).trim();
        if (response) append(target,'auto',response);
        save();
        return json(res,guestView(target));
      }
    }
    if (!path.startsWith('/api/')) throw err(404,'페이지를 찾을 수 없습니다.');
    requireAdmin(req,res);
    if (method === 'GET' && path === '/api/state') {
      return json(res, { rooms:db.rooms, categories:db.categories, templates:db.templates,
        threads:Object.values(db.threads).map(({qr, ...thread}) => thread), demo, timezone:HOTEL_TIMEZONE, nightEnd:NIGHT_END,
        hostex: Boolean(client), sync:db.sync, publicUrl:PUBLIC_URL || '',
        autoFailures:Object.values(db.jobs).filter(j => j.status === 'failed').map(j => ({ conversation:j.conversation, error:j.error })) });
    }
    if (method === 'POST' && path === '/api/sync') {
      if (!client) throw err(409,'호스텍스 API 토큰을 연결해 주세요.');
      void synchronize();
      return json(res,{ ok:true },202);
    }
    if (parts[1] === 'threads' && parts[2]) {
      const thread = need(lookupThread(parts[2]));
      if (method === 'PATCH' && parts.length === 3) {
        const input = await body(req);
        if (typeof input.unread === 'boolean') thread.unread = input.unread;
        if (typeof input.closed === 'boolean') { thread.closed = input.closed; if (input.closed) thread.unread = false; }
        save();
        return json(res,{ ok:true });
      }
      if (method === 'POST' && parts[3] === 'reply') {
        const input = await body(req);
        const content = required(input.text,3500,'답장');
        const key = required(input.key,100,'전송 키');
        const sendKey = JSON.stringify([thread.id,key]);
        if (db.sends[sendKey] === 'done') return json(res,{ ok:true });
        if (db.sends[sendKey]) throw err(409,'이전 전송 결과를 대화 기록에서 확인해 주세요.');
        db.sends[sendKey] = 'pending';
        save();
        try {
          if (thread.source === 'hostex' && !thread.demo) {
            if (!client) throw err(409,'호스텍스 API 토큰을 연결해 주세요.');
            await client.send(thread.externalId,content);
          }
          recordSent(thread,'staff',content);
          db.sends[sendKey] = 'done';
          save();
        } catch (failure) {
          db.sends[sendKey] = 'failed';
          save();
          throw failure;
        }
        return json(res,{ok:true});
      }
    }
    if (parts[1] === 'rooms' && parts[2] && parts[3] === 'qr') {
      const room = need(db.rooms.find(r => r.id === parts[2]));
      if (method === 'POST') { room.qr ||= randomUUID(); save(); return json(res,{ ok:true }); }
      if (method === 'DELETE') { delete room.qr; save(); return json(res,{ ok:true }); }
      if (method === 'GET') {
        need(room.qr,'QR 코드를 먼저 생성해 주세요.');
        const refererOrigin = req.headers.referer ? new URL(req.headers.referer).origin : '';
        const base = PUBLIC_URL || (demo && refererOrigin) || `http://${req.headers.host}`;
        const chatUrl = new URL('/chat/' + room.qr,base).href;
        const png = await QRCode.toBuffer(chatUrl, { width:320, margin:2, color:{ dark:'#171531', light:'#ffffff' } });
        res.writeHead(200, { 'Content-Type':'image/png' });
        return res.end(png);
      }
    }
    const collection = { rooms:db.rooms, templates:db.templates, categories:db.categories }[parts[1]];
    if (Array.isArray(collection) && parts.length <= 3 && ['POST','PUT','DELETE'].includes(method)) {
      const current = parts[2] ? need(collection.find(item => item.id === parts[2])) : null;
      if (method === 'DELETE') {
        need(current);
        if (parts[1] === 'categories' && db.templates.some(t => t.category === current.id))
          throw err(409,'카테고리에 저장된 템플릿을 먼저 이동하거나 삭제해 주세요.');
        collection.splice(collection.indexOf(current),1);
      } else {
        const input = await body(req);
        let value;
        if (parts[1] === 'rooms') {
          value = { name:required(input.name,100,'객실명'), propertyId:clean(input.propertyId), guide:httpsUrl(input.guide), passport:httpsUrl(input.passport), passportSubmit:httpsUrl(input.passportSubmit) };
          if (value.propertyId && db.rooms.some(r => r.id !== current?.id && r.propertyId === value.propertyId))
            throw err(409,'이미 연결된 호스텍스 객실 ID입니다.');
        } else if (parts[1] === 'categories') {
          value = { name:required(input.name,100,'카테고리 이름'), scope:current?.scope || (input.scope === 'auto' ? 'auto' : 'manual') };
        } else {
          const category = need(db.categories.find(c => c.id === input.category),'카테고리를 먼저 선택해 주세요.');
          value = { category:category.id, title:required(input.title,100,'템플릿 이름'), text:required(input.text,3500,'답장 내용'),
            enabled:category.scope === 'auto' && input.enabled === true, match:clean(input.match), channel:['qr','hostex'].includes(input.channel) ? input.channel : 'all' };
        }
        if (current) Object.assign(current,value);
        else collection.push({ id:randomUUID(), ...value });
        if (parts[1] === 'rooms') {
          for (const thread of Object.values(db.threads)) {
            if (!thread.propertyId) continue;
            thread.roomId = db.rooms.find(r => r.propertyId === thread.propertyId)?.id || '';
          }
        }
      }
      save();
      return json(res,{ ok:true });
    }
    throw err(404,'요청을 찾을 수 없습니다.');
  } catch (failure) {
    if (failure.status) return json(res,{ error:failure.message },failure.status);
    if (partsAreHostexFailure(req,failure)) return json(res,{ error:failure.message },502);
    console.error(failure.name, failure.code || 'internal error');
    return json(res,{ error:'서버에서 요청을 처리하지 못했습니다.' },500);
  }
});
function partsAreHostexFailure(req, failure) {
  return req.url.startsWith('/api/threads/') && failure.message.startsWith('호스텍스');
}
server.listen(Number(PORT),HOST,() => console.log(`GuestDesk listening on ${HOST}:${PORT}`));
