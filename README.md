# ProctorLive — Real-Time Proctored Quiz Platform

A synchronized, proctored live quiz application built with **Next.js (App Router)**, **Tailwind CSS**, and **Supabase (Postgres + Realtime)**, ready for one-click deployment on **Vercel**.

---

## Features & Architecture

- **Two Roles**:
  - **Host/Admin (`/host/create`, `/host/[code]`)**: Create quizzes, generate a 6-digit room code, monitor up to 30 participants in real time, inspect violation logs and consented webcam snapshots, pause/resume/extend/end the quiz, kick participants, and export Results & Violation reports as CSV.
  - **Participant (`/room/[code]`)**: Join with room code + display name, wait in a live lobby showing participant count (`X / 30`), begin simultaneously via a 5-second server-synced countdown, answer one randomized question at a time on a server-controlled clock, and view live leaderboard + results upon completion.
- **Server-Authoritative Timing & Grading**:
  - All answer validation, scoring, countdown transitions, per-question deadlines, and total duration caps execute exclusively in Next.js API routes + Postgres.
  - Refreshing the browser resumes the exact same attempt without resetting timers.
- **Strict Database Security**:
  - Row Level Security (RLS) is enabled with zero permissive `anon` policies on sensitive tables (`questions.correct_option`, `answers`, `sessions.host_token_hash`, `participants.token_hash`, `violations`, `webcam_snapshots`).
  - Live updates flow via **Supabase Realtime Broadcast** over `room:<code>`.

---

## Folder Structure

```text
├── .env.example
├── package.json
├── supabase/
│   └── schema.sql                       # Postgres tables, indexes, RLS & atomic RPCs
└── src/
    ├── app/
    │   ├── globals.css                  # Tailwind v4 + dark mode + print/selection rules
    │   ├── layout.tsx
    │   ├── page.tsx                     # Landing page (Join room / Host console)
    │   ├── host/
    │   │   ├── create/page.tsx          # Quiz & room builder
    │   │   └── [code]/page.tsx          # Live host dashboard, inspector & CSV export
    │   ├── room/
    │   │   └── [code]/page.tsx          # Lobby, countdown, exam UI, results & leaderboard
    │   └── api/
    │       ├── quizzes/route.ts         # Create quiz + 6-digit room session
    │       ├── host/session/[code]/
    │       │   ├── route.ts             # Host dashboard snapshot
    │       │   ├── control/route.ts     # Start, pause, resume, extend, end
    │       │   ├── kick/route.ts        # Kick participant
    │       │   └── export/route.ts      # Results & Violations CSV export
    │       └── session/[code]/
    │           ├── join/route.ts        # Atomic join (max 30) & session lock
    │           ├── state/route.ts       # Server-synced quiz state & question delivery
    │           ├── answer/route.ts      # Server-side grading & advance
    │           ├── violation/route.ts   # Atomic 3-strike violation logging
    │           └── snapshot/route.ts    # Optional consented webcam snapshot upload
    ├── components/
    │   ├── ProctorGuard.tsx             # Fullscreen, blur/tab, shortcut & multi-tab guard
    │   ├── ThemeToggle.tsx              # Light/dark mode toggle
    │   └── WebcamProctor.tsx            # Consented 45s webcam snapshot capture
    └── lib/
        ├── auth.ts                      # Room lookup, host & participant token verification
        ├── crypto.ts                    # HMAC token hashing, room code gen, IP extraction
        ├── csv.ts                       # RFC-4180 CSV builder + formula injection guard
        ├── quiz-engine.ts               # Server clock sync, deadline math & grading
        ├── shuffle.ts                   # Seeded Fisher-Yates question & option shuffling
        ├── supabase-browser.ts          # Browser Realtime client
        ├── supabase-server.ts           # Service-role admin client + Realtime REST broadcast
        └── types.ts                     # Shared TypeScript interfaces
```

---

## Step-by-Step Setup (Local)

