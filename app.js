import { firebaseConfig, APP_URL } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signOut,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, query, where, onSnapshot, setDoc, updateDoc, deleteDoc,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* ---------- utils ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pad = n => String(n).padStart(2, "0");
const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parseKey = k => { const [y,m,d] = k.split("-").map(Number); return new Date(y, m-1, d); };
const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate()+n); return keyOf(d); };
const todayKey = () => keyOf(new Date());
const weekStart = k => { const d = parseKey(k); d.setDate(d.getDate() - (d.getDay()+6)%7); return keyOf(d); };
const toMin = t => { if (!t) return null; const [h,m] = t.split(":").map(Number); return h*60 + (m||0); };
const fmtMin = m => `${pad(Math.floor(m/60))}:${pad(m%60)}`;
const fmtDur = m => { m = Math.round(m); if (!m) return "0h"; const h = Math.floor(m/60), r = m%60; return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`; };
const nowMin = () => { const d = new Date(); return d.getHours()*60 + d.getMinutes(); };
const shortDate = k => parseKey(k).toLocaleDateString(undefined, {weekday:"short", day:"numeric", month:"short"});
const LANES = ["work", "life"];
const LANE_NAME = {work:"Work", life:"Personal"};
const HOUR = 56;
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const S = {
  view: "day", date: todayKey(), week: weekStart(todayKey()),
  tasks: new Map(), goals: new Map(),
  settings: {start:7, end:23, remindAt:"20:00", ntfyTopic:null},
  status: "connecting", ready: false, uid: null, email: "", editing: null,
  unsubs: [], cache: {t:true, g:true, s:true},
};

/* ---------- Firebase ---------- */
const configured = firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith("PASTE");
let auth = null, db = null;
if (!configured) {
  $("#setup").hidden = false;
} else {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  try {
    db = initializeFirestore(app, {localCache: persistentLocalCache({tabManager: persistentMultipleTabManager()})});
  } catch (e) {
    console.warn("Offline cache unavailable, continuing without it", e);
    db = initializeFirestore(app, {});
  }
  onAuthStateChanged(auth, user => user ? startSession(user) : endSession());
}

const tasksCol = () => collection(db, "users", S.uid, "tasks");
const goalsCol = () => collection(db, "users", S.uid, "goals");
const userRef = () => doc(db, "users", S.uid);
const tRef = id => id ? doc(tasksCol(), id) : doc(tasksCol());
const gRef = id => id ? doc(goalsCol(), id) : doc(goalsCol());

function w(p) {
  return p.catch(e => {
    console.warn(e);
    toast(e?.code === "permission-denied" ? "Not allowed to save. Check the Firestore rules (README step 1)." : "Couldn't save that change. It will retry when you're back online.");
  });
}
function needSync() { if (S.uid) return true; toast("Sign in first."); return false; }
function patchTask(id, data) { if (needSync()) w(updateDoc(tRef(id), data)); }
function deleteTask(id) { if (needSync()) w(deleteDoc(tRef(id))); }
function saveUser(data) { if (needSync()) w(setDoc(userRef(), data, {merge: true})); }

function startSession(user) {
  S.uid = user.uid; S.email = user.email || "";
  $("#auth").hidden = true; $("#app").hidden = false;
  S.status = "connecting"; S.ready = false; S.cache = {t:true, g:true, s:true};
  const settle = () => {
    const anyCache = S.cache.t || S.cache.g || S.cache.s;
    if (!anyCache) S.ready = true;
    S.status = anyCache ? (navigator.onLine ? "connecting" : "offline") : "synced";
  };
  const fail = err => { console.warn(err); S.status = "error"; render(); };
  const opts = {includeMetadataChanges: true};
  S.unsubs.push(onSnapshot(query(tasksCol(), where("date", ">=", addDays(todayKey(), -84))), opts, snap => {
    S.tasks = new Map(snap.docs.map(d => [d.id, d.data()]));
    S.cache.t = snap.metadata.fromCache; settle(); render();
  }, fail));
  S.unsubs.push(onSnapshot(goalsCol(), opts, snap => {
    S.goals = new Map(snap.docs.map(d => [d.id, d.data()]));
    S.cache.g = snap.metadata.fromCache; settle(); render();
  }, fail));
  S.unsubs.push(onSnapshot(userRef(), opts, snap => {
    const d = snap.exists() ? snap.data() : {};
    S.settings = {start: Number(d.start) || 7, end: Number(d.end) || 23, remindAt: d.remindAt || "20:00", ntfyTopic: d.ntfyTopic || null};
    S.cache.s = snap.metadata.fromCache; settle();
    // keep the reminder job's timezone in step with this device (only writes when it changed)
    if (!snap.metadata.fromCache && d.tz !== TZ) saveUser({tz: TZ});
    render();
  }, fail));
  setTimeout(() => { if (!S.ready) { S.status = "offline"; render(); } }, 10000);
  render();
}
function endSession() {
  S.unsubs.forEach(u => u()); S.unsubs = [];
  S.uid = null; S.tasks = new Map(); S.goals = new Map(); S.ready = false;
  $("#app").hidden = true; $("#auth").hidden = false;
}
addEventListener("online", () => { if (S.uid && !S.ready) { S.status = "connecting"; render(); } });
addEventListener("offline", () => { if (S.uid) { S.status = "offline"; render(); } });

/* ---------- auth UI ---------- */
const authErr = m => { $("#auth-err").textContent = m; };
const authMsg = e => ({
  "auth/invalid-credential": "Email or password is wrong.",
  "auth/wrong-password": "Email or password is wrong.",
  "auth/user-not-found": "No account with that email. Use Create account.",
  "auth/email-already-in-use": "That email already has an account. Use Sign in.",
  "auth/weak-password": "Use at least 6 characters for the password.",
  "auth/invalid-email": "That email address doesn't look right.",
  "auth/popup-blocked": "The browser blocked the sign-in window. Allow pop-ups, or use email.",
  "auth/popup-closed-by-user": "Sign-in window closed before finishing.",
  "auth/unauthorized-domain": "This web address isn't allowed yet. Add it under Firebase → Authentication → Settings → Authorized domains.",
  "auth/network-request-failed": "Can't reach Firebase. This network may block it.",
}[e?.code] || "Sign-in didn't work. Try again.");
if (configured) {
  $("#auth-google").addEventListener("click", () => { authErr(""); signInWithPopup(auth, new GoogleAuthProvider()).catch(e => authErr(authMsg(e))); });
  $("#auth-form").addEventListener("submit", e => { e.preventDefault(); authErr(""); signInWithEmailAndPassword(auth, $("#auth-email").value.trim(), $("#auth-pass").value).catch(e => authErr(authMsg(e))); });
  $("#auth-create").addEventListener("click", () => {
    const em = $("#auth-email").value.trim(), pw = $("#auth-pass").value;
    if (!em || pw.length < 6) { authErr("Enter an email and a password of at least 6 characters."); return; }
    authErr(""); createUserWithEmailAndPassword(auth, em, pw).catch(e => authErr(authMsg(e)));
  });
  $("#auth-reset").addEventListener("click", () => {
    const em = $("#auth-email").value.trim();
    if (!em) { authErr("Type your email above first."); return; }
    sendPasswordResetEmail(auth, em).then(() => authErr("Password reset email sent.")).catch(e => authErr(authMsg(e)));
  });
}

/* ---------- data helpers ---------- */
const taskList = () => [...S.tasks.entries()].map(([id,t]) => ({id, ...t}));
const tasksOn = k => taskList().filter(t => t.date === k);
const winOf = (k, cat) => S.goals.get(`day-${k}-${cat}`);
const weekGoals = ws => [...S.goals.entries()].filter(([,g]) => g.kind === "week" && g.week === ws).map(([id,g]) => ({id, ...g})).sort((a,b) => (a.created||0) - (b.created||0));
const isPlanned = k => tasksOn(k).length > 0 || LANES.some(c => winOf(k,c)?.text);

/* ---------- toast ---------- */
let toastTimer;
function toast(msg) {
  let el = $("#toast");
  if (!el) { el = document.createElement("div"); el.id = "toast"; el.className = "toast"; el.setAttribute("role","status"); document.body.appendChild(el); }
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}

/* ---------- render ---------- */
function render() {
  if (!S.uid) return;
  $("#tab-day").setAttribute("aria-selected", S.view === "day");
  $("#tab-week").setAttribute("aria-selected", S.view === "week");
  $("#view-day").hidden = S.view !== "day";
  $("#view-week").hidden = S.view !== "week";
  const st = {connecting:"Connecting…", synced:"Synced", offline:"Offline: changes sync when you reconnect", error:"Sync stopped. Reload the page"}[S.status];
  $("#status").dataset.s = S.status; $("#status-text").textContent = st;
  renderBanner();
  if (S.view === "day") renderDay(); else renderWeek();
}

function renderBanner() {
  const out = [];
  if (S.ready) {
    const t = todayKey(), tm = addDays(t, 1), after = nowMin() >= toMin(S.settings.remindAt);
    if (after && !isPlanned(tm)) out.push(`<div class="banner"><div class="txt"><b>Tomorrow isn't planned yet.</b><p>Take ten minutes now: choose one work win and one personal win, then timebox both.</p></div><button class="btn primary" data-act="plan-tomorrow">Plan tomorrow</button></div>`);
    const ws = weekStart(t), sunday = new Date().getDay() === 0;
    if (!weekGoals(ws).length) out.push(`<div class="banner"><div class="txt"><b>This week has no goals yet.</b><p>Pick up to three per lane. Then every timebox can serve one of them.</p></div><button class="btn" data-act="goto-week" data-w="${ws}">Set this week's goals</button></div>`);
    else if (sunday && after && !weekGoals(addDays(ws,7)).length) out.push(`<div class="banner"><div class="txt"><b>Next week has no goals yet.</b><p>Sunday evening is a good time to choose them.</p></div><button class="btn" data-act="goto-week" data-w="${addDays(ws,7)}">Plan next week</button></div>`);
  }
  $("#banner").innerHTML = out.join("");
}

