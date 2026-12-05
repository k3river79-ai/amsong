// 마가복음 암송 일기 — 그룹 공유판 (Firebase Firestore)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { initializeFirestore, persistentLocalCache, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, onSnapshot, arrayUnion } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = ymd(new Date());
const COLORS = ['#ff7a59', '#8a6cff', '#2bb3a3', '#f2a20c', '#e2558f', '#3a86ff', '#6bab3a', '#a0522d'];
const SLABEL = { practice: '연습', almost: '거의 외움', pass: '⭐ 통과' };
const STAR = '<svg class="st" viewBox="0 0 24 24"><path d="M12 2l3 6.2 6.8 1-4.9 4.7 1.2 6.7L12 17.4 5.9 20.6l1.2-6.7L2.2 9.2l6.8-1z" fill="#ffc22e" stroke="#b07a00" stroke-width="1.2"/></svg>';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const newCode = () => 'g' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const note = t => { $('#note').textContent = t || ''; };
const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch (e) { return d } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) { } } };

/* ---------- Firebase ---------- */
const CFG = window.FIREBASE_CONFIG;
let db = null;
if (CFG && CFG.apiKey) {
  const app = initializeApp(CFG);
  try { db = initializeFirestore(app, { localCache: persistentLocalCache() }); } catch (e) { db = initializeFirestore(app, {}); }
}

/* ---------- state ---------- */
let groups = ls.get('groups', []);          // [{code,name}]
let cur = ls.get('curGroup', null);         // code
let grp = { name: '', kids: [], verses: [] }, recs = [];
let isAdm = false;
let devKey = ls.get('devKey', null); if (!devKey) { devKey = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join(''); ls.set('devKey', devKey); }
let myHash = '';
const mine = k => !!k && (isAdm || (!!k.devHash && k.devHash === myHash));
const canKid = id => mine(grp.kids.find(k => k.id === id));
const sha = async t => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('amsong:' + t))), b => b.toString(16).padStart(2, '0')).join('');
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
async function checkAdm() {
  if (!myHash) myHash = await sha('dev:' + devKey);
  const key = ls.get('admin:' + cur, null);
  isAdm = !!(grp.ownerHash && key && await sha(key) === grp.ownerHash);
  document.body.classList.toggle('is-adm', isAdm);
  $('#admNone').hidden = !!grp.ownerHash; $('#admYes').hidden = !isAdm; $('#admNo').hidden = !grp.ownerHash || isAdm;
  if (isAdm) $('#admCode').textContent = key;
  $('#gName').readOnly = !isAdm;
}
let recsLoaded = false;
const st = { autoPicked: false, kid: null, verse: null, mode: 'full', hidden: new Set(), month: TODAY.slice(0, 7), sel: TODAY, status: 'practice', editV: null, delArm: null };
let pending = null, mr = null, chunks = [], tick = null, t0 = 0, unsub = [];
const kidById = id => grp.kids.find(k => k.id === id);
const verseById = id => grp.verses.find(v => v.id === id);
const chapOf = v => { const m = /(\d+)\s*:/.exec(v?.ref || ''); return m ? m[1] : '기타'; };
const verseLabel = v => { const m = /:\s*(.+)$/.exec(v.ref || ''); return m ? m[1] + '절' : v.ref; };
const gRef = () => doc(db, 'groups', cur);
const saveGroup = async patch => { try { await updateDoc(gRef(), patch); return true; } catch (e) { note('저장하지 못했어요. (' + (e.code || e.message || '') + ')'); return false; } };

/* ---------- group join / switch ---------- */
function rememberGroup(code, name) {
  const g = groups.find(x => x.code === code);
  if (g) g.name = name || g.name; else groups.push({ code, name: name || '그룹' });
  ls.set('groups', groups);
}
function switchGroup(code) {
  unsub.forEach(f => f()); unsub = [];
  cur = code; ls.set('curGroup', cur);
  grp = { name: '', kids: [], verses: [] }; recs = []; st.kid = st.verse = null;
  const pick = ls.get('pick:' + cur, null); if (pick) { st.kid = pick.kid; st.verse = pick.verse; }
  if (!cur || !db) return render();
  const t = setTimeout(() => note('기록을 불러오는 중이에요… 인터넷 연결을 확인해 주세요.'), 10000);
  unsub.push(onSnapshot(gRef(), s => {
    clearTimeout(t); if ($('#note').textContent.startsWith('기록을 불러오는')) note('');
    if (!s.exists()) { note('이 그룹 코드를 찾을 수 없어요. 코드를 다시 확인해 주세요.'); return; }
    const d = s.data(); grp = { name: d.name || '', kids: d.kids || [], verses: d.verses || [], ownerHash: d.ownerHash || '' };
    const seen = new Set(); let dup = false;
    const fixed = grp.verses.map(v => { if (seen.has(v.id)) { dup = true; return { ...v, id: uid() }; } seen.add(v.id); return v; });
    if (dup) { grp.verses = fixed; saveGroup({ verses: fixed }); }
    rememberGroup(cur, grp.name); renderGroupBar(); checkAdm().then(render);
  }, e => { clearTimeout(t); note('그룹을 열 수 없어요. 코드를 확인해 주세요.'); }));
  unsub.push(onSnapshot(collection(db, 'groups', cur, 'recs'), s => {
    recs = s.docs.map(d => ({ id: d.id, ...d.data() })); recsLoaded = true; render();
  }, () => { }));
  renderGroupBar(); render();
}
async function createGroup(name) {
  const code = newCode();
  const key = newKey(); ls.set('admin:' + code, key);
  await setDoc(doc(db, 'groups', code), { name, kids: [], verses: [], created: Date.now(), ownerHash: await sha(key) });
  rememberGroup(code, name); switchGroup(code);
  return code;
}
async function joinGroup(code) {
  code = code.trim().replace(/^.*[?&]g=/, '').replace(/[^a-z0-9]/gi, '');
  if (code.length < 10) throw new Error('short');
  const s = await getDoc(doc(db, 'groups', code));
  if (!s.exists()) throw new Error('none');
  rememberGroup(code, s.data().name); switchGroup(code);
}
const inviteLink = () => `${location.origin}${location.pathname}?g=${cur}`;

