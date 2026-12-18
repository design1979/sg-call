import { randomUUID } from 'node:crypto';

export function seed(demo, timezone) {
  const rooms = demo ? [
    { id: '201', name: '201호 · 스탠다드 더블', propertyId: '', guide: 'https://example.com/check-in/201', passport: '', qr: randomUUID() },
    { id: '302', name: '302호 · 디럭스 더블', propertyId: '', guide: 'https://example.com/check-in/302', passport: '', qr: randomUUID() },
    { id: '405', name: '405호 · 프리미어 스위트', propertyId: '', guide: '', passport: '' },
    { id: '501', name: '501호 · 패밀리 트윈', propertyId: '', guide: '', passport: '' }
  ] : [];
  const categories = [
    { id: 'arrival', name: '체크인 안내', scope: 'manual' },
    { id: 'stay', name: '객실 이용 안내', scope: 'manual' },
    { id: 'welcome', name: '첫 응답 및 문의 접수', scope: 'auto' }
  ];
  const templates = [
    { id: 'checkin', category: 'arrival', title: '체크인 시간 안내', text: '안녕하세요, {{guest}}님. 체크인은 오후 3시부터 가능합니다. 짐 보관이 필요하시면 말씀해 주세요.' },
    { id: 'wifi', category: 'stay', title: 'Wi-Fi 안내', text: '객실 안내판에서 Wi-Fi 이름과 비밀번호를 확인하실 수 있습니다. 연결이 어려우시면 알려 주세요.' },
    { id: 'welcome-response', category: 'welcome', title: '문의 접수 안내', text: '안녕하세요, {{guest}}님. 문의가 접수되었습니다. 확인 후 답변드리겠습니다.', enabled: demo, match: '', channel: 'all' }
  ];
  const threads = {};
  if (demo) {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format(new Date());
    const rows = [
      ['d1','김서연','201','Airbnb','14:42','체크인은 몇 시부터 가능한가요? 혹시 일찍 도착하면 짐을 맡길 수 있을까요?','guest',true],
      ['d2','박민준','302','객실 QR','14:18','객실 와이파이 비밀번호를 알려주실 수 있나요?','guest',true],
      ['d3','Emma Wilson','405','Booking.com','13:56','Yes, you can store your luggage at the front desk before check-in.','ai',false],
      ['d4','이하은','501','Airbnb','12:31','내일 체크아웃 안내드립니다. 오전 11시까지 퇴실해 주세요.','auto',false],
      ['d5','정지우','201','Agoda','09:12','주차는 어디에 하면 되나요? 차량 한 대입니다.','guest',true],
      ['d6','Alex Chen','302','Airbnb','02:05','Hi, can I check in after midnight?','guest',true],
      ['d7','최유진','405','객실 QR','00:47','현관에서 호출 버튼이 작동하지 않아요.','guest',true],
      ['d8','오지훈','501','Booking.com','00:16','안내해 주셔서 감사합니다.','guest',false]
    ];
    for (const [id, name, roomId, channel, time, content, kind, unread] of rows) {
      const at = new Date(`${today}T${time}:00+09:00`).toISOString();
      threads[id] = { id, name, roomId, channel, source: channel === '객실 QR' ? 'qr' : 'hostex', demo: true, unread, messages: [
        { id: id + '-1', at, kind, content }
      ] };
    }
    threads.d1.messages.unshift({ id:'intro', kind:'auto', at: new Date(`${today}T14:30:00+09:00`).toISOString(), content:'예약해 주셔서 감사합니다, 김서연님! 체크인 당일에 이용 안내를 보내드리겠습니다.' });
    threads.d3.messages.unshift({ id:'emma', kind:'guest', at:new Date(`${today}T13:49:00+09:00`).toISOString(), content:'Can I leave my bags before check-in?' });
  }
  return { rooms, categories, templates, threads, jobs: {}, sends: {}, sync: {} };
}