function renderDay() {
  const k = S.date, t = todayKey();
  $("#day-label").textContent = parseKey(k).toLocaleDateString(undefined, {weekday:"long", day:"numeric", month:"long"});
  const rel = k === t ? "Today" : k === addDays(t,1) ? "Tomorrow" : k === addDays(t,-1) ? "Yesterday" : "";
  $("#day-rel").textContent = rel; $("#day-rel").hidden = !rel;
  updateWins(rel || shortDate(k));
  renderTimeline();
  renderSide();
}

function goalOptions(ws, selected, noneLabel = "Serves a weekly goal: none") {
  const gs = weekGoals(ws);
  let h = `<option value="">${noneLabel}</option>`;
  for (const g of gs) h += `<option value="${esc(g.id)}"${g.id === selected ? " selected" : ""}>${g.cat === "work" ? "Work" : "Personal"}: ${esc(g.text)}</option>`;
  if (selected && !gs.some(g => g.id === selected)) h += `<option value="${esc(selected)}" selected>(goal from another week)</option>`;
  return h;
}

function updateWins(label) {
  for (const cat of LANES) {
    const wn = winOf(S.date, cat);
    $(`#win-${cat}-lbl`).textContent = `${LANE_NAME[cat]} win · ${label}`;
    const ti = $(`#win-${cat}-text`), dn = $(`#win-${cat}-done`), ln = $(`#win-${cat}-link`);
    if (document.activeElement !== ti) ti.value = wn?.text || "";
    dn.checked = !!wn?.done;
    if (document.activeElement !== ln) ln.innerHTML = goalOptions(weekStart(S.date), wn?.weekGoalId || "");
  }
}