function renderGroupBar() {
  const bar = $('#groupBar');
  bar.hidden = !groups.length;
  $('#groupSel').innerHTML = groups.map(g => `<option value="${esc(g.code)}"${g.code === cur ? ' selected' : ''}>${esc(g.name)}</option>`).join('') + '<option value="__new">+ 다른 그룹 추가</option>';
}
$('#groupSel').onchange = e => { if (e.target.value === '__new') { showSetup(true); e.target.value = cur; return; } switchGroup(e.target.value); };

function showSetup(on) {
  $('#setup').hidden = !on; $('#main').hidden = on;
  $('#setupBack').hidden = !groups.length;
}
$('#setupBack').onclick = () => showSetup(false);
$('#mkGroup').onclick = async () => {
  const n = $('#newGroupName').value.trim(); if (!n) return $('#setupMsg').textContent = '그룹 이름을 써 주세요. (예: 우리 가족)';
  $('#setupMsg').textContent = '만드는 중…';
  try { await createGroup(n); $('#newGroupName').value = ''; $('#setupMsg').textContent = ''; showSetup(false); openTab('set'); note('그룹을 만들었어요! "구절·설정"에서 이름과 구절을 넣고, 초대 링크를 보내 주세요.'); }
  catch (e) { $('#setupMsg').textContent = '그룹을 만들지 못했어요. 인터넷 연결을 확인해 주세요.'; }
};
$('#joinBtn').onclick = async () => {
  $('#setupMsg').textContent = '찾는 중…';
  try { await joinGroup($('#joinCode').value); $('#joinCode').value = ''; $('#setupMsg').textContent = ''; showSetup(false); }
  catch (e) { $('#setupMsg').textContent = '그 코드로 된 그룹이 없어요. 받은 링크나 코드를 다시 확인해 주세요.'; }
};

/* ---------- tabs ---------- */
function openTab(name) {
  $$('.tabs button').forEach(x => x.setAttribute('aria-selected', x.dataset.tab === name));
  ['today', 'cal', 'set'].forEach(t => $('#tab-' + t).hidden = t !== name);
  render(); window.scrollTo(0, 0);
}
$$('.tabs button').forEach(b => b.onclick = () => openTab(b.dataset.tab));

