import { requireTenant } from "@/lib/auth/session";
import { getLogo } from "@/modules/settings/logo";

/** The signed-in user's unit logo (owner and staff), for the app header and the settings preview. */
export async function GET() {
  const { organization } = await requireTenant();
  const logo = organization.logoUrl ? await getLogo(organization.id) : null;
  if (!logo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(logo.data), {
    headers: {
      "Content-Type": logo.mime,
      "Cache-Control": "private, no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      ETag: `"${logo.updatedAt.getTime()}"`,
    },
  });
}