function layoutLane(items) {
  items.sort((a,b) => a.s - b.s || b.e - a.e);
  const groups = []; let cur = [], end = -1;
  for (const it of items) { if (cur.length && it.s >= end) { groups.push(cur); cur = []; end = -1; } cur.push(it); end = Math.max(end, it.e); }
  if (cur.length) groups.push(cur);
  for (const g of groups) { const cols = []; for (const it of g) { let c = cols.findIndex(e => e <= it.s); if (c < 0) { c = cols.length; cols.push(0); } cols[c] = it.e; it.col = c; } g.forEach(it => it.n = cols.length); }
  return items;
}

function renderTimeline() {
  const {start, end} = S.settings, k = S.date;
  const day = tasksOn(k);
  const lo = start*60, hi = end*60;
  const sums = {work:0, life:0};
  day.forEach(t => sums[t.cat] += (t.dur||0));
  let h = `<div class="tl-head"><div></div>` + LANES.map(c => `<div class="lane-h ${c}"><b>${LANE_NAME[c]}</b><span>${fmtDur(sums[c])} planned</span></div>`).join("") + `</div>`;
  h += `<div class="tl-body" style="height:${(end-start)*HOUR}px"><div class="gutter">`;
  for (let x = start; x < end; x++) h += `<div class="hr" style="top:${(x-start)*HOUR}px">${pad(x)}:00</div>`;
  h += `</div>`;
  for (const c of LANES) {
    const items = day.filter(t => t.cat === c && t.start != null).map(t => { const s = toMin(t.start); return {t, s, e: s + (t.dur||30)}; }).filter(it => it.e > lo && it.s < hi);
    layoutLane(items);
    h += `<div class="lane" data-act="lane" data-cat="${c}" aria-label="${LANE_NAME[c]} lane: click a time to add a timebox">`;
    for (const it of items) {
      const t = it.t, top = (Math.max(it.s, lo) - lo) / 60 * HOUR, ht = Math.max(16, (Math.min(it.e, hi) - Math.max(it.s, lo)) / 60 * HOUR - 2);
      const short = ht < 40;
      const chips = [];
      if (t.goalId && S.goals.has(t.goalId)) chips.push(`<span class="chip star" title="Serves a weekly goal">★ goal</span>`);
      if (t.frog) chips.push(`<span class="chip">do first</span>`);
      if ((t.postponed||0) >= 2) chips.push(`<span class="chip warn">moved ${t.postponed}×</span>`);
      if (t.example) chips.push(`<span class="chip">example</span>`);
      const wd = 100 / it.n;
      h += `<div class="blk ${c}${t.done ? " done" : ""}${t.frog ? " frog" : ""}${short ? " short" : ""}" data-act="open" data-id="${esc(t.id)}" tabindex="0" role="button" aria-label="${esc(t.title)}, ${fmtMin(it.s)} for ${fmtDur(t.dur)}" style="top:${top+1}px;height:${ht}px;left:calc(${it.col*wd}% + 3px);width:calc(${wd}% - 6px)">
        <button class="chk" data-act="toggle" data-id="${esc(t.id)}" aria-label="${t.done ? "Mark not done" : "Mark done"}"></button>
        ${short ? `<span class="tm">${fmtMin(it.s)}</span><span class="t">${esc(t.title)}</span>` :
        `<span class="tm">${fmtMin(it.s)}–${fmtMin(it.e % 1440)}</span><span class="t">${esc(t.title)}</span>${chips.length && ht > 58 ? `<span class="chips">${chips.join("")}</span>` : ""}`}
      </div>`;
    }
    h += `</div>`;
  }
  if (k === todayKey()) { const m = nowMin(); if (m >= lo && m <= hi) h += `<div class="nowline" style="top:${(m-lo)/60*HOUR}px"></div>`; }
  h += `</div><div class="tl-hint">Click an empty time in either lane to add a timebox there. Click a block to edit it.</div>`;
  $("#timeline").innerHTML = h;
}

