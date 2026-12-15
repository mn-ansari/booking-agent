# Salon Desk

A multi-salon reception and booking application built with Next.js, TypeScript, Tailwind, FastAPI and PostgreSQL. Each salon starts with an empty, private owner workspace and a separate public booking address.

## Start on Windows

From this directory run:

```powershell
.\start-local.ps1
```

Running the command again while Salon Desk is online prints the dashboard URL and reuses the running instance. To rebuild after changing code or configuration, stop the original launcher with Ctrl+C and run the command again.

Open [the dashboard](http://localhost:3000/admin), select **Create account**, and choose the salon's booking address. The launcher uses Node 24 and Python 3.12. It installs dependencies, creates random installation secrets, starts a loopback-only PostgreSQL instance on port 55439, serves the API on port 8000, and serves the web application on port 3000. Keep its terminal open. Existing project installations reuse their database and credentials.

For the native installation, back up `.local/postgres`, `.local/runtime.env`, and `.env`. Keep these files private. Configure provider credentials in `.env` and restart the services after changes.

## Vercel deployment

Deploy from the **repository root**. The root `vercel.json` sends `/api/*` to FastAPI and all other requests to Next.js. The production dispatcher uses the existing PostgreSQL outbox directly, so this deployment needs no Redis instance.

1. Run `npx vercel@latest login`, then `npx vercel@latest link` from this directory. Select your Vercel team and project. Leave the project root at `.`.
2. In the project's **Production** environment, set `DATABASE_URL` to your Supabase PostgreSQL session-pooler URI with TLS, `APP_SECRET` to the installation's existing signing secret (at least 32 characters), `PUBLIC_ORIGIN` to the full HTTPS origin listed under **Domains**, and `COOKIE_SECURE=true`. Keep the existing `AUTH_MODE` and `UPLOAD_STORE` settings. Add the keys for any enabled providers. The project-root `.env` is excluded from deployment uploads.
3. Run `npx vercel@latest deploy --prod`. Open `/api/health` on the production domain and check for `{"status":"ready"}`. Open `/admin` on that same domain and sign in. Check the dispatcher under **Daemons** before relying on appointment notifications.

The dispatcher runs as one 1 GiB instance in Tokyo, near the configured Supabase database. It handles confirmations, reminders, incoming WhatsApp messages and expiry cleanup. On Hobby, the 420 GB-hour monthly daemon quota covers about 17.5 days of continuous operation at this size. Once the quota is exhausted, queued work waits until the daemon resumes. [Vercel daemon limits](https://vercel.com/docs/daemons/limits)

Gemini browser calls require Fluid compute and end when the API function reaches its duration limit. OpenAI browser calls and SIP use a background thread after the HTTP response, so verify the full call lifecycle before enabling those channels on Vercel. [Vercel WebSocket documentation](https://vercel.com/docs/functions/websockets)

## Container deployment

### Supabase PostgreSQL

Set `DATABASE_URL` in `.env` to the project's PostgreSQL **Session pooler** URI (port 5432) with `sslmode=require`. URL-encode special characters in the database password. Set `SUPABASE_URL` to the HTTPS URL of the same project. Database hosting works with the current local staff sign-in mode.

The API, worker and dispatcher use the same database URL. On Supabase, salon tables and migration history live in the private `salon_desk` schema. Select this schema in Supabase's Table Editor. The app applies pending SQL migrations at startup. To apply them separately on Windows, run this from `salon/api`:

```powershell
..\.venv\Scripts\python.exe -m app.migrate
```

Stop the previous launcher before switching database targets. With Supabase configured, `start-local.ps1` uses the hosted database. For Docker with hosted PostgreSQL use `docker compose up --build -d web worker dispatcher` to start the application services and Redis. The full Compose stack below also starts a local PostgreSQL container.

```sh
python scripts/configure.py
docker compose up --build -d
```

Compose starts PostgreSQL, Redis, FastAPI, the RQ worker, the outbox dispatcher, and Next.js. Compose and the native launcher have independent databases. Use one installation on these ports at a time. The web service binds to loopback. For internet access, configure a TLS reverse proxy, set `PUBLIC_ORIGIN` to its exact HTTPS origin and set `COOKIE_SECURE=true`. Keep the database and Redis private, back up persistent volumes, and run the worker and dispatcher continuously. The native installation processes the same durable outbox directly when Redis is absent.

## Demo data

To seed Dr Sana's clinic in local sign-in mode, run `..\.venv\Scripts\python.exe -m app.seed_doctor` from `api` and enter the desired password, or set `SEED_DOCTOR_PASSWORD` for unattended use. Sign in as `dr.sana@example.org`. The seed publishes one general consultation at `/book/dr-sana`. Running it again preserves the clinic and its credentials.

From the `api` directory, run `..\.venv\Scripts\python.exe -m app.seed` on Windows. With Compose, run `docker compose exec api python -m app.seed`. The command uses the same PostgreSQL database as the API. It creates a published salon at [the demo booking page](http://localhost:3000/book/salon-demo) with a Karachi branch, two stylists, three services, hours, two knowledge entries, a sample appointment and a callback. The sample appointment skips outbound delivery. Repeating the command preserves edits and bookings.

In local sign-in mode, the command prints the demo owner's email and generated password once. In Supabase sign-in mode, set `SEED_OWNER_EMAIL` to a verified account you control that has no existing salon membership. Open the demo dashboard with that owner to test and approve browser calls.

In Supabase's Table Editor, select the `salon_desk` schema. The `salons` table holds each draft and published catalog, `appointments` holds confirmed bookings, `handoffs` holds callbacks and `chats` holds conversations until their retention period expires. Reloading the booking page in the same tab restores the current chat and any pending confirmation.

## Owner setup

1. Open **Business profile**. Set the business name, reception contact, optional HTTPS logo, addresses, phone numbers, branch time zones, currencies, opening hours, payment methods and terms.
2. In **Staff & hours**, add stylists, their branch assignments, shifts and breaks. Add dated closures, extra openings and staff blocks here.
3. In **Service menu**, enter English and Urdu names, aliases, price, duration, buffers, eligible stylists and branches. Use the same resource ID for services that share a chair or room at one branch.
4. Use **Knowledge** for reviewed FAQs, policies and expiring offers. **Imports** accepts CSV and XLSX using the downloadable templates, or extracts selectable PDF text into editable knowledge drafts. Enter operational prices in the structured menu. Use stable IDs, pipe-separated lists, and Monday = 0 in schedule rows.
5. In **Agent & channels**, set the greeting, language, chat provider, voice, channels, callback settings, booking window and cancellation notice. Open **Preview page** to test a draft. Preview confirmations cannot create live appointments.
6. **Publish page** releases approved content at `/book/<slug>`. Share that URL on social profiles or use the widget snippet. Schedule changes and channel pauses take effect immediately on a published calendar.
7. Use **Appointments** for walk-ins and calendar changes, **Inbox** for callbacks, live staff handoffs and delivery failures, and **Access & activity** to manage roles, monitor changes and inspect consented chat transcripts.

## Connect providers

| Channel | Configuration |
| --- | --- |
| AI chat | Set the selected provider's server key in `.env`. OpenAI uses Responses. Gemini and Groq use compatible chat adapters with the same booking tools. The model environment variables apply to new sessions. |
| Browser voice | Set `BROWSER_VOICE_PROVIDER=gemini`, `GEMINI_API_KEY` and `GEMINI_VOICE_MODEL` for Gemini Live. In **Agent & channels**, open **Test Gemini voice call**. Test English, Urdu, interruptions and a booking recap, then select **Approve voice for customers** in the preview. The approval is scoped to the salon, model and voice. For OpenAI WebRTC, select `openai`, set `OPENAI_API_KEY` and `OPENAI_VOICE_MODEL`, and add the tested salon to `VOICE_VERIFIED_SALONS` before enabling and publishing voice. Microphone access requires HTTPS or localhost. Allow WebSocket upgrades at the reverse proxy for Gemini calls. |
| Transactional email | Set SMTP host, authorized sender, port, TLS and credentials. The worker sends confirmations, changes, reminders and private management links. Configure a working delivery channel before accepting public bookings. |
| Google Calendar | Enable Calendar API and share the selected calendars with a service account. Set `GOOGLE_APPLICATION_CREDENTIALS` and allow the salon's calendar IDs through `GOOGLE_CALENDARS={"your-salon":["calendar-id"]}`. Enter a provisioned ID on each stylist. Mount the credentials read-only when using containers. A failed lookup stops the booking. |
| Supabase | Set `AUTH_MODE=supabase`, `SUPABASE_URL` and `SUPABASE_ANON_KEY` for verified email accounts. For private uploads set `UPLOAD_STORE=supabase`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_UPLOAD_BUCKET`. The default local account store uses scrypt hashes and HTTP-only sessions. Default source uploads are private database records. Choose the identity mode before enrolling staff. |
| WhatsApp | Verify the salon's Meta business number. Configure its app secret, verification token, access token, supported Graph version, and number ID. Subscribe incoming messages to `/api/hooks/whatsapp`. Enable the channel after testing the number. Transactional template messages require customer opt-in. |
| Phone | Connect the salon's eligible carrier to OpenAI Realtime SIP and configure the signed webhook at `/api/hooks/sip`. Validate incoming routing, staffed transfers, and after-hours fallback on each real line before enabling it. |

Set `CHANNEL_ROUTES` to a JSON map of verified routes keyed by salon slug. Example shape:

```json
{"your-salon":{"whatsapp_id":"<verified number ID>","update_template":"<approved update template>","reminder_template":"<approved reminder template>","template_language":"en","sip_to":"sip:<verified destination>","transfer":"tel:<reception number>","transfer_branch":"main"}}
```

The WhatsApp template expects four body parameters in order: reference, status, local date/time and the private management URL. Native social messaging, live WhatsApp calls and additional realtime voice engines are separate integrations.

## Operations and verification

Signed quotes expire after ten minutes. Confirmation rechecks all material details. PostgreSQL exclusion constraints prevent overlapping staff and room reservations, and idempotency keys recover a committed result after a retry. A failed reschedule leaves the original booking intact. Customer changes require the private link delivered to the recorded contact. The reference alone cannot grant access.

Temporary AI chat context expires after 30 idle minutes. Longer staff-reviewable transcripts require customer consent and a configured retention period. Managers can delete them. Live staff threads expire after an hour of inactivity. Keep the dispatcher running for expiry cleanup. Configure the provider account's retention terms for the salon's market.

Set `TEST_DATABASE_URL` to an isolated UTF-8 PostgreSQL database ending in `_test`. From `api` run `python -m unittest discover -s tests -v`. The suite covers concurrent reservations, idempotency, management authorization, atomic rescheduling, holiday closures, tenant and branch isolation, import review, callbacks and language-switching context. Its SMTP and AI calls use controlled adapters. Run the first real salon's speech and delivery acceptance using its actual accounts.

Onboarding photo by [Barney Goodman on Unsplash](https://unsplash.com/photos/a-modern-hair-salon-interior-with-stylish-chairs-and-mirrors-_Fy7Kq0w6OI).
