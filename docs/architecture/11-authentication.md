# 11 — Authentication (email + password, Google)

> **Status:** email + password ships in Phase 1. **Google sign-in deferred** (owner, 2026-11-30) to
> Phase 8; this design is reviewed and ready. Until then `auth.google` = off and `/onboarding` is
> part of the email sign-up form.

Owner decisions (2026-11-30): self sign-up as a printing unit; **"Continue with Google"** to make
sign-up easier; SMS OTP off (superadmin toggle `signup.smsOtp`).

## Library

Auth.js (NextAuth v5) with the Prisma adapter (for `Account` / `VerificationToken`) and **JWT
sessions** — Auth.js does not create database sessions for the Credentials provider (review
finding 2). Instant revocation instead: the JWT carries `sessionVersion`; every server request
compares it with `User.sessionVersion` (one indexed lookup, cached per request) — in **one
shared `requireSession()` helper used by pages, server actions and route handlers alike** (a
server action is a public POST endpoint, so a page-only check is not enough). "Sign out
everywhere", password change, suspension, Google link/unlink and role change all increment it.
Providers:

| Provider | Use |
| --- | --- |
| `Credentials` (email + password, argon2id) | Existing legacy users, people without Google |
| `Google` (OIDC) | One-click sign-up / login. Scopes `openid email profile` only |

Superadmin toggles in `PlatformSetting`: `auth.google` (on), `signup.open` (on), `signup.smsOtp` (off).

## Flows

### Sign up with Google (new person)
1. "Continue with Google" → Google consent → callback `/api/auth/callback/google`.
2. Reject unless Google returns `email_verified = true`.
3. No user with that email → create `User` (emailVerified = now, name, no password) + `Account`
   (provider google, `providerAccountId` = Google `sub`).
4. User has no membership → redirect to **`/onboarding`**: printing unit name (required), phone,
   city/state. Every `(app)` route redirects to `/onboarding` until this is done.
5. Submit runs one transaction that first **locks the user row** (`SELECT … FOR UPDATE`), re-checks
   `User.onboardedAt IS NULL` and no OWNER membership, then creates `Organization` (Free plan,
   period started) + `Membership(OWNER)` and sets `onboardedAt`. A second tab waits on the lock,
   sees `onboardedAt` set and is redirected — exactly one unit (review finding 3).

### Sign up with email + password
Form (name, email, phone, password, printing unit name) → user + unit created
`PENDING_VERIFICATION` → verification link by email → active. Same `/onboarding` fields, one page.

