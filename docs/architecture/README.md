# Koteme architecture docs

| File | Content |
| --- | --- |
| [01-legacy-architecture.md](01-legacy-architecture.md) | What the old CodeIgniter app is, stack, code map, routes, actors, request flow |
| [02-legacy-database.md](02-legacy-database.md) | Legacy tables, the `userId = 1` global-price + override pattern, gaps |
| [03-business-logic.md](03-business-logic.md) | Plans, trial, coupons, GST, price masters, pricing engine, customers/staff, admin |
| [04-security-findings.md](04-security-findings.md) | Issues the rewrite must not carry over; credentials to rotate |
| [05-target-architecture.md](05-target-architecture.md) | Next.js + MySQL design, multi-tenancy, printing-unit sign-up, price ownership rules, folder structure |
| [06-target-schema.md](06-target-schema.md) | Legacy → new table mapping (draft schema in `prisma/schema.prisma`) |
| [08-plans-and-credits.md](08-plans-and-credits.md) | Free / Pro / Max seed plans, new quotation = 4 credits, revision = 2, grants, superadmin control |
| [09-legacy-data-import.md](09-legacy-data-import.md) | Real dump analysis: what imports, problems, pipeline (supersedes column lists in 02) |
| [10-ai-chatbot.md](10-ai-chatbot.md) | AI quotation assistant: providers & keys, tools, interview, limits, tests |
| [11-authentication.md](11-authentication.md) | Email/password + Google sign-in, onboarding, account linking, invites, setup steps |
| [12-price-masters.md](12-price-masters.md) | Price lists as built: generic PriceItem, registry, override keys, rules, import |
| [13-pricing-engine.md](13-pricing-engine.md) | Pricing engine port: fidelity rules, legacy quirks, golden-test results, status |
| [16-inventory.md](16-inventory.md) | Inventory design: stock ledger, purchases, auto-deduct from jobs, staff permissions, Pro/Max only |
| [07-migration-plan.md](07-migration-plan.md) | Phases, golden-test strategy, cutover, open questions |

Legacy code: `old/` (moved unchanged on 2026-11-30).
