'use strict';
const tg = window.Telegram && window.Telegram.WebApp;
const $ = s => document.querySelector(s);
const view = $('#view'), tabs = $('#tabs');
const TZ = 'Europe/Kiev', MIN = 60000;

/* ---------- допоміжне ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = o => { const f = new Intl.DateTimeFormat('uk-UA', { timeZone: TZ, ...o }); return ms => f.format(ms); };
const hm = fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const iso = ms => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
const noon = d => Date.parse(d + 'T12:00:00Z');
const addDays = (d, n) => new Date(noon(d) + n * 864e5).toISOString().slice(0, 10);
const weekday = d => new Date(noon(d)).getUTCDay() || 7;
const monday = d => addDays(d, 1 - weekday(d));
const longDay = fmt({ weekday: 'long' }), dayMonth = fmt({ day: 'numeric', month: 'long' }), shortDay = fmt({ weekday: 'short' });
const cap = s => s[0].toUpperCase() + s.slice(1);
const today = () => iso(Date.now());
const whenText = m => `${cap(longDay(m.start))}, ${dayMonth(m.start)}, ${hm(m.start)}–${hm(m.end)}`;
const clock = m => String(m / 60 | 0).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const toMin = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
/** Київський настінний час -> мс, незалежно від поясу телефона. */
function kyiv(date, time) {
  const want = Date.parse(`${date}T${time}:00Z`);
  let t = want;
  for (let i = 0; i < 2; i++) t += want - Date.parse(`${iso(t)}T${hm(t)}:00Z`);
  return t;
}
const plural = (n, a, b, c) => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c);
const buzz = t => { try { tg.HapticFeedback.notificationOccurred(t); } catch (e) { /* старий Telegram */ } };

const icon = (d, s = 22) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  day: icon('<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
  team: icon('<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20c.6-3.600 3.200-5.500 6.500-5.500s5.900 1.900 6.500 5.500M16 5.300a3.500 3.500 0 0 1 0 6.400M18 15c2 .7 3.200 2.400 3.500 5"/>'),
  inbox: icon('<path d="M3.500 13.500 6 5h12l2.500 8.500V19h-17zM3.500 13.500H9a3 3 0 0 0 6 0h5.500"/>'),
  me: icon('<circle cx="12" cy="8" r="4"/><path d="M4.500 20.500c.8-4 3.700-6 7.500-6s6.700 2 7.500 6"/>'),
  ok: icon('<path d="m6.500 12.500 3.500 3.500 7.500-8"/>', 18), left: icon('<path d="m14.500 6-6 6 6 6"/>'), right: icon('<path d="m9.500 6 6 6-6 6"/>'),
  arrow: icon('<path d="M5 12h14M13 6.500l5.500 5.500-5.500 5.500"/>', 18)
};
// Спіраль з логотипа
const spiral = '<svg class="spiral" viewBox="0 0 512 512" fill="none" stroke="#50a4c9" stroke-width="20" aria-hidden="true"><path d="M262 52C162 76 90 166 90 270c0 104 84 182 184 182 88 0 146-68 146-146 0-66-52-118-116-118-54 0-94 42-94 94 0 44 34 76 76 76 34 0 58-26 58-56 0-30-22-52-48-52-22 0-38 16-38 36 0 20 14 32 32 32"/></svg>';

/* ---------- сервер ---------- */
async function api(action, data) {
  let res;
  try {
    const r = await fetch(window.API_URL, {
      method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, initData: tg ? tg.initData : '', ...data })
    });
    res = await r.json();
  } catch (e) {
    throw Object.assign(new Error("Немає зв'язку із сервером. Перевірте інтернет."), { code: 'net' });
  }
  if (!res.ok) throw Object.assign(new Error(res.error), { code: res.code });
  return res.data;
}

let toastTimer;
function toast(t) {
  const el = $('#toast');
  el.textContent = t; el.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 3500);
}

/** Блокує кнопку на час запиту, щоб не надіслати двічі. */
async function busy(btn, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try { await fn(); } catch (e) { buzz('error'); toast(e.message); } finally { btn.disabled = false; }
}
const confirmBox = text => new Promise(r => tg && tg.initData && tg.isVersionAtLeast('6.2') ? tg.showConfirm(text, r) : r(window.confirm(text)));

/* ---------- стан і переходи ---------- */
let S = null;                 // відповідь home
let stack = [{ name: 'home' }];
let picked = new Set();       // обрані люди
let homeDate = today();
let run = 0;                  // щоб запізніла відповідь не перемалювала інший екран

