import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

/**
 * Models whose rows always belong to exactly one printing unit (organizationId NOT NULL).
 * Price-master tables are NOT here: their organizationId is nullable (global rows) and they are
 * read through the price resolver instead (docs/architecture/05-target-architecture.md).
 */
export const TENANT_MODELS = new Set<Prisma.ModelName>([
  "Membership",
  "Customer",
  "Job",
  "JobPayment",
  "Quotation",
  "CreditLedger",
  "Subscription",
  "Conversation",
  "ConversationMessage",
  "AiUsage",
  "QuoteRequest",
  "Invite",
  "EmailLog",
  "MessageLog",
  "InventoryCategory",
  "InventoryLocation",
  "InventoryItem",
  "StockBalance",
  "StockMovement",
  "Supplier",
  "Purchase",
  "PurchaseLine",
  "PurchasePayment",
  "JobMaterial",
  "StockCount",
  "StockCountLine",
  "QuotationShare",
]);

/** Platform-wide reference data a unit may read but never write through tenantDb. */
const READ_ONLY_MODELS = new Set<Prisma.ModelName>(["Plan", "PlatformSetting"]);

const READ_OPS = new Set(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy"]);

/** Relation (object) fields per model -> target model, from Prisma's own datamodel. */
const RELATIONS: Record<string, Map<string, string>> = Object.fromEntries(
  Prisma.dmmf.datamodel.models.map((m) => [m.name, new Map(m.fields.filter((f) => f.kind === "object").map((f) => [f.name, f.type]))]),
);
const RELATION_FIELDS: Record<string, Set<string>> = Object.fromEntries(
  Object.entries(RELATIONS).map(([model, rels]) => [model, new Set(rels.keys())]),
);

/**
 * Models that link to MANY units (Plan -> organizations/subscriptions, User -> memberships).
 * A nested read may reach them, but may not continue through their relations — otherwise
 * `plan: { include: { organizations: { include: { customers: true } } } }` would read every unit.
 */
const FAN_OUT_MODELS = new Set<string>(["Plan", "PlatformSetting", "User"]);

/** Profile fields a unit may edit on its own Organization row. Plan, credits, status: system only. */
const ORG_EDITABLE_FIELDS = new Set(["name", "address", "city", "state", "gstin", "phone", "altPhone", "logoUrl", "termsText", "whatsappOnStatus",
  "bankAccountName", "bankName", "bankAccountNumber", "bankIfsc", "bankBranch", "upiId"]);

/** Walks include/select trees and rejects any path through a fan-out model's relations. */
function assertSafeReadTree(model: string, args: AnyArgs, path: string): void {
  for (const key of ["include", "select"] as const) {
    const tree = args[key];
    if (!tree || typeof tree !== "object") continue;
    for (const [field, value] of Object.entries(tree as Record<string, unknown>)) {
      if (!value) continue;
      if (field === "_count") {
        if (FAN_OUT_MODELS.has(model)) throw new TenantViolationError(`${path}._count is not allowed through tenantDb`);
        continue;
      }
      const target = RELATIONS[model]?.get(field);
      if (!target) continue; // scalar
      if (FAN_OUT_MODELS.has(model)) {
        throw new TenantViolationError(`${path}.${field}: relations of ${model} cannot be read through tenantDb`);
      }
      if (typeof value === "object") assertSafeReadTree(target, value as AnyArgs, `${path}.${field}`);
    }
  }
}

export class TenantViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantViolationError";
  }
}

type AnyArgs = Record<string, unknown> & {
  where?: Record<string, unknown>;
  data?: unknown;
  create?: Record<string, unknown>;
  update?: Record<string, unknown>;
};

/**
 * Only scalar columns may be written through tenantDb. A relation write (connect / create /
 * connectOrCreate on e.g. `customer`) lets Prisma set the foreign-key scalars itself — including
 * organizationId on composite relations — which would move a row into another unit.
 */
function assertScalarOnly(model: string, data: unknown, op: string): Record<string, unknown> {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new TenantViolationError(`${op}: expected a data object`);
  }
  const relations = RELATION_FIELDS[model] ?? new Set<string>();
  for (const key of Object.keys(data)) {
    if (relations.has(key)) {
      throw new TenantViolationError(`${op} on ${model}: relation field "${key}" cannot be written through tenantDb; set the id column instead`);
    }
  }
  return data as Record<string, unknown>;
}

