
## Environment modes (Phase 3C)

`.env.local` (never committed) controls the mode:

- **Mock mode** — `VITE_USE_MOCK_DATA=true`: everything runs on sample data
  (no network). Use this for offline development and UI work. Mock code: `ABC234`.
- **Live sandbox mode** — `VITE_USE_MOCK_DATA=false` with the SnapSplit
  Sandbox URL + publishable key: real Supabase auth, rooms and RLS.
  Unfinished features (receipt scanning, splitting, payments) show clear
  "arrives in Phase 4/5" notices and are not functional.
- Switch modes by editing the flag and restarting `npm run dev`.
- Before production deployment, point the URL/key at the main SnapSplit
  project (requires applying migrations 00001–00008 there first).