const person = e => S.people.find(p => p.email === e) || { name: e, email: e };
const nameOf = e => e === S.me.email ? 'Ви' : person(e).name;
const guests = m => [m.organizer, ...Object.keys(m.people)];
const active = m => m.status === 'pending' || m.status === 'confirmed';
const incoming = () => S.meetings.filter(m => active(m) && m.end > Date.now() && m.people[S.me.email] === 'pending').sort((a, b) => a.start - b.start);
const cur = () => stack[stack.length - 1];
const go = (name, p) => { stack.push({ name, ...p }); draw(); };
const back = () => { if (stack.length > 1) stack.pop(); draw(); };
const root = name => { stack = [{ name }]; draw(); };
const refresh = async () => { S = await api('home'); };

function draw() {
  run++;
  const s = cur();
  view.innerHTML = screens[s.name](s);
  if (after[s.name]) after[s.name](s, run);
  drawTabs();
  window.scrollTo(0, 0);
  if (tg && tg.BackButton && tg.isVersionAtLeast('6.1')) stack.length > 1 ? tg.BackButton.show() : tg.BackButton.hide();
}

function drawTabs() {
  const n = incoming().length, r = stack[0].name;
  const dock = $('.dock');
  tabs.hidden = !!dock && !dock.hidden;
  tabs.innerHTML = [['home', 'Мій день', I.day], ['team', 'Команда', I.team], ['requests', 'Запити', I.inbox], ['profile', 'Профіль', I.me]]
    .map(([k, t, i]) => `<button data-tab="${k}" ${r === k ? 'aria-current="page"' : ''}><i>${i}${k === 'requests' && n ? `<em>${n}</em>` : ''}</i>${t}</button>`).join('');
}

const hero = (a, b, p = '', extra = '') => `<header class="hero">${spiral}<img class="logo" src="logo.svg" alt="Academy of Advanced Aesthetics"><h1>${esc(a)}<span>${esc(b)}</span></h1>${p ? `<p>${esc(p)}</p>` : ''}${extra}</header>`;
const skeleton = '<div class="skel"></div><div class="skel"></div><div class="skel"></div>';
const empty = (t, p) => `<div class="empty"><b>${t}</b>${p}</div>`;
const strip = (from, sel, light, off = () => false) => `<div class="days ${light ? 'light' : ''}">${[0, 1, 2, 3, 4, 5, 6].map(i => {
  const d = addDays(from, i);
  return `<button data-day="${d}" aria-pressed="${d === sel}" aria-label="${esc(longDay(noon(d)) + ', ' + dayMonth(noon(d)))}" ${off(d) ? 'data-off' : ''}><small>${shortDay(noon(d))}</small>${+d.slice(8)}</button>`;
}).join('')}</div>`;
const weekNav = (from, min) => `<div class="weeknav"><button data-week="-7" aria-label="Попередній тиждень" ${min && from <= min ? 'disabled' : ''}>${I.left}</button>
  <span>${dayMonth(noon(from))} – ${dayMonth(noon(addDays(from, 6)))}</span><button data-week="7" aria-label="Наступний тиждень">${I.right}</button></div>`;

/** Стрічка дня. hideNames: чужий календар без назв. */
function timeline(items, date) {
  const isToday = date === today();
  let line = !isToday;
  const mark = () => { line = true; return `<div class="now">${hm(Date.now())}</div>`; };
  const html = items.filter(i => i.allDay ? iso(i.start) <= date && iso(i.end - 1) >= date : iso(i.start) <= date && iso(i.end - 1) >= date).map(i => {
    const pre = !line && !i.allDay && i.start > Date.now() ? mark() : '';
    const sub = [i.pending && 'Очікує підтвердження', i.place, i.link && 'Google Meet'].filter(Boolean).join(' · ');
    const tag = i.id ? 'button' : 'div';
    return `${pre}<${tag} class="row ${i.title ? '' : 'quiet'}" ${i.id ? `data-open="${esc(i.id)}"` : ''}>
      <span class="time">${i.allDay ? 'День' : `${hm(i.start)}<small>${hm(i.end)}</small>`}</span>
      <span class="grow"><b>${esc(i.title || 'Зайнято')}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${i.id ? I.right : ''}</${tag}>`;
  }).join('');
  return html + (line || !html ? '' : mark());
}

const statusText = m => ({ pending: 'Очікує відповіді', confirmed: 'Підтверджено', declined: 'Відхилено', cancelled: 'Скасовано', expired: 'Без відповіді' }[m.status]);
const dot = s => ({ pending: 'var(--gold)', confirmed: 'var(--cyan)', accepted: 'var(--cyan)', declined: 'var(--red)' }[s] || '#b9c2d0');

