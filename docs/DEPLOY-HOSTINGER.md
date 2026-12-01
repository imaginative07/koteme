# Deploying on Hostinger (Node.js web app)

Source: GitHub `imaginative07/koteme`, branch `main` (auto-deploys on push).

## Build settings
| Setting | Value |
|---|---|
| Framework | Next.js |
| Node.js | 22.x (any ≥ 20.9) |
| Install | `npm install` (runs `prisma generate`) |
| Build | `npm run build` (= `prisma generate && prisma migrate deploy && next build --webpack`) |
| Start | `npm start` |

`prisma migrate deploy` applies pending schema migrations on every deploy (a no-op when up to date).

Hostinger's servers have GLIBC < 2.29: Next's native compiler (SWC/Turbopack) cannot load there and
Next falls back to WebAssembly. Hence `next build --webpack` and a plain-JS `next.config.mjs` (the
fallback cannot load `next.config.ts`). Other native packages (Tailwind oxide, lightningcss, argon2)
need only GLIBC 2.14 and work.

## Database (one time)
1. hPanel → Databases → MySQL: create a NEW database + user (do not reuse the old app's database).
2. phpMyAdmin → that database → Import → the cleaned export prepared locally
   (`.deploy/koteme-production.sql.gz`, never committed: it contains customer data).
3. Set `DATABASE_URL=mysql://USER:PASSWORD@localhost:3306/DBNAME`.

## Environment variables
Required: `DATABASE_URL`, `AUTH_SECRET` (random, `openssl rand -base64 32`), `AUTH_TRUST_HOST=true`,
`AUTH_URL` and `APP_URL` (the site's https address), `SMTP_URL`, `EMAIL_FROM`, `TRUSTED_PROXY_HOPS=1`.
Optional: `RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET` (plan payments), `ULTRAMSG_INSTANCE_ID/TOKEN` (WhatsApp).
Production refuses to start an email send without `SMTP_URL`, so sign-ups need it.

## After the first deploy
- Log in as the superadmin and change its email and password.
- Razorpay webhook (when keys are set): `https://<domain>/api/webhooks/razorpay`, events
  `payment.authorized`, `payment.captured`, `order.paid`.
- Daily job (cron): `npx tsx scripts/jobs/roll-credit-periods.ts`.
- Daily job (cron, e.g. 08:00 IST): `npx tsx scripts/jobs/inventory-low-stock.ts` — low-stock email to unit owners (at most one per unit per day).

## Quotation WhatsApp links
- `APP_URL` must be the public HTTPS address: quotation links sent on WhatsApp are `APP_URL/s/<token>` and open without login.
- Automatic sending uses `ULTRAMSG_INSTANCE_ID` / `ULTRAMSG_TOKEN`; `WHATSAPP_PLATFORM_DAILY_LIMIT` caps all units together (default 1000/day).
- Set `CLIENT_IP_HEADER` (or `TRUSTED_PROXY_HOPS`) so per-visitor limits on public links see real IPs.
