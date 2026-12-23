import { NextRequest } from "next/server";
import { handlers } from "@/lib/auth/auth";
import { readCapped } from "@/lib/read-capped";

export const { GET } = handlers;

/** Sign-in and sign-out forms are tiny; Auth.js itself would read a body of any size into memory. */
const MAX_BODY = 16 * 1024;

export async function POST(request: NextRequest) {
  const body = await readCapped(request, MAX_BODY);
  if (body === null) return new Response("Too large", { status: 413 });
  return handlers.POST(new NextRequest(request.url, { method: "POST", headers: request.headers, body }));
}