/* ---------- екрани ---------- */
const screens = {
  bind: s => hero('Зустрічі', 'команди ААА', 'Введіть код запрошення, який вам надіслав адміністратор.') +
    `<section><label class="f">Код запрошення<input id="code" autocomplete="off" autocapitalize="characters" maxlength="20" value="${esc(s.code || '')}"></label>
     <div class="btns"><button class="btn wide" data-do="bind">Увійти ${I.arrow}</button></div></section>`,

  fail: s => hero('Не вдалося', 'відкрити', s.text) + '<section><div class="btns"><button class="btn" data-do="retry">Спробувати ще раз</button></div></section>',

  home: () => {
    const inc = incoming().length, d = homeDate;
    return hero(cap(longDay(noon(d))), dayMonth(noon(d)), '', strip(monday(d), d, false, x => x < today())) +
      `<section>${inc ? `<div class="note" style="margin-top:0"><b>${plural(inc, 'запит чекає', 'запити чекають', 'запитів чекають')} на вашу відповідь</b><button class="link" data-tab="requests">Переглянути</button></div>` : ''}
      ${S.connected ? '' : linkNote()}
      ${weekNav(monday(d))}
      <div id="list">${skeleton}</div>
      <div class="btns"><button class="btn" data-tab="team">Запланувати зустріч</button>${S.me.boss ? '<button class="btn line" data-do="gather">Зібрати команду</button>' : ''}</div></section>`;
  },

  team: () => hero('Команда', 'хто коли вільний', 'Оберіть одного або кількох людей, і побачите спільні вільні віконця.') +
    `<section><input class="search" id="q" type="search" placeholder="Знайти людину" aria-label="Знайти людину" style="margin-top:20px"><div id="list">${teamRows('')}</div></section>
     <div class="dock" ${picked.size ? '' : 'hidden'}><button class="btn wide" data-do="find">Знайти час · ${picked.size}</button></div>`,

  person: s => {
    const p = person(s.email);
    return hero(p.name, dayMonth(noon(s.date)), '', strip(monday(s.date), s.date, false, x => x < today())) +
      `<section>${weekNav(monday(s.date))}<div id="list">${skeleton}</div><div id="hint" class="lead"></div>
       <div class="btns"><button class="btn wide" data-do="meet">Обрати час для зустрічі ${I.arrow}</button></div></section>`;
  },

  slots: s => {
    const names = s.id ? guests(S.meetings.find(m => m.id === s.id)).filter(e => e !== S.me.email) : [...picked];
    return hero(s.id ? 'Інший час' : 'Вільний час', names.length === 1 ? nameOf(names[0]) : 'для ' + plural(names.length + 1, 'людини', 'людей', 'людей')) +
      `<section>${s.id ? '' : `<h2>Тривалість</h2><div class="pills">${[15, 30, 60, 90].map(d => `<button class="pill" data-dur="${d}" aria-pressed="${s.dur === d}">${d} хв</button>`).join('')}</div>`}
       ${weekNav(s.from, today())}<div id="slots">${skeleton}</div></section>
       <div class="dock" hidden><button class="btn wide" data-do="slotnext">Далі</button></div>`;
  },

  form: s => hero(cap(longDay(s.start)), `${dayMonth(s.start)}, ${hm(s.start)}–${hm(s.start + s.dur * MIN)}`, [...picked].map(nameOf).join(', ')) +
    `<section>${meetingFields()}<div class="btns"><button class="btn wide" data-do="send">Надіслати запит ${I.arrow}</button></div>
     <p class="lead" style="margin-top:14px">Час буде зайнято, поки ${picked.size === 1 ? 'людина не відповість' : 'всі не відповідять'}, але не довше 24 годин.</p></section>`,

  gather: s => hero('Зібрати', 'команду', 'Зустріч одразу з\'явиться в календарях усіх учасників.') +
    `<section><div class="two"><label class="f">Дата<input id="gd" type="date" min="${today()}" value="${s.date}"></label><label class="f">Початок<input id="gt" type="time" step="300" value="${s.time}"></label></div>
     <p class="sub">Тривалість</p><div class="pills">${[30, 60, 90, 120].map(d => `<button class="pill" data-gdur="${d}" aria-pressed="${s.dur === d}">${d} хв</button>`).join('')}</div>
     ${meetingFields()}
     <h2>Кого кличемо</h2><button class="row" data-do="everyone" aria-pressed="${s.who.size === S.people.length - 1}"><span class="check">${I.ok}</span><span class="grow"><b>Усі</b><small>${plural(S.people.length - 1, 'людина', 'людини', 'людей')}</small></span></button>
     <div id="who">${gatherRows(s)}</div><div id="clash"></div>
     <div class="btns"><button class="btn wide" data-do="announce">Зібрати команду ${I.arrow}</button></div></section>`,

  requests: () => {
    const now = Date.now(), inc = incoming();
    const rest = S.meetings.filter(m => !inc.includes(m));
    const out = rest.filter(m => m.status === 'pending' && m.start > now).sort((a, b) => a.start - b.start);
    const next = rest.filter(m => m.status === 'confirmed' && m.end > now).sort((a, b) => a.start - b.start);
    const old = rest.filter(m => !active(m)).sort((a, b) => b.start - a.start).slice(0, 10);
    const block = (t, l) => l.length ? `<h2>${t}</h2>${l.map(meetRow).join('')}` : '';
    return hero('Запити', 'і зустрічі') + `<section>${inc.map(card).join('')}
      ${inc.length ? '' : empty('Нових запитів немає', 'Коли хтось запропонує зустріч, вона з\'явиться тут.')}
      ${block('Чекаємо на інших', out)}${block('Попереду', next)}${block('Не відбудуться', old)}</section>`;
  },

  meeting: s => {
    const m = S.meetings.find(x => x.id === s.id);
    if (!m) return hero('Зустріч', 'не знайдено', 'Можливо, її вже скасували.') + '<section><div class="btns"><button class="btn" data-tab="home">На головну</button></div></section>';
    const mine = m.people[S.me.email], live = active(m) && m.end > Date.now(), boss = m.organizer === S.me.email;
    return hero(m.title, `${dayMonth(m.start)}, ${hm(m.start)}–${hm(m.end)}`, cap(longDay(m.start))) +
      `<section><div style="margin-top:20px"><span class="tag" style="--dot:${dot(m.status)}">${m.type === 'announce' && live ? 'Загальний збір' : statusText(m)}</span></div>
       ${m.online ? `<p style="margin-top:12px">Онлайн, Google Meet</p>` : m.place ? `<p style="margin-top:12px">${esc(m.place)}</p>` : ''}
       ${m.note ? `<p class="lead" style="white-space:pre-line">${esc(m.note)}</p>` : ''}
       ${live && mine ? answerButtons(m, mine) : ''}
       ${live && m.meet ? `<div class="btns"><a class="btn blue wide" href="${esc(m.meet)}" target="_blank" rel="noopener">Приєднатися до Meet</a></div>` : ''}
       <h2>Учасники</h2>${guests(m).map(e => {
        const st = e === m.organizer ? 'accepted' : m.people[e];
        return `<div class="row"><span class="grow"><b>${esc(nameOf(e))}</b></span><span class="tag" style="--dot:${dot(st)}">${e === m.organizer ? 'Організатор' : { accepted: 'Буде', declined: 'Не зможе', pending: 'Чекаємо' }[st]}</span></div>`;
      }).join('')}
       ${live && (m.type !== 'announce' || boss) ? `<div class="btns">${mine === 'pending' && m.type !== 'announce' ? '' : `<button class="btn line" data-do="reslot" data-id="${esc(m.id)}">Перенести</button>`}
         <button class="btn line danger" data-do="cancel" data-id="${esc(m.id)}">Скасувати</button></div>` : ''}</section>`;
  },

  move: s => hero('Перенести', 'загальний збір') + `<section><div class="two"><label class="f">Дата<input id="gd" type="date" min="${today()}" value="${s.date}"></label><label class="f">Початок<input id="gt" type="time" step="300" value="${s.time}"></label></div>
    <div class="btns"><button class="btn wide" data-do="domove">Перенести і сповістити всіх</button></div></section>`,

  profile: s => {
    const f = s.f;
    return hero(S.me.name, 'мій профіль') + `<section>
      ${S.connected ? `<div class="row"><span class="grow"><b>Google Календар</b><small>${esc(S.me.email)}</small></span><span class="tag" style="--dot:var(--cyan)">Підключено</span></div>` : linkNote()}
      <label class="f">Ім'я, яке бачить команда<input id="pn" maxlength="60" value="${esc(f.name)}"></label>
      <h2>Коли мені можна ставити зустрічі</h2>
      <div class="two"><label class="f">Від<input id="ps" type="time" step="900" value="${clock(f.workStart)}"></label><label class="f">До<input id="pe" type="time" step="900" value="${clock(f.workEnd)}"></label></div>
      <div class="pills week">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'].map((t, i) => `<button class="pill" data-pd="${i + 1}" aria-pressed="${f.days.includes(i + 1)}">${t}</button>`).join('')}</div>
      <p class="sub">Перерва між зустрічами</p><div class="pills">${[0, 5, 10, 15, 30].map(b => `<button class="pill" data-pb="${b}" aria-pressed="${f.buffer === b}">${b ? b + ' хв' : 'Без'}</button>`).join('')}</div>
      <h2>Нагадувати про зустріч</h2><div class="pills">${[[1440, 'За день'], [60, 'За годину'], [30, 'За 30 хв'], [10, 'За 10 хв']].map(([v, t]) => `<button class="pill" data-pr="${v}" aria-pressed="${f.reminders.includes(v)}">${t}</button>`).join('')}</div>
      <h2>Хто бачить назви моїх зустрічей</h2><p class="lead">Решта команди бачить лише «Зайнято».</p>
      <button class="row" data-pv="*" aria-pressed="${f.detailsFor.includes('*')}"><span class="check">${I.ok}</span><span class="grow"><b>Уся команда</b></span></button>
      ${f.detailsFor.includes('*') ? '' : S.people.filter(p => p.email !== S.me.email).map(p => `<button class="row" data-pv="${esc(p.email)}" aria-pressed="${f.detailsFor.includes(p.email)}"><span class="check">${I.ok}</span><span class="grow"><b>${esc(p.name)}</b></span></button>`).join('')}
      <div class="btns"><button class="btn wide" data-do="save">Зберегти</button></div></section>`;
  }
};

