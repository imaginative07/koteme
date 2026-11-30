# 05 — Target architecture (Next.js + MySQL)

## Stack (proposed)

| Concern | Choice | Why |
| --- | --- | --- |
| App | Next.js (App Router) + TypeScript, Server Components + Server Actions | One codebase for UI + API |
| DB | MySQL 8 (InnoDB, utf8mb4) | Owner decision |
| ORM / migrations | Prisma | Typed queries, migration history, no string SQL (kills finding #1) |
| Auth | Auth.js (NextAuth v5) credentials + email verification; bcrypt/argon2 | Self-hosted sign-up with roles |
| Validation | Zod on every action / route | Server-side input checks |
| UI | Tailwind + shadcn/ui, TanStack Table | Replace jQuery/DataTables |
| Payments | Razorpay (Orders API + Checkout, signature + webhook verification) | Owner decision Q2 |
| AI chatbot | Provider adapters (Anthropic default `claude-opus-5-5`, OpenAI/Google optional), own tool loop | See 10-ai-chatbot.md |
| Email / WhatsApp / SMS | Provider adapters in `src/lib/notify`, keys from env | Remove hard-coded tokens |
| Files | S3-compatible storage (logos, plan images) | Out of web root |
| PDF | Server-side render (react-pdf or Playwright) | Replace legacy PDF view |
| Tests | Vitest (pricing golden tests, tenancy tests), Playwright smoke | Pin the pricing engine |

## Multi-tenancy model

- **Organization = printing unit** (the tenant; "vendor" and "tenant" mean the same thing).
  Anyone can self-register at `/signup` with their name, email, phone, password and **printing
  unit name**; this creates User + Organization + Membership(OWNER) in one transaction. Every
  business row carries `organizationId`. Staff join the same unit through **Membership**
  (`OWNER`, `STAFF`).
- **Platform admins** (`SUPERADMIN`, `ADMIN`) are users with `platformRole`, not tied to an org.

### Price ownership rules (owner decision, 2026-11-30)

1. **Only SUPERADMIN** creates and edits the global price list (paper, sheets, printing,
   finishing…): rows with `organizationId = NULL` (replaces legacy `userId = 1`).
2. **By default every printing unit uses the global prices.** A new unit has zero price rows of
   its own.
3. A unit that changes a price gets a **private override** row (`organizationId = its id`,
   `baseId = global row`). Only that unit sees or uses it; other units and the global list are
   unchanged.
4. A unit can also add a private row with no global counterpart (e.g. a paper only it stocks).
5. **Reset to default** deletes the override; the global row applies again.
6. When the superadmin changes a global price, every unit **without** an override sees the new
   price at once; units **with** an override keep their own price. The UI marks overridden rows
   ("Custom" badge) and can show "global price changed since you overrode it".
7. Resolution happens in ONE function (`src/modules/price-masters/resolve.ts`): org row if it
   exists, else global row. No page or query does this on its own.
8. Server actions enforce it: an org user can write only rows with their own `organizationId`;
   writing a row with `organizationId = NULL` requires `platformRole = SUPERADMIN`.
- **Isolation enforcement:** all data access goes through `src/lib/tenancy` helpers that take the
  session's `organizationId`; a Prisma client extension injects the filter; tests prove org A
  cannot read/write org B.

## Folder structure (created)

```
koteme/
├── old/                       # untouched legacy CodeIgniter app (reference only)
├── docs/architecture/         # these files
├── app/                       # Next.js App Router
│   ├── (marketing)/           # landing, pricing, terms, privacy
│   ├── (auth)/                # login, signup (printing unit), verify-email, reset-password
│   ├── (app)/                 # printing-unit workspace: dashboard, quotations, customers,
│   │                          #   staff, price-masters (own overrides), settings, billing
│   ├── (admin)/admin/         # platform: printing-units, plans, coupons, global-prices,
│   │                          #   earnings, admins
│   └── api/                   # auth, assistant (chat SSE), webhooks/razorpay
├── src/
│   ├── lib/{db,auth,tenancy,payments,notify}
│   ├── modules/               # domain logic, framework-free
│   │   ├── pricing/           # port of Estimate.php (pure functions)
│   │   ├── quotations/ customers/ staff/ billing/ price-masters/
│   └── components/ui/
├── prisma/                    # schema.prisma + migrations
├── database/{legacy,migrations,seeds}  # legacy dumps, raw SQL, global price seed
├── scripts/migrate-legacy/    # ETL: old MySQL → new schema
├── tests/{pricing,tenancy}
└── public/
```

The Next.js project itself (package.json, config) is **not** scaffolded yet — that is Phase 1.

## Principles

- `src/modules/pricing` is pure TypeScript with no DB or HTTP; inputs are a resolved price list
  + item spec, output is line items. That makes golden tests against legacy output possible.
- Money in `DECIMAL(12,2)` in DB, integer paise or a decimal lib in code — never JS floats for
  totals.
- Quotation snapshot stored as JSON (`specJson`, `linesJson`) **plus** normalized totals, so old
  quotations still render after price changes.
