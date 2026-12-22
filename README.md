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

### Going to production

For real use, run the long-lived server (`npm run build && npm start`) on a VM or container with a persistent disk,
and set `CRM_ENCRYPTION_KEY` (32 bytes, base64) so encrypted portal logins survive redeploys. Keep `data/`
(database and `secret.key`) out of Git and backed up. A persistent Vercel deployment would need the database
moved to a hosted service (for example Turso/libSQL or Postgres).
