/**
 * Estimate.php getprice_for_service_charge(): subtotal = sum of every cost line, then service charge
 * as % of subtotal or a fixed rupee amount. Extra charges (designing, handling, miscellaneous) are
 * cost lines. (Legacy's attempt to drop the paper for digital jobs used array_search on VALUES, so it
 * never removed anything; legacy totals always include the paper — verified 8/8.)
 */
export type ServiceCharge = { kind: "percent"; value: number } | { kind: "rupees"; value: number };

export function totals(lines: Record<string, number>, opts: { service?: ServiceCharge }) {
  let subtotal = 0;
  for (const price of Object.values(lines)) subtotal += price;
  let service = 0;
  if (opts.service?.kind === "percent") service = (subtotal / 100) * opts.service.value;
  else if (opts.service?.kind === "rupees") service = opts.service.value;
  return { subtotal, service, total: service + subtotal };
}