/* ---------- today ---------- */
function nextFor(kid) {
  const vs = grp.verses; if (!vs.length) return null;
  const passed = new Set(recs.filter(r => r.kid === kid && r.status === 'pass').map(r => r.verse));
  let last = -1; vs.forEach((v, i) => { if (passed.has(v.id)) last = i; });
  let i = last + 1; while (i < vs.length && passed.has(vs[i].id)) i++;
  return vs[Math.min(i, vs.length - 1)].id;
}
function renderToday() {
  if (typeof stopWords === 'function' && $('#wordBtn') && $('#wordBtn').textContent.startsWith('⏹') && renderToday._v !== st.verse) stopWords();
  renderToday._v = st.verse;
  if (!kidById(st.kid) || (!st.kidTouched && !mine(kidById(st.kid)) && grp.kids.some(k => mine(k)))) st.kid = (grp.kids.find(k => mine(k)) || grp.kids[0])?.id || null;
  if (!st.autoPicked && recsLoaded && st.kid && grp.verses.length) { st.verse = nextFor(st.kid); st.autoPicked = true; }
  if (!verseById(st.verse)) st.verse = grp.verses[0]?.id || null;
  $('#kidPick').innerHTML = grp.kids.length ? grp.kids.map(k => `<button class="kid" style="--c:${esc(k.color)}" data-k="${esc(k.id)}" aria-pressed="${k.id === st.kid}">${esc(k.name)}${mine(k) && !isAdm ? ' ✏️' : ''}</button>`).join('') : '<span class="hint">"구절·설정" 탭에서 우리 아이 이름을 먼저 추가해 주세요.</span>';
  const ro = !!st.kid && !canKid(st.kid);
  $('#micBtn').disabled = ro; $('#saveBtn').disabled = ro; $('#micBtn').style.opacity = ro ? .4 : '';
  $('#roHint').hidden = !ro; if (ro) $('#roHint').textContent = `${kidById(st.kid)?.name || ''}의 진도는 볼 수만 있어요. 우리 아이(✏️)를 고르면 녹음할 수 있어요.`;
  if (!grp.verses.length) { $('#chapPick').innerHTML = '<option>장</option>'; $('#versePick').innerHTML = '<option>구절이 아직 없어요</option>'; $('#vRef').textContent = ''; $('#vText').innerHTML = '<span style="font-size:18px;font-weight:600">"구절·설정" 탭에서 구절 파일을 넣어 주세요.</span>'; $('#vMean').textContent = ''; return; }
  const passed = new Set(recs.filter(r => r.kid === st.kid && r.status === 'pass').map(r => r.verse));
  const have = new Set(grp.verses.map(chapOf));
  const chaps = [...Array.from({ length: 16 }, (_, i) => String(i + 1)), ...[...have].filter(c => !/^([1-9]|1[0-6])$/.test(c))];
  const curCh = chapOf(verseById(st.verse));
  $('#chapPick').innerHTML = chaps.map(c => { const vs = grp.verses.filter(v => chapOf(v) === c); const done = vs.filter(v => passed.has(v.id)).length; if (!vs.length) return `<option value="${esc(c)}" disabled>${esc(c)}장 (아직 없음)</option>`; return `<option value="${esc(c)}"${c === curCh ? ' selected' : ''}>${c === '기타' ? '기타' : esc(c) + '장'}${done ? ` (⭐${done}/${vs.length})` : ''}</option>`; }).join('');
  $('#versePick').innerHTML = grp.verses.filter(v => chapOf(v) === curCh).map(v => `<option value="${esc(v.id)}"${v.id === st.verse ? ' selected' : ''}>${passed.has(v.id) ? '⭐ ' : ''}${esc(verseLabel(v))}</option>`).join('');
  const v = verseById(st.verse);
  $('#vRef').textContent = v ? v.ref : ''; $('#vMean').textContent = v?.mean || ''; $('#vMean').hidden = !showMean; $('#meanBtn').textContent = showMean ? '한글 뜻 끄기' : '한글 뜻 켜기'; $('#meanBtn').classList.toggle('on', !showMean);
  const words = (v?.text || '').split(/\s+/).filter(Boolean);
  $('#vText').innerHTML = words.map((w, i) => {
    let show = esc(w), hid = false;
    if (st.mode === 'first' && !st.hidden.has(i)) show = esc(w.replace(/([A-Za-z])([A-Za-z’'\-]*)/, (m, a, b) => a + b.replace(/[A-Za-z]/g, '_')));
    if (st.mode === 'hide' ? !st.hidden.has(i) : (st.mode === 'full' && st.hidden.has(i))) hid = true;
    return `<span class="w${hid ? ' h' : ''}" data-i="${i}">${show}</span>`;
  }).join(' ');
  $$('.modes [data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === st.mode));
  $$('#statusPick .btn').forEach(b => b.setAttribute('aria-pressed', b.dataset.s === st.status));
  if (!$('#recDate').value) $('#recDate').value = TODAY;
}
const remember = () => ls.set('pick:' + cur, { kid: st.kid, verse: st.verse });
function moveVerse(n) { const i = grp.verses.findIndex(v => v.id === st.verse); const j = Math.min(grp.verses.length - 1, Math.max(0, i + n)); st.verse = grp.verses[j]?.id; st.hidden.clear(); remember(); renderToday(); }
let showMean = ls.get('showMean', true);
$('#meanBtn').onclick = () => { showMean = !showMean; ls.set('showMean', showMean); renderToday(); };
$('#prevV').onclick = () => moveVerse(-1); $('#nextV').onclick = () => moveVerse(1);
$('#kidPick').onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; st.kid = b.dataset.k; st.kidTouched = true; if (recsLoaded) st.verse = nextFor(st.kid); st.hidden.clear(); remember(); renderToday(); };
$('#chapPick').onchange = e => { const v = grp.verses.find(x => chapOf(x) === e.target.value); if (v) { st.verse = v.id; st.hidden.clear(); remember(); renderToday(); } };
$('#versePick').onchange = e => { st.verse = e.target.value; st.hidden.clear(); remember(); renderToday(); };
$('#vText').onclick = e => { const w = e.target.closest('[data-i]'); if (!w) return; const i = +w.dataset.i; st.hidden.has(i) ? st.hidden.delete(i) : st.hidden.add(i); renderToday(); };
$$('.modes [data-mode]').forEach(b => b.onclick = () => { st.mode = b.dataset.mode; st.hidden.clear(); renderToday(); });
$('#statusPick').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; st.status = b.dataset.s; renderToday(); };
let rate = ls.get('rate', 0.85); if (rate < 0.7) rate = 0.85;
const paintRate = () => $$('#rateBox [data-rate]').forEach(b => b.classList.toggle('on', +b.dataset.rate === rate));
$('#rateBox').onclick = e => { const b = e.target.closest('[data-rate]'); if (!b) return; rate = +b.dataset.rate; ls.set('rate', rate); paintRate(); $('#listen').click(); };
paintRate();
const inApp = /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent);
let wordRun = 0;
const stopWords = () => { wordRun++; if (window.speechSynthesis) speechSynthesis.cancel(); $$('#vText .w.say').forEach(x => x.classList.remove('say')); $('#wordBtn').textContent = '🔤 한 단어씩'; };
$('#wordBtn').onclick = () => {
  if ($('#wordBtn').textContent.startsWith('⏹')) return stopWords();
  const v = verseById(st.verse); if (!v || !window.speechSynthesis) return note('이 휴대폰에서는 듣기 기능을 쓸 수 없어요.');
  stopWords(); const run = ++wordRun; pickVoice();
  const words = v.text.split(/\s+/).filter(Boolean); $('#wordBtn').textContent = '⏹ 멈추기';
  let i = 0;
  const next = () => {
    if (run !== wordRun) return;
    $$('#vText .w.say').forEach(x => x.classList.remove('say'));
    if (i >= words.length) { $('#wordBtn').textContent = '🔤 한 단어씩'; return; }
    const el = $(`#vText .w[data-i="${i}"]`); if (el) { el.classList.add('say'); el.scrollIntoView({ block: 'nearest' }); }
    const w = words[i].replace(/[^A-Za-z0-9'’\-]/g, '') || words[i];
    const u = new SpeechSynthesisUtterance(w); u.lang = 'en-US'; u.rate = Math.min(rate, .85); if (enVoice) u.voice = enVoice;
    u.onend = u.onerror = () => { i++; setTimeout(next, 450); };
    speechSynthesis.speak(u);
  };
  speechSynthesis.cancel(); next();
};
let enVoice = null;
const pickVoice = () => { const vs = window.speechSynthesis ? speechSynthesis.getVoices() : []; enVoice = vs.find(x => /^en(-|_)US/i.test(x.lang)) || vs.find(x => /^en/i.test(x.lang)) || null; };
if (window.speechSynthesis) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
$('#listen').onclick = () => {
  const v = verseById(st.verse); if (!v) return;
  if (!window.speechSynthesis) return note(inApp ? '카카오톡 안에서 열면 듣기가 안 돼요. 오른쪽 위 ⋮ → "다른 브라우저로 열기"(크롬)를 눌러 주세요.' : '이 브라우저에서는 듣기가 안 돼요. 크롬으로 열어 주세요.');
  pickVoice();
  if (!enVoice && speechSynthesis.getVoices().length) note('휴대폰에 영어 음성이 없어요. 설정 → "텍스트 음성 변환(TTS)"에서 Google 음성 엔진의 영어 음성을 설치해 주세요.');
  speechSynthesis.cancel(); speechSynthesis.resume();
  const u = new SpeechSynthesisUtterance(v.text); u.lang = 'en-US'; u.rate = rate; if (enVoice) u.voice = enVoice;
  let started = false; u.onstart = () => { started = true; };
  u.onerror = () => note(inApp ? '카카오톡 안에서 열면 듣기가 안 될 수 있어요. ⋮ → "다른 브라우저로 열기"(크롬)를 눌러 주세요.' : '소리를 내지 못했어요. 무음 모드와 미디어 볼륨을 확인해 주세요.');
  speechSynthesis.speak(u);
  setTimeout(() => { if (!started && !speechSynthesis.speaking) note(inApp ? '카카오톡 안에서는 듣기가 안 될 수 있어요. ⋮ → "다른 브라우저로 열기"(크롬)를 눌러 주세요.' : '소리가 안 나면 미디어 볼륨을 올리고, 설정 → "텍스트 음성 변환(TTS)"에서 영어 음성을 설치해 주세요.'); }, 2500);
};

/* ---------- recording ---------- */
const MAX_SEC = 180;
function setPending(blob) {
  if (pending?.url) URL.revokeObjectURL(pending.url);
  pending = { blob, url: URL.createObjectURL(blob) };
  const a = $('#pAudio'); a.src = pending.url; a.hidden = false; $('#noAudio').textContent = '녹음 완료! 들어보고 "기록 저장하기"를 누르세요. (다시 녹음해도 돼요)';
}
const fmt = ms => { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + pad(s % 60); };
$('#micBtn').onclick = async () => {
  if (mr && mr.state === 'recording') { mr.stop(); return; }
  if (st.kid && !canKid(st.kid)) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { $('#recHint').textContent = '이 브라우저에서는 녹음이 안 돼요. 크롬으로 열어 주세요.'; return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(m => MediaRecorder.isTypeSupported(m)) || '';
    mr = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 }); chunks = [];
    mr.ondataavailable = e => e.data.size && chunks.push(e.data);
    mr.onstop = () => { stream.getTracks().forEach(t => t.stop()); clearInterval(tick); $('#timer').hidden = true; $('#micBtn').classList.remove('live'); $('#micBtn').setAttribute('aria-label', '녹음 시작'); $('#recLabel').textContent = '다시 녹음하기'; setPending(new Blob(chunks, { type: mr.mimeType || mime || 'audio/webm' })); };
    mr.start(); t0 = Date.now(); $('#timer').textContent = '0:00'; $('#timer').hidden = false;
    tick = setInterval(() => { const ms = Date.now() - t0; $('#timer').textContent = fmt(ms); if (ms > MAX_SEC * 1000 && mr.state === 'recording') { mr.stop(); note('녹음은 한 번에 3분까지예요.'); } }, 250);
    $('#micBtn').classList.add('live'); $('#micBtn').setAttribute('aria-label', '녹음 멈추기'); $('#recLabel').textContent = '녹음 중… 다 하면 버튼을 다시 눌러요'; $('#recHint').textContent = '';
  } catch (err) { $('#recHint').textContent = '마이크를 쓸 수 없어요. 주소창 옆 자물쇠(또는 ⋮ → 설정 → 사이트 설정 → 마이크)에서 "허용"으로 바꿔 주세요.'; }
};
$('#fileIn').onchange = e => { const f = e.target.files[0]; if (f) setPending(f); e.target.value = ''; };
const toDataURL = b => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = rej; f.readAsDataURL(b); });