const linkNote = () => `<div class="note"><b>Ваш календар ще не підключено</b>Поки це так, команда не бачить, коли ви зайняті. На комп'ютері: calendar.google.com → три крапки біля свого календаря → «Налаштування та спільний доступ» → додайте адресу:
  <p style="margin:8px 0;font-weight:500;overflow-wrap:anywhere">${esc(S.shareWith)}</p>З доступом до всіх відомостей у додатку будуть назви ваших зустрічей, і власник цієї адреси теж зможе їх прочитати. З доступом «лише вільний/зайнятий» назв не побачить ніхто, але й вам додаток покаже просто «Зайнято».
  <div class="btns"><button class="btn ice" data-do="copy">Скопіювати адресу</button><button class="btn line" data-do="relink">Перевірити</button></div></div>`;

const meetingFields = () => `<label class="f">Тема<input id="mt" maxlength="120" placeholder="Наприклад, план акцій на січень"></label>
  <p class="sub">Де</p><div class="pills"><button class="pill" data-where="1" aria-pressed="true">Google Meet</button><button class="pill" data-where="0" aria-pressed="false">Наживо</button></div>
  <label class="f" id="placeBox" hidden>Місце<input id="mp" maxlength="200" placeholder="Кабінет або адреса"></label>
  <label class="f">Коментар (за бажанням)<textarea id="mn" maxlength="1000"></textarea></label>`;