1. **Create a Supabase Project**:
   - Go to [supabase.com](https://supabase.com), create a new project, and open **SQL Editor**.
   - Paste the entire contents of `supabase/schema.sql` and run it.
   - Verify that **Realtime** is enabled on your Supabase project (enabled by default on new projects).

2. **Configure Environment Variables**:
   - Copy `.env.example` to `.env.local`:
     ```bash
     cp .env.example .env.local
     ```
   - Fill in:
     - `NEXT_PUBLIC_SUPABASE_URL` (from **Project Settings -> API -> Project URL**)
     - `NEXT_PUBLIC_SUPABASE_ANON_KEY` (from **Project Settings -> API -> anon/publishable key**)
     - `SUPABASE_SERVICE_ROLE_KEY` (from **Project Settings -> API -> service_role secret key** — server-only)
     - `APP_SIGNING_SECRET` (any random 32+ character secret string)

3. **Install & Run Locally**:
   ```bash
   npm install
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

4. **Run Tests & Typecheck**:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

---

## Vercel Deployment Instructions

1. Push this repository to GitHub.
2. Open [vercel.com/new](https://vercel.com/new) and import your GitHub repository.
3. Keep the framework preset as **Next.js**.
4. Add the following **Environment Variables** in Vercel Project Settings (for Production & Preview):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `APP_SIGNING_SECRET`
5. Click **Deploy**.
6. Note: On Vercel, client IPs are forwarded via `x-forwarded-for`, enabling duplicate-IP detection across participants on the same network.

---

## Anti-Cheating Measures & Known Limitations

### Implemented Controls
1. **Zero Client Answer Exposure**: `correct_option` never leaves the server. During the active quiz, only the single current question and shuffled option texts are sent to the browser.
2. **Per-User Seeded Randomization**: Both question order and option order are deterministically shuffled using the participant's UUID, preventing screen peeking while keeping order stable on refresh.
3. **One Question at a Time (No Backtracking)**: The server only serves `current_question_index` and rejects submissions for any other question ID.
4. **Server-Authoritative Timers**: Countdown, per-question deadlines, total duration, pause shifts, and extensions are computed from server timestamps (`Date.now()` / Postgres `now()`). Refreshing never resets a timer.
5. **Forced Fullscreen & Focus Monitoring**: Exiting fullscreen, switching tabs (`visibilitychange`), or losing window focus (`blur`) records a timestamped violation strike.
6. **3-Strike Policy (Atomic)**: Strikes 1 and 2 trigger warnings; Strike 3 atomically auto-submits and locks the participant's attempt.
7. **Browser Lockdown Deterrents**: Disables right-click, copy/cut/paste, text selection, print CSS (`@media print`), and common DevTools/clipboard shortcuts (`F12`, `Ctrl+Shift+I/J/C`, `Ctrl+U`, `Ctrl+C/V/P/S`).
8. **Single Active Session Lock & Duplicate Detection**:
   - `httpOnly` participant token cookies resume refreshes without resetting timers.
   - Second logins/devices attempting to reuse a display name are rejected (`409 Conflict`) and flagged to the host.
   - Same-browser duplicate tabs are detected via `BroadcastChannel` + `sessionStorage` and blocked.
   - Same-IP joins are flagged to the host in real time.
9. **Optional Consented Webcam Snapshots**: When enabled by the host and explicitly consented to by the participant, 320x240 JPEG thumbnails are captured every 45 seconds for host review.

### Honest Limitations (Web Browser Threat Model)
- **Secondary Devices / Phones**: No browser-based web app can detect someone using a phone or second computer next to them unless optional webcam proctoring catches it.
- **OS-Level Shortcuts & Virtual Machines**: Browsers cannot intercept OS-level shortcuts (e.g., `Alt+Tab` or `Cmd+Tab` before focus shifts), external screen capture tools, or VM host-level actions—instead, `blur`/`visibilitychange` detects the resulting focus loss.
- **DevTools Already Open**: If a user opens DevTools *before* joining or via browser menu, keyboard shortcut blocking won't close it (though correct answers still aren't present in client memory or network traffic).
- **Shared Campus/Office NAT IPs**: Multiple legitimate participants on the same Wi-Fi/NAT will share a public IP and trigger the **Duplicate/IP Flag** warning for host review rather than being auto-banned.
- **Mobile Fullscreen Support**: Some mobile browsers (notably iOS Safari) restrict the Web Fullscreen API; participants on iOS Safari may need to use a desktop/Android browser for strict fullscreen enforcement.