function assertSameOrg(value: unknown, orgId: string, op: string): void {
  if (value !== undefined && value !== orgId) {
    throw new TenantViolationError(`${op}: organizationId does not match the current unit`);
  }
}

function scopeCreate(model: string, data: unknown, orgId: string, op: string): Record<string, unknown> {
  const record = assertScalarOnly(model, data, op);
  assertSameOrg(record.organizationId, orgId, op);
  return { ...record, organizationId: orgId };
}

function scopeUpdate(model: string, data: unknown, orgId: string, op: string): Record<string, unknown> {
  const record = assertScalarOnly(model, data, op);
  assertSameOrg(record.organizationId, orgId, op);
  return record;
}

/**
 * A Prisma client limited to one printing unit:
 * - tenant models: `organizationId = orgId` added to every where, forced on create, scalar-only writes;
 * - Organization: only the unit's own row (where id = orgId), read or scalar update, no create/delete;
 * - Plan, PlatformSetting: read-only;
 * - every other model (User, price masters, AiProvider, …): blocked — use the system client
 *   in a purpose-built module instead.
 *
 * Nested reads (`include`) of tenant relations are safe because every reachable row is either
 * the unit's own Organization or joined through composite (organizationId, id) foreign keys.
 * Raw SQL ($queryRaw) bypasses this; do not use it for tenant data.
 */
export function tenantDb(orgId: string) {
  if (!orgId) throw new TenantViolationError("tenantDb requires an organization id");

  return prisma.$extends({
    name: "tenant-scope",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const name = model as Prisma.ModelName;
          const a = { ...(args as AnyArgs) };
          assertSafeReadTree(model, a, model);

          if (READ_ONLY_MODELS.has(name)) {
            if (!READ_OPS.has(operation)) throw new TenantViolationError(`${operation} on ${model} is read-only for units`);
            return query(args);
          }

          if (name === "Organization") {
            // AND (not overwrite): asking for another unit's id must return nothing, not our own row.
            const own = { ...(a.where ?? {}), AND: [{ id: orgId }] };
            if (READ_OPS.has(operation)) {
              a.where = own;
            } else if (operation === "update" || operation === "updateMany") {
              a.where = own;
              a.data = assertScalarOnly(model, a.data, operation);
              for (const key of Object.keys(a.data as object)) {
                if (!ORG_EDITABLE_FIELDS.has(key)) {
                  throw new TenantViolationError(`Organization.${key} cannot be changed by a unit`);
                }
              }
            } else {
              throw new TenantViolationError(`${operation} on Organization is not allowed for units`);
            }
            return query(a as typeof args);
          }

          if (!TENANT_MODELS.has(name)) {
            throw new TenantViolationError(`${model} is not available through tenantDb`);
          }

          switch (operation) {
            case "findUnique":
            case "findUniqueOrThrow":
            case "findFirst":
            case "findFirstOrThrow":
            case "findMany":
            case "count":
            case "aggregate":
            case "groupBy":
            case "deleteMany":
            case "delete":
              // AND keeps any caller condition (even on organizationId) and adds ours.
              a.where = { ...(a.where ?? {}), AND: [{ organizationId: orgId }] };
              break;
            case "update":
            case "updateMany":
              a.where = { ...(a.where ?? {}), AND: [{ organizationId: orgId }] };
              a.data = scopeUpdate(model, a.data, orgId, operation);
              break;
            case "create":
              a.data = scopeCreate(model, a.data, orgId, operation);
              break;
            case "createMany": {
              const rows = Array.isArray(a.data) ? a.data : [a.data];
              a.data = rows.map((row) => scopeCreate(model, row, orgId, operation));
              break;
            }
            case "upsert":
              a.where = { ...(a.where ?? {}), AND: [{ organizationId: orgId }] };
              a.create = scopeCreate(model, a.create, orgId, operation);
              a.update = scopeUpdate(model, a.update ?? {}, orgId, operation);
              break;
            default:
              throw new TenantViolationError(`${operation} is not allowed on tenant model ${model}`);
          }
          return query(a as typeof args);
        },
      },
    },
  });
}

export type TenantDb = ReturnType<typeof tenantDb>;