function itemRow(t, actions, meta) {
  return `<li class="item"><button class="itick ${t.cat}${t.done ? " on" : ""}" data-act="toggle" data-id="${esc(t.id)}" aria-label="${t.done ? "Mark not done" : "Mark done"}"></button>
    <div class="name"><div>${esc(t.title)}</div>${meta ? `<div class="meta">${meta}</div>` : ""}</div><div class="acts">${actions}</div></li>`;
}

function renderSide() {
  const k = S.date, t = todayKey(), day = tasksOn(k);
  const {start, end} = S.settings;
  let h = "";
  const st = {work:{p:0,d:0,n:0,nd:0}, life:{p:0,d:0,n:0,nd:0}};
  day.forEach(x => { const s = st[x.cat]; if (!s) return; s.p += x.dur||0; s.n++; if (x.done) { s.d += x.dur||0; s.nd++; } });
  h += `<div class="card"><h3>At a glance <small>${esc(k === t ? "today" : shortDate(k))}</small></h3><div class="stats">` +
    LANES.map(c => `<div class="stat ${c}"><div class="k">${LANE_NAME[c]}</div><div class="v">${fmtDur(st[c].p)}</div><div class="s">${st[c].nd} of ${st[c].n} done · ${fmtDur(st[c].d)}</div></div>`).join("") + `</div>`;
  if (S.ready && st.life.n === 0 && k >= t) h += `<div class="alert">No personal time is planned for this day. Block at least 30 minutes before work fills it.</div>`;
  else if (S.ready && st.work.p > 0 && st.life.p > 0 && st.work.p / st.life.p > 6) h += `<div class="alert">Work has ${Math.round(st.work.p/st.life.p)}× the time of personal tasks. Is that the trade you want today?</div>`;
  h += `</div>`;

  if (S.ready && !taskList().length && !isPlanned(k)) {
    h += `<div class="card"><h3>Start here</h3><p class="note">1. Write one work win and one personal win above.<br>2. Click a time in a lane to block time for each.<br>3. Tick blocks off as you go.</p><button class="btn" data-act="sample">Load an example day</button></div>`;
  }

  const uns = day.filter(x => x.start == null || toMin(x.start) + (x.dur||0) <= start*60 || toMin(x.start) >= end*60);
  h += `<div class="card"><h3>Unscheduled <small>${uns.length ? uns.length + " to timebox" : ""}</small></h3>`;
  if (uns.length) h += `<ul class="list">` + uns.map(x => itemRow(x, `<button class="btn small" data-act="open" data-id="${esc(x.id)}">${x.start == null ? "Timebox it" : "Edit"}</button>`, x.start == null ? `${LANE_NAME[x.cat]} · ${fmtDur(x.dur)}` : `${LANE_NAME[x.cat]} · ${esc(x.start)}, outside your day hours`)).join("") + `</ul>`;
  else h += `<p class="empty">Nothing waiting. Tasks without a time land here.</p>`;
  h += `<button class="btn small" data-act="new-unsched" style="align-self:flex-start">+ Add without a time</button></div>`;

  if (k === t) {
    const left = taskList().filter(x => x.date < t && !x.done).sort((a,b) => a.date < b.date ? 1 : -1);
    if (left.length) {
      h += `<div class="card"><h3>Left from earlier days <small>${left.length}</small></h3><p class="note">Bring each one into today, or drop it. Don't let it hang around unplanned.</p><ul class="list">` +
        left.slice(0, 8).map(x => itemRow(x, `<button class="btn small" data-act="bring" data-id="${esc(x.id)}">To today</button><button class="btn small ghost danger" data-act="drop" data-id="${esc(x.id)}" data-confirm="Sure?">Drop</button>`, `${LANE_NAME[x.cat]} · from ${esc(shortDate(x.date))}${x.postponed ? ` · moved ${x.postponed}×` : ""}`)).join("") +
        `</ul>${left.length > 8 ? `<p class="note">and ${left.length - 8} more</p>` : ""}<button class="btn small" data-act="bring-all" style="align-self:flex-start">Bring all ${left.length} to today</button></div>`;
    }
  }
  if (taskList().some(x => x.example) || [...S.goals.values()].some(g => g.example)) h += `<button class="btn small ghost" data-act="clear-examples" style="align-self:flex-start">Remove the example timeboxes</button>`;
  $("#side").innerHTML = h;
}

