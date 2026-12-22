# Earendil CRM

Client compliance and practice management for a CA / CS firm: client master, lead-to-payment workflow,
task management, GST and annual compliance trackers, KYC, WhatsApp/email reminders and role-based access.
Built to the *Earendil CRM Requirement Specification* (see the PDF in this repo).

Stack: React 19 + Vite (client), Express 5 on Node.js 24+ with the built-in `node:sqlite` (server).

## Run locally

```bash
npm install
npm run dev        # API on :4000, app on http://localhost:5173
npm run seed       # optional: load the sample dataset (staff password Welcome123)
npm test           # end-to-end API test
```

On first start an admin login is created and its password is printed once in the terminal.

## Deploy the client demo on Vercel

The repo includes everything Vercel needs (`vercel.json` + `scripts/build-vercel.mjs`, using the Build Output API).

1. In Vercel: **Add New → Project → Import** this GitHub repository. Leave the framework as **Other**;
   the build and install commands are read from `vercel.json`.
2. Under **Environment Variables** add:

   | Name | Value | Required |
   |---|---|---|
   | `CRM_SESSION_SECRET` | a long random string, e.g. the output of `openssl rand -base64 32` | Yes |
   | `CRM_DEMO_PASSWORD` | password for all demo accounts (default `Demo@1234`) | No |

3. **Deploy.** Open the URL; the sign-in page lists the demo accounts with a one-click fill.

Demo accounts (password `Demo@1234` unless you set `CRM_DEMO_PASSWORD`):

| Account | Sees |
|---|---|
| `admin@earendil.local` | Everything, including Users, Settings and the Audit log |
| `divya@earendil.local` | Senior associate: all records, can reveal portal logins |
| `arjun@earendil.local` | Associate: standard rights |

### How the demo works, and its limits

- **Sample data, rebuilt automatically.** Each server instance builds the same sample dataset (36 clients,
  371 tasks, 41 leads) in about 0.4 s when it starts. Visitors can create and edit anything, but changes live in
  temporary storage: they disappear when Vercel recycles the instance (typically after some minutes idle or on a
  new deployment), and two visitors served by different instances will not see each other's edits.
  That suits a hands-on demo; it is **not** suitable for real client data.
- **Sign-ins work on any instance** (signed session cookies), so visitors are not logged out when traffic
  moves between instances.
- **Shared accounts are protected.** Password changes, password resets and deactivating or renaming the demo
  accounts are turned off. Visitors can still create new users to try rights management.
- **No messages leave the system.** Reminders are logged as "simulated"; scheduled reminders and email lead
  polling are off.
- **Uploads up to 4.5 MB** (Vercel's request-size limit) for the Excel import.

## Going to production

The Vercel demo resets its data. For real client data, run the long-lived server with a persistent disk.

### With Docker (recommended)

On any Linux VM with Docker and a domain pointed at it:

```bash
cp deploy/.env.example deploy/.env        # fill in domain, first admin, CRM_ENCRYPTION_KEY
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

Caddy serves the app on HTTPS with an automatic certificate. The database and key live in the `crm-data` volume.

**Keep `CRM_ENCRYPTION_KEY` somewhere safe outside the server.** Without it, stored portal logins cannot be decrypted.

### Backups

```bash
docker compose -f deploy/docker-compose.yml exec crm node scripts/backup.ts   # in Docker
npm run backup                                                                # without Docker
```

Each run writes a consistent, integrity-checked copy to `data/backups/` (safe while the server is running) and keeps the
latest 30. Schedule it daily with cron, and copy the backups folder off the server.

### Without Docker

`npm ci && npm run build && npm start` on Node.js 24+, with `CRM_ENCRYPTION_KEY` set and `data/` on a disk that is backed up.
Put it behind an HTTPS reverse proxy and set `CRM_TRUST_PROXY=1`.

## Migrating the existing compliance sheet

Compliance dashboard → **Import** → choose FY 2025-26 and `Compliance_Dash_board.xlsx` → **Preview mapping**.
The preview lists every free-text status that has no standard value. Pick a value for each and save. Mappings are
stored and reused, so the next preview (and any later import) applies them. Import only when the preview is clean.
