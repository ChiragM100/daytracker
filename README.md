# Two-Lane Day

A timebox planner with separate **Work** and **Personal** lanes, a daily win for each lane, up to 3 weekly goals per lane, and a procrastination watch list. It syncs across your devices and sends a phone notification when tomorrow isn't planned.

Everything here runs on free plans:

| Part | Service | What it does |
|---|---|---|
| The app | GitHub Pages | Hosts the web page at `https://<you>.github.io/two-lane-day/` |
| Sign-in and sync | Firebase (Spark, free) | Stores your plan, keeps every device in sync, works offline |
| Evening reminder | GitHub Actions + ntfy | Checks every 30 min; if tomorrow is unplanned after your planning time, pushes a notification to your phone |

Setup takes about 30 minutes. You only do it once.

---

## Step 1: Create the Firebase project (about 10 min)
https://console.firebase.google.com>
1. Go to < and sign in with your **personal** Google account.
2. **Create a project**, for example `two-lane-day`. You can turn Google Analytics off.
3. **Add a web app:** on the project home page click the `</>` (Web) icon, name it `Two-Lane Day`, and leave "Firebase Hosting" unticked. Firebase then shows a `firebaseConfig = { ... }` block. Copy those values into **`firebase-config.js`** in this folder, replacing every `PASTE_...` value.
4. **Turn on sign-in:** go to **Build → Authentication → Get started**, then under **Sign-in method**:
   - enable **Google**
   - enable **Email/Password**
5. **Create the database:** go to **Build → Firestore Database → Create database**.
   - Pick the location closest to you (for India: `asia-south1 (Mumbai)`). You can't change it later.
   - Start in **production mode**.
   - Open the **Rules** tab, replace everything with the contents of **`firestore.rules`**, and click **Publish**. These rules let each signed-in person see only their own data.

## Step 2: Put the app on GitHub Pages (about 10 min)

1. Sign in at <https://github.com> (create a free account if you don't have one).
2. Click **+ → New repository**:
   - Name: `two-lane-day`
   - Visibility: **Public**. Free GitHub Pages needs a public repo. Only the code is public: your plan is in Firebase, protected by the rules from step 1.
   - Click **Create repository**.
3. On the new repo page, click **uploading an existing file**. Drag these items from this folder into the browser:
   `index.html`, `app.js`, `styles.css`, `firebase-config.js`, `sw.js`, `manifest.webmanifest`, `firestore.rules`, `README.md`, `.gitignore`, and the **`icons`** and **`scripts`** folders.
   Click **Commit changes**.
4. Add the reminder workflow. Uploads can skip folders that start with a dot, so create this file by hand:
   **Add file → Create new file**. In the name box type exactly `.github/workflows/remind.yml` (the slashes create the folders), paste in the contents of this folder's `.github/workflows/remind.yml`, and click **Commit changes**.
5. Turn on Pages: go to **Settings → Pages**, set **Source: Deploy from a branch** and **Branch: `main` / `(root)`**, then **Save**. After 1–2 minutes the page shows your address, e.g. `https://yourname.github.io/two-lane-day/`.

## Step 3: Connect the two (about 3 min)

1. In Firebase, go to **Authentication → Settings → Authorized domains → Add domain** and add `yourname.github.io` (your GitHub username, without `https://` or a path). Without this, Google sign-in fails.
2. In GitHub, open `firebase-config.js` in your repo, click the pencil (edit), set
   `export const APP_URL = "https://yourname.github.io/two-lane-day/";`
   and commit.
3. Open your address. Sign in with Google, or create an email/password account. Use the same sign-in on every device.

**Check the work laptop now:** open the address there and sign in. If you get "Can't reach Firebase. This network may block it", your company network blocks Google's Firebase servers. The app will still work on your phone and personal devices.

## Step 4: Phone notifications (about 7 min)

1. **Install ntfy** on your phone: free, from the Play Store or App Store (publisher: Philipp Heckel).
2. In Two-Lane Day go to **Week → Phone notifications → Set up phone notifications**. It shows a topic such as `twolane-k3x9...`.
3. In the ntfy app tap **+**, paste that topic (server `ntfy.sh`), and subscribe. Back in Two-Lane Day tap **Send a test**. Your phone should show it within seconds.
   Keep the topic private: anyone who knows it can read your reminders. They only ever say "tomorrow isn't planned"; no task details are sent.
4. Give the reminder job access to Firebase:
   1. Firebase console → ⚙ **Project settings → Service accounts → Generate new private key**. A `.json` file downloads. **This file is a password to your database. Never upload it to the repo.**
   2. GitHub repo → **Settings → Secrets and variables → Actions**:
      - **Secrets** tab → **New repository secret**: name `FIREBASE_SERVICE_ACCOUNT`, value = the entire contents of that `.json` file. Save.
      - **Variables** tab → **New repository variable**: name `APP_URL`, value = your app address. This makes tapping the notification open the app.
   3. Delete the downloaded `.json` file from your computer.
5. Test it: open the repo's **Actions** tab, then **Planning reminders → Run workflow**, tick **force**, and **Run workflow**. Within about a minute your phone gets a notification if tomorrow isn't planned. If it fails, open the run to see the error.

From then on the job runs every 30 minutes. Once per evening, after your planning time (set under **Week → Your day**), it checks whether tomorrow has any timeboxes or wins. If not, you get a notification. On Sundays it also checks for next week's goals.

**Two GitHub quirks to know:**
- Scheduled jobs can start 5–20 minutes late when GitHub is busy.
- GitHub **pauses scheduled jobs in a repo with no new commits for 60 days**. It emails you first. To restart, go to **Actions → Planning reminders → Enable workflow**, or make any small commit.

## Step 5: Install it like an app

- **Android (Chrome):** open the address → ⋮ menu → **Add to Home screen** / **Install app**.
- **iPhone (Safari):** open the address → Share → **Add to Home Screen**.
- **Laptop (Chrome/Edge):** the install icon at the right of the address bar.

It opens full-screen, and it keeps working offline: changes sync when you reconnect.

Optional: **Week → Account → Calendar reminders (.ics)** adds a daily "Plan tomorrow" event and a Sunday "Plan next week" event to any calendar. These remind you every night, planned or not.

---

## Updating the app later

Edit the file on GitHub (pencil icon), or upload a new version over it, and commit. Pages republishes within a couple of minutes. Installed copies pick up the change the next time they open online.

## Files

| File | Purpose |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app |
| `firebase-config.js` | Your Firebase project's web config + app address |
| `firestore.rules` | Database rules (paste into Firebase; the file itself does nothing on GitHub) |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline support and home-screen install |
| `scripts/remind.mjs`, `.github/workflows/remind.yml` | The evening reminder job |

## Where your data lives

In your Firebase project, under `users/<your id>/`:
- `tasks/*`: timeboxes (title, lane, date, start, length, done, times moved)
- `goals/*`: weekly goals and daily wins
- the `users/<your id>` document itself: settings (day hours, planning time, time zone, ntfy topic)

You own the Firebase project, so you can export or delete everything from the Firebase console.