function renderWeek() {
  const ws = S.week, we = addDays(ws, 6), t = todayKey();
  const label = ws === weekStart(t) ? "This week" : ws === addDays(weekStart(t),7) ? "Next week" : ws === addDays(weekStart(t),-7) ? "Last week" : "Week";
  $("#week-label").textContent = `${label} · ${parseKey(ws).toLocaleDateString(undefined,{day:"numeric",month:"short"})} – ${parseKey(we).toLocaleDateString(undefined,{day:"numeric",month:"short"})}`;
  const gs = weekGoals(ws), tl = taskList();
  for (const c of LANES) {
    const mine = gs.filter(g => g.cat === c);
    $(`#wg-${c}-count`).textContent = `${mine.length} of 3`;
    $(`#wg-${c}`).innerHTML = mine.length ? mine.map(g => {
      const linked = tl.filter(x => x.goalId === g.id), dn = linked.filter(x => x.done);
      const mins = linked.reduce((a,x) => a + (x.dur||0), 0);
      const pct = linked.length ? Math.round(dn.length / linked.length * 100) : 0;
      return `<li class="item"><button class="itick ${c}${g.done ? " on" : ""}" data-act="goal-toggle" data-id="${esc(g.id)}" aria-label="${g.done ? "Mark goal not done" : "Mark goal done"}"></button>
        <div class="name"><div>${esc(g.text)}</div><div class="meta">${linked.length ? `${dn.length} of ${linked.length} timeboxes done · ${fmtDur(mins)} planned` : "No timeboxes serve this yet"}</div><div class="prog ${c}"><i style="width:${pct}%"></i></div></div>
        <div class="acts"><button class="btn small ghost danger" data-act="goal-del" data-id="${esc(g.id)}" data-confirm="Delete?">Delete</button></div></li>`;
    }).join("") : `<li class="empty">No ${c === "work" ? "work" : "personal"} goals for this week yet.</li>`;
    const form = $(`#gf-${c}`); form.hidden = mine.length >= 3;
    const card = form.parentElement;
    if (mine.length >= 3 && !card.querySelector(".capnote")) form.insertAdjacentHTML("afterend", `<p class="note capnote">Three is the limit. Finish or drop one to add another.</p>`);
    if (mine.length < 3) card.querySelectorAll(".capnote").forEach(n => n.remove());
  }

  const days = [...Array(7)].map((_, i) => addDays(ws, i));
  const data = days.map(d => { const r = {d, work:{p:0,d:0}, life:{p:0,d:0}}; tl.filter(x => x.date === d && r[x.cat]).forEach(x => { r[x.cat].p += x.dur||0; if (x.done) r[x.cat].d += x.dur||0; }); return r; });
  const max = Math.max(60, ...data.flatMap(r => [r.work.p, r.life.p]));
  $("#balance").innerHTML = data.map(r => `<button class="balrow${r.d === t ? " today" : ""}" data-act="goto-day" data-d="${r.d}" aria-label="Open ${esc(shortDate(r.d))}">
      <span class="dl">${esc(parseKey(r.d).toLocaleDateString(undefined,{weekday:"short", day:"numeric"}))}</span>
      <span class="bars">${LANES.map(c => `<span class="bar ${c}"><i class="p" style="width:${r[c].p/max*100}%"></i><i class="d" style="width:${r[c].d/max*100}%"></i></span>`).join("")}</span>
      <span class="bnum">W ${fmtDur(r.work.p)} · <span class="${r.life.p ? "" : "zero"}">P ${fmtDur(r.life.p)}</span></span></button>`).join("");

  const watch = tl.filter(x => !x.done && (x.postponed||0) >= 2).sort((a,b) => b.postponed - a.postponed);
  let wh = `<h3>Procrastination watch <small>moved 2+ times</small></h3>`;
  if (watch.length) {
    const lifeShare = Math.round(watch.filter(x => x.cat === "life").length / watch.length * 100);
    wh += `<p class="note">${lifeShare >= 50 ? `${lifeShare}% of these are personal. ` : ""}A task that keeps moving is too big, too vague, or not really wanted. Pick one way out for each.</p><ul class="list">` +
      watch.slice(0, 8).map(x => itemRow(x, `<button class="btn small" data-act="first-tmrw" data-id="${esc(x.id)}">First thing tomorrow</button><button class="btn small" data-act="breakdown" data-id="${esc(x.id)}">15-min first step</button><button class="btn small ghost danger" data-act="drop" data-id="${esc(x.id)}" data-confirm="Sure?">Drop</button>`, `${LANE_NAME[x.cat]} · moved ${x.postponed}× · now on ${esc(shortDate(x.date))}`)).join("") + `</ul>`;
  } else wh += `<p class="empty">Nothing has been put off twice. Tasks show up here when you move them to a later day more than once.</p>`;
  $("#watch").innerHTML = wh;

  const ss = $("#set-start"), se = $("#set-end"), sr = $("#set-remind");
  if (!ss.options.length) { for (let i = 4; i <= 12; i++) ss.add(new Option(`${pad(i)}:00`, i)); for (let i = 16; i <= 24; i++) se.add(new Option(`${pad(i)}:00`, i)); }
  if (document.activeElement !== ss) ss.value = String(S.settings.start);
  if (document.activeElement !== se) se.value = String(S.settings.end);
  if (document.activeElement !== sr) sr.value = S.settings.remindAt;

  const topic = S.settings.ntfyTopic;
  $("#notify").innerHTML = `<h3>Phone notifications</h3>` + (topic
    ? `<p class="note">In the free <b>ntfy</b> app on your phone, subscribe to this topic. Treat it like a password: anyone who knows it can read your reminders.</p>
       <div class="topic">${esc(topic)}</div>
       <div class="acts"><button class="btn small" data-act="copy-topic">Copy topic</button><button class="btn small" data-act="test-ntfy">Send a test</button><button class="btn small ghost danger" data-act="ntfy-off" data-confirm="Turn off?">Turn off</button></div>
       <p class="note">Every evening after ${esc(S.settings.remindAt)} (${esc(TZ)}), you get a notification if tomorrow has no plan, and on Sunday if next week has no goals. Needs the reminder job from README step 4.</p>`
    : `<p class="note">Get a real alert on your phone, even when this app is closed, if tomorrow isn't planned by your planning time.</p><button class="btn small" data-act="ntfy-on" style="align-self:flex-start">Set up phone notifications</button>`);
  $("#acct-email").textContent = S.email ? `Signed in as ${S.email}` : "Signed in";
}