$('#saveBtn').onclick = async () => {
  const msg = $('#saveMsg');
  if (!db || !cur) { msg.textContent = '먼저 그룹에 들어가 주세요.'; return; }
  if (!st.kid || !st.verse) { msg.textContent = '이름과 구절을 먼저 골라 주세요.'; return; }
  if (!canKid(st.kid)) { msg.textContent = '다른 아이의 기록은 저장할 수 없어요.'; return; }
  const v = verseById(st.verse), k = kidById(st.kid), id = uid();
  const btn = $('#saveBtn'); btn.disabled = true; msg.textContent = '저장하는 중…';
  try {
    let hasAudio = false;
    if (pending) {
      const data = await toDataURL(pending.blob);
      if (data.length > 950000) { msg.textContent = '녹음이 너무 길어요. 2분 이내로 다시 녹음해 주세요.'; return; }
      await setDoc(doc(db, 'groups', cur, 'audio', id), { data });
      hasAudio = true;
    }
    await setDoc(doc(db, 'groups', cur, 'recs', id), { kid: st.kid, verse: st.verse, ref: v.ref, status: st.status, date: $('#recDate').value || TODAY, memo: $('#memo').value.trim(), hasAudio, ts: Date.now() });
    msg.textContent = st.status === 'pass' ? `⭐ ${k.name} — ${v.ref} 통과! 다음 구절로 넘어갔어요.` : `${k.name}의 기록을 저장했어요.`;
    if (st.status === 'pass') { const i = grp.verses.findIndex(x => x.id === st.verse); if (i >= 0 && i < grp.verses.length - 1) { st.verse = grp.verses[i + 1].id; st.hidden.clear(); remember(); } st.status = 'practice'; renderToday(); }
    $('#memo').value = ''; pending = null; $('#pAudio').hidden = true; $('#pAudio').removeAttribute('src'); $('#noAudio').textContent = '녹음을 하면 여기서 들어볼 수 있어요. 녹음 없이 기록만 남겨도 돼요.'; $('#recLabel').textContent = '눌러서 녹음하기';
  } catch (e) { msg.textContent = '저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'; }
  finally { btn.disabled = false; }
};