const readFields = () => {
  const online = $('[data-where="1"]').getAttribute('aria-pressed') === 'true';
  return { title: $('#mt').value.trim(), note: $('#mn').value, online, place: online ? '' : $('#mp').value };
};

const meetRow = m => `<button class="row" data-open="${esc(m.id)}"><span class="grow"><b>${esc(m.title)}</b><small>${esc(whenText(m))}</small><small>${esc(guests(m).filter(e => e !== S.me.email).slice(0, 3).map(nameOf).join(', '))}${guests(m).length > 4 ? ` і ще ${guests(m).length - 4}` : ''}</small></span>
  ${active(m) ? '' : `<span class="tag" style="--dot:${dot(m.status)}">${statusText(m)}</span>`}${I.right}</button>`;

const card = m => `<div class="card"><span class="tag" style="--dot:var(--cyan)">${esc(nameOf(m.organizer))}${m.type === 'announce' ? ' збирає команду' : ''}</span>
  <button data-open="${esc(m.id)}"><h3>${esc(m.title)}</h3></button><p>${esc(whenText(m))}</p>${m.note ? `<p class="lead">${esc(m.note)}</p>` : ''}${answerButtons(m, 'pending')}</div>`;

const answerButtons = (m, mine) => {
  const id = esc(m.id), all = m.type === 'announce';
  if (!all && mine === 'accepted') return '';
  return `<div class="btns">${mine !== 'accepted' ? `<button class="btn" data-ans="accepted" data-id="${id}">${all ? 'Буду' : 'Підтвердити'}</button>` : ''}
    ${mine !== 'declined' ? `<button class="btn line" data-ans="declined" data-id="${id}">${all ? 'Не зможу' : 'Відхилити'}</button>` : ''}</div>
    ${all ? '' : `<button class="link" data-do="reslot" data-id="${id}">Запропонувати інший час</button>`}`;
};