/* ---------- editor ---------- */
function defaultStart(date) {
  const lo = S.settings.start*60, hi = S.settings.end*60 - 30;
  const m = date === todayKey() ? Math.ceil(nowMin()/30)*30 : lo;
  return fmtMin(Math.min(Math.max(m, lo), hi));
}
function openEditor(o) {
  const ex = o.id ? S.tasks.get(o.id) : null;
  if (o.id && !ex) return;
  const t = ex ? {...ex} : {title: o.title || "", cat: o.cat || "work", date: o.date || S.date, start: o.unsched ? null : (o.start || defaultStart(o.date || S.date)), dur: o.dur || 60, goalId: null, frog: false};
  S.editing = {id: o.id || null, orig: t};
  $("#ed-heading").textContent = o.id ? "Edit timebox" : "New timebox";
  $("#ed-title").value = t.title;
  $(`#ed-cat-${t.cat === "life" ? "life" : "work"}`).checked = true;
  $("#ed-date").value = t.date;
  $("#ed-start").value = t.start || "";
  $("#ed-unsched").checked = t.start == null;
  $("#ed-start").disabled = t.start == null;
  const dur = $("#ed-dur"); if (![...dur.options].some(op => op.value === String(t.dur))) dur.add(new Option(fmtDur(t.dur), t.dur)); dur.value = String(t.dur);
  $("#ed-goal").innerHTML = goalOptions(weekStart(t.date), t.goalId || "", "None");
  $("#ed-frog").checked = !!t.frog;
  $("#ed-err").textContent = "";
  $("#ed-move").hidden = $("#ed-del").hidden = !o.id;
  resetArm($("#ed-del"));
  $("#editor").hidden = false;
  setTimeout(() => $("#ed-title").focus(), 30);
}
function closeEditor() { $("#editor").hidden = true; S.editing = null; }
function saveEditor() {
  if (!S.editing) return;
  const title = $("#ed-title").value.trim();
  if (!title) { $("#ed-err").textContent = "Give the timebox a name."; $("#ed-title").focus(); return; }
  if (!needSync()) return;
  const {id, orig} = S.editing, date = $("#ed-date").value || S.date;
  const start = $("#ed-unsched").checked ? null : ($("#ed-start").value || null);
  const data = {
    title, cat: document.querySelector("input[name=ed-cat]:checked")?.value || "work", date, start,
    dur: Number($("#ed-dur").value) || 60, goalId: $("#ed-goal").value || null, frog: $("#ed-frog").checked,
    done: !!orig.done, postponed: (orig.postponed||0) + (id && date > orig.date && !orig.done ? 1 : 0), created: orig.created || Date.now(),
  };
  if (orig.example) data.example = true;
  w(setDoc(tRef(id), data));
  closeEditor();
  toast(id ? (data.postponed > (orig.postponed||0) ? `Moved. That's ${data.postponed}× for this one.` : "Timebox updated") : "Timebox added");
}

/* ---------- confirm arming ---------- */
function resetArm(el) { if (el?.dataset.armed) { delete el.dataset.armed; el.textContent = el.dataset.label; } }
function armed(el) {
  if (!el.dataset.confirm || el.dataset.armed) return true;
  el.dataset.armed = "1"; el.dataset.label = el.textContent; el.textContent = el.dataset.confirm;
  setTimeout(() => { if (el.isConnected) resetArm(el); }, 3000);
  return false;
}

/* ---------- actions ---------- */
function go(view) { S.view = view; if (location.hash !== "#" + view) history.replaceState(null, "", "#" + view); render(); scrollTo(0, 0); }