### Login with Google, email already known
- **Existing Google account** (matching `provider + sub`) → log in.
- **Email matches a user who has no Google account linked**, and Google says
  `email_verified = true`:
  - **user's email already verified in Koteme** → link Google, increment `sessionVersion`
    (all other sessions end), email "Google sign-in was added to your account".
  - **user's email NOT verified** (an unconfirmed sign-up, or a legacy account — legacy emails were
    never verified) → the Google holder has just proved they own the inbox, so they **take over**
    the row: mark email verified, **clear `passwordHash` and the legacy password**, increment
    `sessionVersion`, link Google. This stops the pre-registration attack (someone signs up with
    a victim's email, never verifies, waits for the victim to use Google — review finding 1).
    Legacy owners keep all their data; they can set a password later from settings.
  - Matching is on the normalised email (lower-case, trimmed; Gmail dots/plus are **not** stripped).
- Email + password login is refused until the email is verified (no access for unverified rows),
  **except imported legacy accounts**: a correct password checked against `legacyPasswordWrapped`
  logs the user in (they had access before), rehashes it, then shows a banner and sends a
  verification link. Until they verify, Google takeover of that row stays possible (see above).
- **Users flagged `needsMerge` or with `email = null`** (legacy duplicates) are never auto-linked.
- **Platform admins (`platformRole != NONE`)**: Google login allowed only for an account that an
  admin already linked from their profile page; never auto-linked, never created by sign-up.
  **Promoting** a user to ADMIN/SUPERADMIN deletes their existing Google links and increments
  `sessionVersion`; they re-link deliberately from their profile.

### Staff invites
Owner invites by email (stored normalised) → single-use link (token hashed, 7-day expiry).
- **No user with that email yet** → accept with Google (Google email must equal the invite email)
  or set a password (email is then verified by the invite link itself).
- **User already exists** → must **log in as that user first**; acceptance only adds the
  membership. An invite link can never set or change an existing user's password (review finding 5).
- Acceptance is a conditional update (`UPDATE … SET acceptedAt = now() WHERE id = ? AND acceptedAt
  IS NULL AND expiresAt > now()`); 0 rows → link already used or expired.

### Staff added directly (no invite)
The owner may instead enter name, email and a password; the staff member can log in at once.
- Only for an email with **no account yet**; an existing account must accept an invite itself.
- `emailVerified` stays null (nobody proved the inbox). Such a user may log in only while they hold a
  STAFF membership (`src/lib/auth/email-gate.ts`). Google sign-in or a password reset by the real
  inbox holder replaces the owner-chosen password; removal from the unit ends its use.
  A confirmation link or the superadmin's "confirm" button never confirms such a user.

### Releasing staff (superadmin)
An account belongs to one unit, so staff of a removed or spam unit are stuck: its owner cannot remove
them. On the unit's admin page the superadmin can release a staff member (`releaseStaff`): the
membership goes, sessions end, and `onboardedAt` is cleared so they can create a unit or accept an
invite. An owner-chosen password never survives: directly added staff stay unconfirmed, and imported old-app
staff (their owner typed the password there) get theirs cleared; both use "Forgot password?" or Google.
Owners cannot be released.

### Legacy users (import)
Bare md5 is **never stored** in the new DB (review finding 4). At import each md5 is wrapped:
`legacyPasswordWrapped = argon2id(md5_hex)`. First password login: compute `md5(input)`, verify
against the wrapped hash → store a fresh `argon2id(input)` in `passwordHash` → clear the wrapped
value. Users who never log in only ever have the slow, salted wrapper on disk.
Or they simply use "Continue with Google" with the same email (linked as above), or "Forgot
password".

## Security rules
- Google: verify ID token via Auth.js (issuer, audience, nonce/state, PKCE). Never trust an email
  from the client.
- Rate limit login, sign-up, password reset, onboarding (per IP + per email).
- 5 wrong passwords for one email from one visitor: wait 30 minutes, or reset the password, which lets
  every device try again at once (`src/lib/auth/login-limits.ts`). Kept in memory: a restart clears it, and
  it needs one server instance. Without `TRUSTED_PROXY_HOPS` / `CLIENT_IP_HEADER` the live site does not lock.
- The database ignores accents when it finds an email, so check a found row with `isSameEmail`, and send
  mail to the saved address, never the typed one.
- Session cookie `httpOnly`, `secure`, `sameSite=lax`; rotate on login; sign out everywhere button.
- Suspended unit (`OrgStatus.SUSPENDED`) → members can log in but see only billing/support.
- Unlinking Google allowed only if the user has a password set (never lock someone out).

## Setup the owner must do (once)
1. Google Cloud Console → APIs & Services → **OAuth consent screen**: app name "Koteme", support
   email, logo, privacy + terms URLs, scopes `email`, `profile`, `openid`; publish.
2. **Credentials → OAuth client ID → Web application**. Authorised redirect URIs:
   `http://localhost:3000/api/auth/callback/google` (dev) and
   `https://<production-domain>/api/auth/callback/google`.
3. Put the values in the server env (never in code): `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`,
   plus `AUTH_SECRET`.

## Schema (prisma/schema.prisma)
`Account` (provider links), `VerificationToken` (Auth.js adapter), `Invite`; `User.image`,
`User.sessionVersion`, `User.onboardedAt`, `User.legacyPasswordWrapped`. No `Session` table (JWT).

## Tests
- Google sign-up → onboarding → unit created, Free plan, cannot reach `(app)` before onboarding.
- Google with `email_verified=false` → rejected.
- Google login with legacy email → linked, notification email sent; `needsMerge` user → not linked.
- Admin email via Google sign-up → not linked to the admin account.
- Two tabs submitting onboarding at once → exactly one organization.
- Pre-registration: unverified password account, then Google login with that email → password
  cleared, old sessions dead, attacker's password rejected.
- Credentials login → JWT session; after "sign out everywhere" the old JWT is rejected.
- Invite for an existing user's email → cannot set a password; second use of a link → rejected.
- Imported user: DB contains no 32-hex md5 string; login with old password works once rehashed.