let status = null; // {email: {connected, busyUntil}}
function teamRows(q) {
  const list = S.people.filter(p => p.email !== S.me.email && (p.name + ' ' + p.email).toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  if (!list.length) return empty('Нікого не знайшли', 'Спробуйте інше ім\'я.');
  return list.map(p => {
    const st = status && status[p.email];
    const t = !st ? ['', '&nbsp;'] : !st.connected ? ['', 'Календар не підключено'] : st.busyUntil > Date.now() ? ['var(--gold)', iso(st.busyUntil) === today() ? 'Зайнято до ' + hm(st.busyUntil) : 'Сьогодні вже зайнято'] : ['var(--cyan)', 'Зараз вільно'];
    return `<div class="row"><button data-pick="${esc(p.email)}" aria-pressed="${picked.has(p.email)}" aria-label="Обрати: ${esc(p.name)}" style="padding:9px;margin:-9px"><span class="check">${I.ok}</span></button>
      <button class="grow" data-person="${esc(p.email)}"><b>${esc(p.name)}</b><span class="tag" ${t[0] ? `style="--dot:${t[0]}"` : ''}>${t[1]}</span></button>${I.right}</div>`;
  }).join('');
}
const gatherRows = s => s.who.size === S.people.length - 1 ? '' : S.people.filter(p => p.email !== S.me.email).map(p => `<button class="row" data-who="${esc(p.email)}" aria-pressed="${s.who.has(p.email)}"><span class="check">${I.ok}</span><span class="grow"><b>${esc(p.name)}</b></span></button>`).join('');

function drawSlots(s) {
  const box = $('#slots'), days = s.data.days;
  if (!s.day || !days.some(d => d.date === s.day)) s.day = (days.find(d => d.slots.length) || days[0]).date;
  const list = days.find(d => d.date === s.day).slots;
  const part = (t, a, b) => { const l = list.filter(x => { const h = +hm(x).slice(0, 2); return h >= a && h < b; }); return l.length ? `<p class="sub">${t}</p><div class="pills">${l.map(x => `<button class="pill" data-slot="${x}" aria-pressed="${s.start === x}">${hm(x)}</button>`).join('')}</div>` : ''; };
  box.innerHTML = strip(s.from, s.day, true, d => !days.find(x => x.date === d).slots.length) +
    (list.length ? part('Ранок', 0, 12) + part('День', 12, 17) + part('Вечір', 17, 24) : empty('Цього дня спільних віконець немає', 'Оберіть інший день або коротшу зустріч.')) +
    (s.data.unlinked.length ? `<div class="note"><b>Не всі календарі підключено</b>Зайнятість цих людей невідома: ${esc(s.data.unlinked.map(nameOf).join(', '))}</div>` : '');
  const dock = $('.dock');
  dock.hidden = !s.start;
  if (s.start) dock.firstElementChild.textContent = `${s.id ? 'Запропонувати' : 'Далі'} · ${dayMonth(s.start)}, ${hm(s.start)}`;
  drawTabs();
}

async function load(box, id, fn) {
  try { const r = await fn(); return id === run ? r : null; } catch (e) {
    if (id === run && $(box)) $(box).innerHTML = empty('Не завантажилось', esc(e.message)) + '<button class="link" data-do="redraw">Спробувати ще раз</button>';
    return null;
  }
}

const after = {
  home: async (s, id) => {
    const d = homeDate, r = await load('#list', id, () => api('agenda', { date: d }));
    if (r) $('#list').innerHTML = timeline(r.items, d) || empty('Зустрічей немає', 'День вільний.');
  },
  team: async (s, id) => {
    try { const r = await api('team'); if (id === run) { status = r; $('#list').innerHTML = teamRows($('#q').value); } } catch (e) { toast(e.message); }
  },
  person: async (s, id) => {
    const r = await load('#list', id, () => api('agenda', { email: s.email, date: s.date }));
    if (!r) return;
    $('#list').innerHTML = timeline(r.items, s.date) || (r.connected ? empty('Увесь день вільний', '') : '');
    $('#hint').innerHTML = !r.connected ? '<div class="note" style="margin-left:0;margin-right:0;color:var(--navy)"><b>Календар не підключено</b>Видно лише зустрічі, створені в додатку.</div>' : r.open ? '' : '<p style="margin-top:14px">Назви зустрічей приховані. Відкрити їх може лише сама людина у своєму профілі.</p>';
  },
  slots: async (s, id) => {
    const r = await load('#slots', id, () => api('slots', s.id ? { id: s.id, date: s.from } : { emails: [...picked], duration: s.dur, date: s.from }));
    if (r) { s.data = r; drawSlots(s); }
  },
  gather: s => clash(s)
};

/** Попереджає, у кого в цей час уже щось є. */
let clashRun = 0;
async function clash(s) {
  const id = ++clashRun, box = $('#clash');
  box.innerHTML = '';
  if (!s.who.size || !s.date || !s.time) return;
  try {
    const r = await api('conflicts', { emails: [...s.who], start: kyiv(s.date, s.time), duration: s.dur });
    if (id !== clashRun || !box.isConnected) return;
    box.innerHTML = (r.busy.length ? `<div class="note"><b>У цей час зайняті</b>${esc(r.busy.map(nameOf).join(', '))}</div>` : '') +
      (r.unlinked.length ? `<p class="sub">Календар ще не підключили: ${r.unlinked.length} з ${s.who.size}</p>` : '');
  } catch (e) { /* лише підказка, збору не заважає */ }
}

/* ---------- дії ---------- */
const profileForm = () => ({ ...S.me, days: [...S.me.days], reminders: [...S.me.reminders], detailsFor: [...S.me.detailsFor] });
const flip = (arr, v) => arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];
const keepProfile = s => { s.f.name = $('#pn').value; s.f.workStart = toMin($('#ps').value || '09:00'); s.f.workEnd = toMin($('#pe').value || '18:00'); };
const put = m => { const i = S.meetings.findIndex(x => x.id === m.id); i < 0 ? S.meetings.push(m) : S.meetings[i] = m; };
const openTab = k => { stack = [k === 'profile' ? { name: k, f: profileForm() } : { name: k }]; if (k === 'home') homeDate = today(); draw(); };

