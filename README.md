# DIG

DIG helps a DJ capture and track songs found day to day. It is an iPhone web
app (PWA, added to the home screen) plus an iOS Shortcut, "Send to DIG", that
posts links, text or screenshots from the share sheet to this Worker.

Stack: Hono + TypeScript on Cloudflare Workers, D1 database `digbot-db`
(bound as `DB`), Gemini for song identification.

## Database

Migrations live in `migrations/` (`0002_web_app_schema.sql` is the current
schema):

- `users`: one per DJ, auth by personal API key (hash only), active crate
- `crates`: the user's named song lists
- `captures`: raw input from the Shortcut or app, with processing status
- `songs`: identified songs, pending/downloaded, with review flags
  (`needs_review`, `review_reason`, `confidence`) for on-screen confirmation
- `invite_codes`: phase 2 onboarding for the DJ group

```txt
npx wrangler d1 migrations apply digbot-db --local
npx wrangler d1 migrations apply digbot-db --remote
```

## Personal key

Create a user, its "Inbox" crate and a personal key (printed once, never
stored; only its SHA-256 hash goes in the database):

```txt
node scripts/create-user.mjs --name <name> --local
node scripts/create-user.mjs --name <name> --remote
```

API calls send `Authorization: Bearer <key>`. `GET /api/me` returns the
user's name and active crate. Run tests with `npm test`.

## Capture

`POST /api/capture` (Bearer key) accepts JSON `{"text", "url"}`, multipart
with an `image` file, a raw image body, or plain text. The raw capture is
stored first; then a clean "Artist - Title" is parsed directly, while links
(page meta + oEmbed), free text and images go to Gemini (`src/config.ts`).
Songs are saved to the active crate and flagged `needs_review` for low
confidence, several songs, duplicates, or `no_match` (a placeholder song
holding the raw text, so the review queue only lists songs). The response is
`{message, songs, needs_review, capture_id}`; `message` is the one-line
notification for the Shortcut.

## Development

```txt
npm install
npm run dev
```

```txt
npm run deploy
```

[For generating/synchronizing types based on your Worker configuration run](https://developers.cloudflare.com/workers/wrangler/commands/#types):

```txt
npm run cf-typegen
```

Pass the `CloudflareBindings` as generics when instantiating `Hono`:

```ts
// src/index.ts
const app = new Hono<{ Bindings: CloudflareBindings }>()
```
