// Evening reminder job. Run by .github/workflows/remind.yml every 30 minutes.
// For each user who turned on phone notifications, once per evening after their planning time:
//   - if tomorrow has no timeboxes and no daily wins, send a push through ntfy.sh
//   - on Sundays, also remind them if next week has no goals
import admin from "firebase-admin";

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.error("FIREBASE_SERVICE_ACCOUNT secret is missing (README step 4)."); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
const db = admin.firestore();
const APP_URL = process.env.APP_URL || "";
const FORCE = process.env.FORCE === "true";

const pad = n => String(n).padStart(2, "0");
function addDays(key, n) {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
function localNow(tz) {
  let f;
  try { f = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }); }
  catch { f = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }); }
  const p = Object.fromEntries(f.formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute), weekday: p.weekday };
}

const users = await db.collection("users").get();
let sent = 0, checked = 0;
for (const u of users.docs) {
  const s = u.data();
  if (!s.ntfyTopic) continue;
  const { date, min, weekday } = localNow(s.tz || "UTC");
  const [h, m] = String(s.remindAt || "20:00").split(":").map(Number);
  if (!FORCE && min < h * 60 + (m || 0)) continue;

  const nudgeRef = u.ref.collection("meta").doc("nudge");
  const nudge = (await nudgeRef.get()).data() || {};
  if (!FORCE && nudge.lastDay === date) continue;
  checked++;

  const tomorrow = addDays(date, 1);
  const [tasks, winWork, winLife] = await Promise.all([
    u.ref.collection("tasks").where("date", "==", tomorrow).limit(1).get(),
    u.ref.collection("goals").doc(`day-${tomorrow}-work`).get(),
    u.ref.collection("goals").doc(`day-${tomorrow}-life`).get(),
  ]);
  const planned = !tasks.empty || [winWork, winLife].some(d => d.exists && d.data().text);

  const lines = [];
  if (!planned) lines.push("Tomorrow isn't planned yet. Take 10 minutes: one work win, one personal win, then timebox both.");
  if (weekday === "Sun") {
    const g = await u.ref.collection("goals").where("week", "==", tomorrow).limit(1).get(); // tomorrow is Monday
    if (g.empty) lines.push("Next week has no goals yet. Pick up to 3 work and 3 personal.");
  }

  if (lines.length) {
    const headers = { Title: "Two-Lane Day", Tags: "spiral_calendar" };
    if (APP_URL) headers.Click = APP_URL;
    const r = await fetch(`https://ntfy.sh/${encodeURIComponent(s.ntfyTopic)}`, { method: "POST", body: lines.join("\n"), headers });
    if (!r.ok) { console.error(`ntfy refused a message (HTTP ${r.status}); will retry next run`); continue; }
    sent++;
  }
  // Checked for today: don't check or notify again until tomorrow evening.
  await nudgeRef.set({ lastDay: date, sent: lines.length > 0, at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
}
console.log(`Users with notifications: ${users.docs.filter(d => d.data().ntfyTopic).length}. Checked now: ${checked}. Notifications sent: ${sent}.`);