/* ---------- calendar ---------- */
function streak(kid) { const days = new Set(recs.filter(r => r.kid === kid).map(r => r.date)); const d = new Date(); if (!days.has(ymd(d))) d.setDate(d.getDate() - 1); let n = 0; while (days.has(ymd(d))) { n++; d.setDate(d.getDate() - 1); } return n; }
const passCount = kid => new Set(recs.filter(r => r.kid === kid && r.status === 'pass').map(r => r.verse)).size;
function renderCal() {
  const tot = grp.verses.length || 1;
  $('#stats').innerHTML = grp.kids.map(k => { const p = passCount(k.id); return `<div class="stat" style="--c:${esc(k.color)}"><b style="font:18px Jua,sans-serif">${esc(k.name)}</b><div class="n">${streak(k.id)}일 연속</div><div class="hint">외운 구절 ${p} / ${grp.verses.length}</div><div class="bar"><i style="width:${Math.round(p / tot * 100)}%"></i></div></div>`; }).join('');
  const [y, m] = st.month.split('-').map(Number);
  $('#mTitle').textContent = `${y}년 ${m}월`;
  const first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate();
  const by = {}; recs.forEach(r => { (by[r.date] = by[r.date] || []).push(r); });
  let h = '일월화수목금토'.split('').map(d => `<div class="dow">${d}</div>`).join('');
  for (let i = 0; i < first.getDay(); i++) h += '<div class="day out"></div>';
  for (let d = 1; d <= days; d++) {
    const key = `${y}-${pad(m)}-${pad(d)}`, rs = by[key] || [];
    const ks = [...new Set(rs.map(r => r.kid))].map(kidById).filter(Boolean);
    h += `<button class="day${key === TODAY ? ' today' : ''}" data-d="${key}" aria-pressed="${key === st.sel}">${d}${rs.some(r => r.status === 'pass') ? STAR : ''}<span class="dots">${ks.slice(0, 8).map(k => `<i style="--c:${esc(k.color)}"></i>`).join('')}</span></button>`;
  }
  $('#cal').innerHTML = h;
  $('#legend').innerHTML = grp.kids.map(k => `<span class="flex" style="gap:4px"><i style="width:10px;height:10px;border-radius:50%;background:${esc(k.color)};display:inline-block"></i>${esc(k.name)}</span>`).join('') + '<span>⭐ = 다 외운 날</span>';
  const [, sm, sd] = st.sel.split('-').map(Number);
  $('#dTitle').textContent = `${sm}월 ${sd}일 기록`;
  const list = (by[st.sel] || []).slice().sort((a, b) => a.ts - b.ts);
  $('#dayList').innerHTML = list.length ? list.map(r => { const k = kidById(r.kid) || { name: '(지운 이름)', color: '#999' }; return `<div class="item" style="--c:${esc(k.color)}">
    <div class="flex"><b>${esc(k.name)}</b><span>${esc(r.ref)}</span><span class="tag${r.status === 'pass' ? ' pass' : ''}">${esc(SLABEL[r.status] || r.status)}</span></div>
    ${r.hasAudio ? `<div class="aslot" data-a="${esc(r.id)}"><button class="btn" data-play="${esc(r.id)}">▶ 녹음 듣기</button></div>` : ''}
    ${r.memo ? `<div class="hint">${esc(r.memo)}</div>` : ''}
    ${!canKid(r.kid) ? '' : `<div><button class="btn${st.delArm === r.id ? ' danger' : ''}" data-del="${esc(r.id)}" style="min-height:36px;font-size:14px">${st.delArm === r.id ? '정말 지울까요? 한 번 더 누르세요' : '기록 지우기'}</button></div>`}</div>`; }).join('') : '<p class="hint">이 날은 기록이 없어요. "오늘 암송" 탭에서 날짜를 바꾸면 지난 날 기록도 남길 수 있어요.</p>';
}
$('#cal').onclick = e => { const b = e.target.closest('[data-d]'); if (!b) return; st.sel = b.dataset.d; st.delArm = null; renderCal(); };
$('#prevM').onclick = () => shiftM(-1); $('#nextM').onclick = () => shiftM(1);
function shiftM(n) { const [y, m] = st.month.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); st.month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; renderCal(); }
$('#dayList').onclick = async e => {
  const p = e.target.closest('[data-play]');
  if (p) {
    const id = p.dataset.play; p.textContent = '불러오는 중…'; p.disabled = true;
    try {
      const s = await getDoc(doc(db, 'groups', cur, 'audio', id));
      const slot = p.parentElement; const a = document.createElement('audio'); a.controls = true; a.src = s.data().data;
      slot.replaceChildren(a); a.play().catch(() => { });
    } catch (err) { p.textContent = '녹음을 불러오지 못했어요'; }
    return;
  }
  const b = e.target.closest('[data-del]'); if (!b) return; const id = b.dataset.del;
  if (st.delArm !== id) { st.delArm = id; renderCal(); return; }
  st.delArm = null; const r = recs.find(x => x.id === id); if (!r || !canKid(r.kid)) return;
  try { await deleteDoc(doc(db, 'groups', cur, 'recs', id)); if (r?.hasAudio) await deleteDoc(doc(db, 'groups', cur, 'audio', id)); } catch (err) { note('지우지 못했어요.'); }
};