document.addEventListener("click", e => {
  const el = e.target.closest("[data-act]"); if (!el) return;
  const a = el.dataset.act, id = el.dataset.id, t = id ? S.tasks.get(id) : null, today = todayKey();
  switch (a) {
    case "view": go(el.dataset.v); break;
    case "day-shift": S.date = addDays(S.date, Number(el.dataset.n)); render(); break;
    case "day-today": S.date = today; render(); break;
    case "plan-tomorrow": S.date = addDays(today, 1); go("day"); break;
    case "goto-day": S.date = el.dataset.d; go("day"); break;
    case "goto-week": S.week = el.dataset.w; go("week"); break;
    case "week-shift": S.week = addDays(S.week, Number(el.dataset.n)); render(); break;
    case "week-this": S.week = weekStart(today); render(); break;
    case "new": openEditor({date: S.date}); break;
    case "new-unsched": openEditor({date: S.date, unsched: true}); break;
    case "lane": {
      if (e.target !== el) break;
      const y = e.clientY - el.getBoundingClientRect().top;
      const m = S.settings.start*60 + Math.floor(y / HOUR * 2) * 30;
      openEditor({cat: el.dataset.cat, date: S.date, start: fmtMin(Math.min(m, S.settings.end*60 - 30))});
      break;
    }
    case "open": openEditor({id}); break;
    case "toggle": if (t) { patchTask(id, {done: !t.done}); if (!t.done) toast(t.cat === "life" ? "Personal timebox done. Nice." : "Done."); } break;
    case "bring": if (t) patchTask(id, {date: today, start: null, postponed: (t.postponed||0) + 1}); break;
    case "bring-all": taskList().filter(x => x.date < today && !x.done).forEach(x => patchTask(x.id, {date: today, start: null, postponed: (x.postponed||0) + 1})); toast("Moved to today's unscheduled list. Give each one a time."); break;
    case "drop": if (armed(el)) deleteTask(id); break;
    case "first-tmrw": if (t) { patchTask(id, {date: addDays(today,1), start: fmtMin(S.settings.start*60), frog: true}); toast(`Booked as tomorrow's first timebox at ${pad(S.settings.start)}:00.`); } break;
    case "breakdown": if (t) openEditor({title: `First 15 min: ${t.title}`, cat: t.cat, date: today, dur: 15}); break;
    case "ed-cancel": closeEditor(); break;
    case "ed-move": if (S.editing?.id) { const o = S.tasks.get(S.editing.id); if (o) { patchTask(S.editing.id, {date: addDays(o.date,1), postponed: (o.postponed||0) + 1}); toast(`Moved to the next day. That's ${(o.postponed||0)+1}× for this one.`); } closeEditor(); } break;
    case "ed-del": if (armed(el) && S.editing?.id) { deleteTask(S.editing.id); closeEditor(); toast("Timebox deleted"); } break;
    case "goal-toggle": { const g = S.goals.get(id); if (g && needSync()) w(updateDoc(gRef(id), {done: !g.done})); break; }
    case "goal-del": if (armed(el) && needSync()) w(deleteDoc(gRef(id))); break;
    case "sample": loadSample(); break;
    case "clear-examples": clearExamples(); break;
    case "ics": downloadIcs(); break;
    case "signout": signOut(auth); break;
    case "ntfy-on": {
      const bytes = crypto.getRandomValues(new Uint8Array(12));
      const topic = "twolane-" + [...bytes].map(b => b.toString(36).padStart(2, "0")).join("").slice(0, 20);
      saveUser({ntfyTopic: topic, tz: TZ}); toast("Topic created. Subscribe to it in the ntfy app."); break;
    }
    case "ntfy-off": if (armed(el)) saveUser({ntfyTopic: null}); break;
    case "copy-topic": navigator.clipboard?.writeText(S.settings.ntfyTopic || "").then(() => toast("Topic copied"), () => toast("Select the topic text and copy it.")); break;
    case "test-ntfy": sendTest(); break;
  }
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !$("#editor").hidden) closeEditor();
  if ((e.key === "Enter" || e.key === " ") && e.target.classList?.contains("blk")) { e.preventDefault(); openEditor({id: e.target.dataset.id}); }
});
$("#editor").addEventListener("click", e => { if (e.target.id === "editor") closeEditor(); });
$("#ed-form").addEventListener("submit", e => { e.preventDefault(); saveEditor(); });
$("#ed-unsched").addEventListener("change", e => { $("#ed-start").disabled = e.target.checked; if (!e.target.checked && !$("#ed-start").value) $("#ed-start").value = defaultStart($("#ed-date").value || S.date); });
$("#ed-date").addEventListener("change", e => { const cur = $("#ed-goal").value; $("#ed-goal").innerHTML = goalOptions(weekStart(e.target.value || S.date), cur, "None"); });

function saveWin(cat) {
  if (!needSync()) return;
  const k = S.date, id = `day-${k}-${cat}`;
  const text = $(`#win-${cat}-text`).value.trim(), done = $(`#win-${cat}-done`).checked, weekGoalId = $(`#win-${cat}-link`).value || null;
  const cur = S.goals.get(id);
  if (!text) { if (cur) w(deleteDoc(gRef(id))); return; }
  if (cur && cur.text === text && !!cur.done === done && (cur.weekGoalId || null) === weekGoalId) return;
  const body = {kind: "day", date: k, cat, text, done, weekGoalId};
  if (cur?.example) body.example = true;
  w(setDoc(gRef(id), body));
  if (done && !cur?.done) toast(cat === "life" ? "Personal win done. That's the one that usually slips." : "Work win done.");
}
for (const cat of LANES) {
  $(`#win-${cat}-text`).addEventListener("change", () => saveWin(cat));
  $(`#win-${cat}-text`).addEventListener("keydown", e => { if (e.key === "Enter") e.target.blur(); });
  $(`#win-${cat}-done`).addEventListener("change", () => saveWin(cat));
  $(`#win-${cat}-link`).addEventListener("change", () => saveWin(cat));
  $(`#gf-${cat}`).addEventListener("submit", e => {
    e.preventDefault();
    const inp = $(`#gi-${cat}`), text = inp.value.trim(); if (!text) return;
    if (weekGoals(S.week).filter(g => g.cat === cat).length >= 3) { toast("Three goals per lane is the limit."); return; }
    if (!needSync()) return;
    w(setDoc(gRef(), {kind: "week", week: S.week, cat, text, done: false, created: Date.now()}));
    inp.value = "";
  });
}
function saveSettings() {
  const start = Number($("#set-start").value), end = Number($("#set-end").value), remindAt = $("#set-remind").value || "20:00";
  if (end - start < 4) { toast("Your day needs at least 4 hours between start and end."); render(); return; }
  const c = S.settings;
  if (c.start === start && c.end === end && c.remindAt === remindAt) return;
  saveUser({start, end, remindAt, tz: TZ});
}
["#set-start", "#set-end", "#set-remind"].forEach(s => $(s).addEventListener("change", saveSettings));