const acts = {
  bind: b => busy(b, async () => { await api('bind', { code: $('#code').value }); await start(); }),
  retry: b => busy(b, start),
  redraw: draw,
  copy: async () => { try { await navigator.clipboard.writeText(S.shareWith); toast('Адресу скопійовано'); } catch (e) { toast(S.shareWith); } },
  relink: b => busy(b, async () => { await refresh(); if (S.connected) { toast('Календар підключено'); draw(); } else toast('Поки не бачимо доступу. Google інколи потрібно кілька хвилин.'); }),
  gather: () => go('gather', { date: addDays(today(), 1), time: '10:00', dur: 60, who: new Set(S.people.filter(p => p.email !== S.me.email).map(p => p.email)) }),
  find: () => go('slots', { from: today(), dur: 30 }),
  meet: () => { const p = cur(); picked = new Set([p.email]); go('slots', { from: p.date < today() ? today() : p.date, dur: 30 }); },
  slotnext: b => {
    const s = cur();
    if (!s.id) return go('form', { start: s.start, dur: s.dur });
    busy(b, async () => {
      put((await api('move', { id: s.id, start: s.start })).meeting);
      buzz('success'); stack = [{ name: 'requests' }, { name: 'meeting', id: s.id }]; draw(); toast('Новий час надіслано');
    });
  },
  send: b => busy(b, async () => {
    const s = cur(), f = readFields();
    if (!f.title) { $('#mt').focus(); throw new Error('Напишіть тему зустрічі'); }
    done(await api('create', { ...f, emails: [...picked], start: s.start, duration: s.dur }), 'Запит надіслано');
  }),
  everyone: () => { const s = cur(), all = S.people.filter(p => p.email !== S.me.email).map(p => p.email); s.who = new Set(s.who.size === all.length ? [] : all); whoChanged(s); },
  announce: b => busy(b, async () => {
    const s = cur(), f = readFields();
    if (!f.title) { $('#mt').focus(); throw new Error('Напишіть тему зустрічі'); }
    if (!s.date || !s.time) throw new Error('Вкажіть дату й час');
    if (!s.who.size) throw new Error('Оберіть хоча б одну людину');
    if (!await confirmBox(`Запросити ${plural(s.who.size, 'людину', 'людей', 'людей')}? ${dayMonth(kyiv(s.date, s.time))}, ${s.time}`)) return;
    done(await api('create', { ...f, type: 'announce', emails: [...s.who], start: kyiv(s.date, s.time), duration: s.dur }), 'Команду запрошено');
  }),
  reslot: b => {
    const m = S.meetings.find(x => x.id === b.dataset.id);
    m.type === 'announce' ? go('move', { id: m.id, date: iso(m.start), time: hm(m.start) }) : go('slots', { id: m.id, from: today() });
  },
  domove: b => busy(b, async () => {
    const s = cur();
    if (!$('#gd').value || !$('#gt').value) throw new Error('Вкажіть дату й час');
    put((await api('move', { id: s.id, start: kyiv($('#gd').value, $('#gt').value) })).meeting);
    buzz('success'); back(); toast('Збір перенесено');
  }),
  cancel: b => busy(b, async () => {
    if (!await confirmBox('Скасувати зустріч? Усі учасники отримають повідомлення.')) return;
    put((await api('cancel', { id: b.dataset.id })).meeting); draw(); toast('Зустріч скасовано');
  }),
  save: b => busy(b, async () => {
    const s = cur(); keepProfile(s);
    await api('settings', { settings: s.f }); await refresh(); s.f = profileForm(); draw(); buzz('success'); toast('Збережено');
  })
};