/* ---------- settings ---------- */
function renderSet() {
  $('#gName').value = grp.name || '';
  $('#gCode').textContent = cur || '';
  $('#kidList').innerHTML = grp.kids.map(k => !mine(k) ? `<div class="vrow"><i style="width:14px;height:14px;border-radius:50%;background:${esc(k.color)};flex:none"></i><b style="font:17px Jua,sans-serif">${esc(k.name)}</b><span class="hint" style="margin-left:auto">보기만</span></div>` : `<div class="vrow kr"><input value="${esc(k.name)}" data-kname="${esc(k.id)}" aria-label="이름"><div class="sw">${COLORS.map(c => `<button style="background:${c}" data-kc="${esc(k.id)}" data-c="${c}" aria-pressed="${c === k.color}" aria-label="색"></button>`).join('')}</div><button class="btn${st.delArm === 'k' + k.id ? ' danger' : ''}" data-kdel="${esc(k.id)}" aria-label="삭제">${st.delArm === 'k' + k.id ? '삭제?' : '✕'}</button></div>`).join('') || '<p class="hint">아직 아무도 없어요.</p>';
  $('#devCode').textContent = devKey;
  if (false) $('#kidList').innerHTML = !isAdm ? (grp.kids.map(k => `<div class="vrow"><i style="width:14px;height:14px;border-radius:50%;background:${esc(k.color)};flex:none"></i><b style="font:17px Jua,sans-serif">${esc(k.name)}</b></div>`).join('') || '<p class="hint">아직 아무도 없어요.</p>') : grp.kids.map(k => `<div class="vrow kr"><input value="${esc(k.name)}" data-kname="${esc(k.id)}" aria-label="이름"><div class="sw">${COLORS.map(c => `<button style="background:${c}" data-kc="${esc(k.id)}" data-c="${c}" aria-pressed="${c === k.color}" aria-label="색"></button>`).join('')}</div><button class="btn${st.delArm === 'k' + k.id ? ' danger' : ''}" data-kdel="${esc(k.id)}" aria-label="삭제">${st.delArm === 'k' + k.id ? '삭제?' : '✕'}</button></div>`).join('') || '<p class="hint">아직 아무도 없어요.</p>';
  $('#verseList').innerHTML = grp.verses.map(v => `<div class="vrow"><div class="t"><b style="font:17px Jua,sans-serif">${esc(v.ref)}</b><small>${esc(v.text)}</small></div><div class="ticks">${grp.kids.slice(0, 8).map(k => `<i style="--c:${esc(k.color)}" class="${recs.some(r => r.kid === k.id && r.verse === v.id && r.status === 'pass') ? 'ok' : ''}"></i>`).join('')}</div>${isAdm ? `<button class="btn" data-vedit="${esc(v.id)}">고치기</button>` : ''}</div>`).join('') || '<p class="hint">아직 구절이 없어요. 아래 "구절 파일 넣기"를 눌러 주세요.</p>';
  $('#progress').innerHTML = grp.kids.map(k => { const p = passCount(k.id), n = recs.filter(r => r.kid === k.id).length; return `<div class="stat" style="--c:${esc(k.color)}"><b>${esc(k.name)}</b> · 외운 구절 ${p}개 · 총 ${n}번 기록 · ${streak(k.id)}일 연속<div class="bar"><i style="width:${Math.round(p / (grp.verses.length || 1) * 100)}%"></i></div></div>`; }).join('');
  const ed = st.editV && verseById(st.editV);
  $('#vfTitle').textContent = ed ? '구절 고치기' : '구절 하나 추가'; $('#fCancel').hidden = $('#fDel').hidden = !ed;
}
$('#gName').onchange = e => { if (!isAdm) return; const n = e.target.value.trim(); if (n && n !== grp.name) saveGroup({ name: n }); };
$('#copyLink').onclick = async () => {
  const link = inviteLink(), text = `"${grp.name}" 마가복음 암송 일기에 초대해요! 아래 링크를 크롬으로 열어 주세요.\n${link}`;
  try { if (navigator.share) { await navigator.share({ title: '마가복음 암송 일기', text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); $('#linkMsg').textContent = '초대 링크를 복사했어요. 카톡에 붙여넣기 하세요.'; }
  catch (e) { $('#linkMsg').textContent = link; }
};
$('#addKid').onclick = () => { const n = $('#newKid').value.trim(); if (!n) return; const k = { id: uid(), name: n, color: COLORS[grp.kids.length % COLORS.length], devHash: myHash }; st.kid = k.id; remember(); $('#newKid').value = ''; saveGroup({ kids: arrayUnion(k) }); };
$('#kidList').onchange = e => { const i = e.target.dataset.kname; if (!i || !canKid(i)) return; const n = e.target.value.trim(); const kids = grp.kids.map(k => k.id === i && n ? { ...k, name: n } : k); saveGroup({ kids }); };
$('#kidList').onclick = e => {
  const c = e.target.closest('[data-kc]'); if (c) { if (!canKid(c.dataset.kc)) return; const kids = grp.kids.map(k => k.id === c.dataset.kc ? { ...k, color: c.dataset.c } : k); saveGroup({ kids }); return; }
  const d = e.target.closest('[data-kdel]'); if (!d) return; const id = d.dataset.kdel; if (!canKid(id)) return;
  if (st.delArm !== 'k' + id) { st.delArm = 'k' + id; renderSet(); return; }
  st.delArm = null; saveGroup({ kids: grp.kids.filter(k => k.id !== id) });
};
$('#verseList').onclick = e => { if (!isAdm) return; const b = e.target.closest('[data-vedit]'); if (!b) return; const v = verseById(b.dataset.vedit); st.editV = v.id; $('#fRef').value = v.ref; $('#fText').value = v.text; $('#fMean').value = v.mean || ''; renderSet(); $('#fRef').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
function clearForm() { st.editV = null; st.delArm = null; $('#fRef').value = $('#fText').value = $('#fMean').value = ''; $('#fDel').textContent = '삭제'; renderSet(); }
$('#fCancel').onclick = clearForm;
$('#fSave').onclick = () => { if (!isAdm) return;
  const ref = $('#fRef').value.trim(), text = $('#fText').value.trim().replace(/\s+/g, ' '), mean = $('#fMean').value.trim();
  if (!ref || !text) return note('장:절과 영어 본문을 넣어 주세요.'); note('');
  const verses = st.editV ? grp.verses.map(v => v.id === st.editV ? { ...v, ref, text, mean } : v) : [...grp.verses, { id: uid(), ref, text, mean }];
  clearForm(); saveGroup({ verses });
};
$('#fDel').onclick = () => { if (!isAdm) return; if (st.delArm !== 'v') { st.delArm = 'v'; $('#fDel').textContent = '정말 삭제? 한 번 더'; return; } const id = st.editV; clearForm(); saveGroup({ verses: grp.verses.filter(v => v.id !== id) }); };
$('#versesIn').onchange = async e => { if (!isAdm) return;
  const f = e.target.files[0]; e.target.value = ''; if (!f) return; const m = $('#versesMsg');
  try {
    m.textContent = '파일 읽는 중… (' + f.name + ')';
    let d; try { d = JSON.parse(await f.text()); } catch (e) { m.textContent = '이 파일은 구절 파일이 아니에요. (' + f.name + ')'; return; }
    if (!Array.isArray(d.verses)) { m.textContent = '이 파일에는 구절이 없어요. (' + f.name + ')'; return; }
    if (d.updateMean) {
      const byRef = {}; d.verses.forEach(v => { if (v.ref) byRef[v.ref] = v.mean || ''; });
      let n = 0; const verses = grp.verses.map(v => { if (byRef[v.ref] !== undefined) { n++; return { ...v, mean: byRef[v.ref] }; } return v; });
      m.textContent = '바꾸는 중…';
      const ok = await saveGroup({ verses });
      m.textContent = ok ? `한글 번역 ${n}절을 바꿨어요. 그룹 모두에게 보여요.` : '저장하지 못했어요.';
      return;
    }
    if (d.replace) {
      // 한 절씩 나뉜 새 목록으로 바꾸기: 같은 절(또는 묶음의 첫 절)의 기존 번호를 이어받아 별·기록을 유지
      const byStart = {}; grp.verses.forEach(v => { const m = /^(.*\d+:\d+)/.exec(v.ref || ''); if (m && !byStart[m[1]]) byStart[m[1]] = v.id; });
      const taken = new Set();
      const verses = d.verses.filter(v => v.ref && v.text).map(v => { let id = byStart[v.ref]; if (!id || taken.has(id)) id = uid(); taken.add(id); return { id, ref: v.ref, text: v.text, mean: v.mean || '' }; });
      const keep = grp.verses.filter(v => !/^Mark (\d+):/.test(v.ref) || !verses.some(n => chapOf(n) === chapOf(v)));
      m.textContent = '바꾸는 중…';
      const ok = await saveGroup({ verses: [...verses, ...keep].sort((a, b) => { const p = r => { const x = /(\d+):(\d+)/.exec(r.ref) || [0, 99, 999]; return +x[1] * 1000 + +x[2]; }; return p(a) - p(b); }) });
      m.textContent = ok ? `구절을 한 절씩 ${verses.length}개로 바꿨어요. 그룹 모두에게 보여요.` : '구절을 저장하지 못했어요.';
      return;
    }
    const have = new Set(grp.verses.map(v => v.ref)); const add = d.verses.filter(v => v.ref && v.text && !have.has(v.ref)).map(v => ({ id: uid(), ref: v.ref, text: v.text, mean: v.mean || '' }));
    if (!add.length) { m.textContent = '이미 다 들어 있는 구절이에요.'; return; }
    m.textContent = '저장하는 중…';
    const ok = await saveGroup({ verses: [...grp.verses, ...add] });
    m.textContent = ok ? `구절 ${add.length}개를 넣었어요. 그룹 모두에게 보여요.` : '구절을 저장하지 못했어요. 위에 나온 문구를 캡처해서 보내 주세요.';
  } catch (err) { m.textContent = '파일을 열지 못했어요. (' + (err.message || err) + ')'; }
};
$('#clearVerses').onclick = async () => { if (!isAdm) return;
  const b = $('#clearVerses');
  if (st.delArm !== 'cv') { st.delArm = 'cv'; b.textContent = '정말 다 지울까요? 한 번 더 누르세요'; return; }
  st.delArm = null; b.textContent = '🗑 구절 모두 지우기';
  const ok = await saveGroup({ verses: [] });
  $('#versesMsg').textContent = ok ? '구절을 모두 지웠어요. 이제 구절 파일을 넣어 주세요. (녹음 기록은 그대로 있어요)' : '지우지 못했어요.';
};
$('#claimAdm').onclick = async () => {
  if (grp.ownerHash) return checkAdm();
  const key = newKey(); ls.set('admin:' + cur, key);
  const ok = await saveGroup({ ownerHash: await sha(key) });
  $('#admMsg').textContent = ok ? '이 휴대폰을 관리자로 등록했어요. 관리자 코드를 꼭 저장해 두세요.' : '등록하지 못했어요.';
};
$('#admBtn').onclick = async () => {
  const key = $('#admIn').value.trim().toUpperCase();
  if (key && grp.ownerHash && await sha(key) === grp.ownerHash) { ls.set('admin:' + cur, key); $('#admIn').value = ''; $('#admMsg').textContent = '관리자로 확인됐어요.'; await checkAdm(); render(); }
  else $('#admMsg').textContent = '관리자 코드가 맞지 않아요.';
};
$('#copyAdm').onclick = async () => { try { await navigator.clipboard.writeText(ls.get('admin:' + cur, '')); $('#admMsg').textContent = '복사했어요. 카톡 "나에게 보내기"에 붙여넣어 저장하세요.'; } catch (e) { $('#admMsg').textContent = '코드를 길게 눌러 복사해 주세요.'; } };
$('#copyDev').onclick = async () => { try { await navigator.clipboard.writeText(devKey); $('#devMsg').textContent = '복사했어요. 카톡 "나에게 보내기"에 저장해 두세요.'; } catch (e) { $('#devMsg').textContent = '코드를 길게 눌러 복사해 주세요.'; } };
$('#devBtn').onclick = async () => { const k = $('#devIn').value.trim().toUpperCase(); if (!/^[A-Z0-9]{6}$/.test(k)) { $('#devMsg').textContent = '6자리 코드를 넣어 주세요.'; return; } devKey = k; ls.set('devKey', k); myHash = await sha('dev:' + k); $('#devIn').value = ''; $('#devMsg').textContent = '예전 휴대폰의 아이를 이 휴대폰에서도 쓸 수 있어요.'; render(); };
$('#leaveGroup').onclick = () => {
  if (st.delArm !== 'leave') { st.delArm = 'leave'; $('#leaveGroup').textContent = '정말 나갈까요? 한 번 더 누르세요'; return; }
  st.delArm = null; $('#leaveGroup').textContent = '이 휴대폰에서 그룹 빼기';
  groups = groups.filter(g => g.code !== cur); ls.set('groups', groups);
  if (groups.length) switchGroup(groups[0].code); else { switchGroup(null); showSetup(true); }
};

function render() {
  if (!cur) return;
  if (!$('#tab-today').hidden) renderToday();
  if (!$('#tab-cal').hidden) renderCal();
  if (!$('#tab-set').hidden) renderSet();
}

/* ---------- start ---------- */
(async () => {
  if (!db) { showSetup(true); $('#setupMsg').textContent = '앱 설정이 아직 끝나지 않았어요. (저장소 연결 전)'; return; }
  const q = new URLSearchParams(location.search).get('g');
  if (q) {
    history.replaceState(null, '', location.pathname);
    try { await joinGroup(q); showSetup(false); return; } catch (e) { showSetup(true); $('#setupMsg').textContent = '초대 링크의 그룹을 찾을 수 없어요. 링크를 다시 받아 주세요.'; return; }
  }
  if (cur && groups.some(g => g.code === cur)) { showSetup(false); switchGroup(cur); }
  else if (groups.length) { showSetup(false); switchGroup(groups[0].code); }
  else showSetup(true);
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
