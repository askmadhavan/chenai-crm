# Earendil CRM

Client compliance and practice management for a CA / CS firm: client master, lead-to-payment workflow,
task management, GST and annual compliance trackers, KYC, WhatsApp/email reminders and role-based access.
Built to the *Earendil CRM Requirement Specification* (see the PDF in this repo).

Stack: React 19 + Vite (client), Express 5 on Node.js 24+ with the built-in `node:sqlite` (server).

## What's in it

- **Clients, leads and tasks**: client master with directors, group structure and encrypted portal logins; leads from manual
  entry, WhatsApp and email; tasks whose completion updates the GST and annual compliance trackers automatically.
- **Billing** (Billing in the menu, needs the *Update payment / invoice status* right): GST tax invoices from completed tasks
  (CGST + SGST or IGST from the place of supply, SAC codes, amount in words, UPI QR), per-FY serials such as `INV/26-27/0001`
  that are never reused, payment receipts (part payments, on-account payments, void with reason), client statement of
  account, outstanding by age, and a "Ready to bill" list. Invoices print or save as PDF from the browser and can be emailed.
  Each task's payment status follows its invoice. Set the firm's GSTIN, address, bank and UPI ID under **Settings → Invoicing**.
- **Documents** on every client: upload KYC proofs, returns and acknowledgements (up to 20 MB each). Uploading against a KYC
  item marks it received. Downloads and deletions are audited.
- **Timeline & notes** on every client: notes, logged calls and meetings, emails and WhatsApp messages received from the
  client's contacts, reminders sent, task changes, invoices, payments and documents in one stream.
- **Retainers** (Billing → Retainers): monthly, quarterly, half-yearly or yearly fixed fees. Invoices are raised each morning on the
  due date (missed periods are caught up) and can be emailed automatically. Invoice emails carry the invoice as a PDF attachment.
- **Reports** (Reports in the menu): group revenue, collections, tasks or leads by month, FY, client, service, staff, source and more,
  with totals, bar indicators and Excel export. Save reports, share them with staff (everyone sees only data they may see), and have
  them emailed every Monday or on the 1st of the month.
- **Client portal** at `/portal`: invite a client's contact from the client profile (Client portal access → Invite). They set a
  password from the emailed link and can see open work and what is waiting on them, completed filings, GST return status,
  invoices (view, PDF, UPI QR to pay), shared documents, upload documents and message the firm; uploads and messages appear on the
  client's timeline. Set `CRM_PUBLIC_URL` (e.g. `https://crm.example.in`) so invitation links use your public address.
- **Calendar sync** (user menu → Calendar sync): a private iCal link with your task due dates and the DSC expiries of clients you
  own, for Google Calendar, Outlook or Apple Calendar.
- **Custom fields** (Settings → Custom fields): extra text, number, date, dropdown or yes/no fields on clients and leads.
- **Quotations** (Billing → Quotations, or “Quotation” on a lead): fee proposals with GST, emailed as PDF, accepted or declined by
  staff or by the client in the portal. An accepted quotation creates one task per line with the quoted fee, so it reaches
  “Ready to bill” when the work is done.
- **Online payments** (Settings → Online payments): with Razorpay keys, invoices carry a “Pay online” link (UPI, cards,
  netbanking) in the email, on the printed invoice and in the client portal. Paid links are recorded automatically via the
  `payment_link.paid` webhook (signature verified, recorded once). Without keys, the UPI QR on each invoice still works.
- **Notifications**: a bell in the top bar for work assigned to you, completions, approvals needed, payments received, client
  portal messages and uploads, and accepted quotations, plus an optional morning email digest of overdue and due-soon work.
- **Bulk actions**: tick tasks to reassign them, change status or set a due date together; tick clients to change owner, intern or
  ITR preparer.
- **Time tracking**: log hours on any task (billable or not); report hours by staff, client, service or month under Reports.
- **Public API and webhooks** (Settings → Integrations, docs at `/api/docs`): API keys (read-only or read/write, acting with the
  creator's rights) for every endpoint, and signed webhooks for 14 events with automatic retries.
- **System page** (Administration → System): health, server errors with stack traces (also emailed to admins, at most hourly per
  error), background jobs, webhook failures, storage and last backup. `GET /api/health` is for uptime monitors.
- **Two-step sign-in** with any authenticator app, plus recovery codes. Admins can require it for everyone
  (Settings → Sign-in security) and reset it for a user who loses their phone.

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
- **Uploads up to 4.5 MB** (Vercel's request-size limit) for the Excel import and client documents. Uploaded documents
  live in temporary storage like the rest of the demo data.
- **Two-step sign-in is off for the shared demo accounts**, so one visitor cannot lock the others out.
- **Client portal demo:** open `/portal` and use `portal@anandtextiles.example` with the demo password.

## Going to production

The Vercel demo resets its data. For real client data, run the long-lived server with a persistent disk.

### With Docker (recommended)

On any Linux VM with Docker and a domain pointed at it:

```bash
cp deploy/.env.example deploy/.env        # fill in domain, first admin, CRM_ENCRYPTION_KEY
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

Caddy serves the app on HTTPS with an automatic certificate. The database, uploaded documents and key live in the `crm-data` volume.

**Keep `CRM_ENCRYPTION_KEY` somewhere safe outside the server.** Without it, stored portal logins cannot be decrypted.

### Go-live checklist

Sign in as the admin and open **Administration → System**. The go-live checklist shows what is left, with a link to each place to
fix it (admins also see a reminder on the Overview page until the required steps are done):

1. Change the temporary admin password (asked at first sign-in) and turn on two-step sign-in.
2. **Settings → Invoicing:** legal name, address, GSTIN, bank account and UPI ID printed on invoices.
3. **Settings → WhatsApp numbers & email IDs:** add the firm's email account (SMTP, and IMAP for lead capture), press **Test**,
   then switch **Messaging delivery mode** to **Live**.
4. **Users & rights:** create a login for each staff member.
5. **Clients → Import:** load the existing client and compliance sheet.
6. Recommended: switch on automatic reminders, require two-step sign-in for everyone, keep a copy of the encryption key.
7. Optional: connect WhatsApp, add Razorpay keys for pay-online links, invite clients to the portal.

### Backups

The server backs up the database, uploaded documents and the encryption key **every night at 2 am** and keeps the last 30
copies in `/data/backups` (set `CRM_BACKUP_DIR` to put them on another disk). **Administration → System** shows the backups, has a
**Back up now** button and lets you download any backup: download one every week and keep it off the server. You can also run
one by hand:

```bash
docker compose -f deploy/docker-compose.yml exec crm node scripts/backup.ts   # in Docker
npm run backup                                                                # without Docker
```

To restore: stop the server, replace `crm.db` in the data folder with the backup file (and `secret.key` if it was lost), start again.

### Without Docker

`npm ci && npm run build && npm start` on Node.js 24+, with `CRM_ENCRYPTION_KEY` set and `data/` on a disk that is backed up.
Put it behind an HTTPS reverse proxy and set `CRM_TRUST_PROXY=1`.

## Migrating the existing compliance sheet

Compliance dashboard → **Import** → choose FY 2025-26 and `Compliance_Dash_board.xlsx` → **Preview mapping**.
The preview lists every free-text status that has no standard value. Pick a value for each and save. Mappings are
stored and reused, so the next preview (and any later import) applies them. Import only when the preview is clean.