function done(r, text) {
  put(r.meeting); picked.clear(); buzz('success');
  stack = [{ name: 'requests' }, { name: 'meeting', id: r.meeting.id }]; draw();
  toast(r.silent.length ? `${text}. Без Telegram-сповіщення: ${r.silent.map(nameOf).join(', ')}` : text);
}
function whoChanged(s) { $('[data-do=everyone]').setAttribute('aria-pressed', s.who.size === S.people.length - 1); $('#who').innerHTML = gatherRows(s); clash(s); }
const press = (sel, on) => document.querySelectorAll(sel).forEach(x => x.setAttribute('aria-pressed', x === on));

document.addEventListener('click', ev => {
  const b = ev.target.closest('button');
  if (!b) return;
  const d = b.dataset, s = cur();
  if (d.do) return acts[d.do](b);
  if (d.tab) return openTab(d.tab);
  if (d.open) return go('meeting', { id: d.open });
  if (d.person) return go('person', { email: d.person, date: today() });
  if (d.pick) {
    picked.has(d.pick) ? picked.delete(d.pick) : picked.add(d.pick);
    b.setAttribute('aria-pressed', picked.has(d.pick));
    const dock = $('.dock'); dock.hidden = !picked.size; dock.firstElementChild.textContent = `Знайти час · ${picked.size}`;
    return drawTabs();
  }
  if (d.day || d.week) {
    if (s.name === 'slots') {
      if (d.day) { s.day = d.day; s.start = 0; return drawSlots(s); }
      s.from = addDays(s.from, +d.week); if (s.from < today()) s.from = today();
      s.start = 0; s.day = ''; return draw();
    }
    const to = d.day || addDays(s.name === 'home' ? homeDate : s.date, +d.week);
    if (s.name === 'home') homeDate = to; else s.date = to;
    return draw();
  }
  if (d.dur) { s.dur = +d.dur; s.start = 0; return draw(); }
  if (d.slot) { s.start = +d.slot; return drawSlots(s); }
  if (d.ans) return busy(b, async () => {
    put((await api('respond', { id: d.id, answer: d.ans })).meeting); buzz('success'); draw(); toast(d.ans === 'accepted' ? 'Підтверджено' : 'Відповідь надіслано');
  });
  if (d.where) { press('[data-where]', b); $('#placeBox').hidden = d.where === '1'; return; }
  if (d.gdur) { s.dur = +d.gdur; press('[data-gdur]', b); return clash(s); }
  if (d.who) { s.who.has(d.who) ? s.who.delete(d.who) : s.who.add(d.who); return whoChanged(s); }
  if (d.pd || d.pb || d.pr || d.pv) {
    keepProfile(s);
    if (d.pd) s.f.days = flip(s.f.days, +d.pd);
    if (d.pb) s.f.buffer = +d.pb;
    if (d.pr) s.f.reminders = flip(s.f.reminders, +d.pr);
    if (d.pv) s.f.detailsFor = flip(s.f.detailsFor, d.pv);
    const y = scrollY; draw(); window.scrollTo(0, y);
  }
});
document.addEventListener('input', ev => {
  if (ev.target.id === 'q') $('#list').innerHTML = teamRows(ev.target.value);
  if (cur().name === 'gather' && (ev.target.id === 'gd' || ev.target.id === 'gt')) { const s = cur(); s.date = $('#gd').value; s.time = $('#gt').value; clash(s); }
});

/* ---------- запуск ---------- */
async function start() {
  view.innerHTML = hero('Зустрічі', 'команди ААА') + `<section>${skeleton}</section>`;
  tabs.hidden = true;
  const invite = tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param;
  const special = (name, p) => { view.innerHTML = screens[name](p); tabs.hidden = true; };
  try {
    try { await refresh(); } catch (e) {
      if (e.code !== 'bind' || !invite) throw e;
      await api('bind', { code: invite }); await refresh();
    }
  } catch (e) { return e.code === 'bind' ? special('bind', { code: invite }) : special('fail', { text: e.message }); }
  // Без цього дозволу бот не зможе нагадувати.
  if (tg && tg.initDataUnsafe.user && !tg.initDataUnsafe.user.allows_write_to_pm && tg.isVersionAtLeast('6.9')) tg.requestWriteAccess();
  const id = new URLSearchParams(location.search).get('m');
  stack = id ? [{ name: 'requests' }, { name: 'meeting', id }] : [{ name: 'home' }];
  draw();
}

if (tg) {
  tg.ready(); tg.expand();
  if (tg.isVersionAtLeast('6.1')) { tg.setHeaderColor(tg.isVersionAtLeast('6.9') ? '#061029' : 'secondary_bg_color'); tg.BackButton.onClick(back); }
  if (tg.isVersionAtLeast('7.7')) tg.disableVerticalSwipes();
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  const screen = cur().name;
  if (S && Date.now() - hiddenAt > 60000 && ['home', 'requests'].includes(screen)) { try { await refresh(); if (cur().name === screen) draw(); } catch (e) { /* лишаємо що було */ } }
});
start();