function loadSample() {
  if (!needSync()) return;
  const k = S.date, st = S.settings.start;
  const rows = [
    {title: "Morning walk, no phone", cat: "life", start: fmtMin(st*60), dur: 45, frog: true},
    {title: "Deep work: draft the quarterly report", cat: "work", start: "09:00", dur: 90},
    {title: "Team stand-up", cat: "work", start: "10:30", dur: 30},
    {title: "Reply to emails and messages", cat: "work", start: "14:00", dur: 30},
    {title: "Pay electricity bill", cat: "life", start: "13:00", dur: 15},
    {title: "Call parents", cat: "life", start: "19:30", dur: 30},
    {title: "Book dentist appointment", cat: "life", start: null, dur: 15},
  ];
  rows.forEach(x => w(setDoc(tRef(), {...x, date: k, done: false, postponed: 0, goalId: null, frog: !!x.frog, created: Date.now(), example: true})));
  w(setDoc(gRef(`day-${k}-work`), {kind: "day", date: k, cat: "work", text: "Quarterly report draft sent for review", done: false, weekGoalId: null, example: true}));
  w(setDoc(gRef(`day-${k}-life`), {kind: "day", date: k, cat: "life", text: "Walk before opening the laptop", done: false, weekGoalId: null, example: true}));
  toast("Example day loaded. Remove it any time from the sidebar.");
}
function clearExamples() {
  if (!needSync()) return;
  taskList().filter(x => x.example).forEach(x => deleteTask(x.id));
  [...S.goals.entries()].filter(([,g]) => g.example).forEach(([id]) => w(deleteDoc(gRef(id))));
  toast("Examples removed");
}

async function sendTest() {
  const topic = S.settings.ntfyTopic; if (!topic) return;
  try {
    const r = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {method: "POST", body: "Test from Two-Lane Day. If you see this, phone reminders will reach you."});
    toast(r.ok ? "Test sent. Check your phone." : "ntfy didn't accept the test. Try again in a minute.");
  } catch { toast("Couldn't reach ntfy.sh from this network. Try from your phone."); }
}

function icsText(s) { return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n"); }
function downloadIcs() {
  const rm = toMin(S.settings.remindAt) ?? 1200, wk = Math.max(0, rm - 30);
  const hm = m => pad(Math.floor(m/60)) + pad(m%60) + "00";
  const t = todayKey(), d0 = t.replace(/-/g, "");
  const sun = addDays(t, (7 - new Date().getDay()) % 7).replace(/-/g, "");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const url = APP_URL || location.href.split("#")[0];
  const ev = (uid, date, m, rule, sum, desc) => ["BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${stamp}`, `DTSTART:${date}T${hm(m)}`, "DURATION:PT15M", `RRULE:${rule}`, `SUMMARY:${icsText(sum)}`, `DESCRIPTION:${icsText(desc + "\n\nOpen your planner: " + url)}`, `URL:${url}`, "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsText(sum)}`, "TRIGGER:PT0M", "END:VALARM", "END:VEVENT"];
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Two-Lane Day//Planner//EN", "CALSCALE:GREGORIAN",
    ...ev("two-lane-day-nightly@planner", d0, rm, "FREQ=DAILY", "Plan tomorrow (Two-Lane Day)", "10 minutes: set tomorrow's work win and personal win, then timebox both. Move or drop anything left over from today."),
    ...ev("two-lane-day-weekly@planner", sun, wk, "FREQ=WEEKLY;BYDAY=SU", "Plan next week (Two-Lane Day)", "Review the week's balance chart. Pick up to 3 work goals and 3 personal goals for next week. Clear the procrastination watch list."),
    "END:VCALENDAR"];
  const blob = new Blob([lines.join("\r\n") + "\r\n"], {type: "text/calendar"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "two-lane-day-reminders.ics";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("Open the downloaded file to add both reminders to your calendar.");
}

/* ---------- routing ---------- */
function fromHash() { S.view = location.hash.slice(1) === "week" ? "week" : "day"; }
addEventListener("hashchange", () => { fromHash(); render(); });
fromHash();
setInterval(() => { if ($("#editor").hidden) render(); }, 60000);
let seenToday = todayKey();
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  const t = todayKey();
  if (t !== seenToday) { if (S.date === seenToday) S.date = t; if (S.week === weekStart(seenToday)) S.week = weekStart(t); seenToday = t; }
  render();
});
