/** Stránka pozvánky na ploše telefonu: manifest s adresou této pozvánky (účastník se vrací k výdajům jedním klepnutím). */
import { rsvpInfo } from "@/server/event-rsvp";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ tenant: string; token: string }> },
) {
  const { tenant, token } = await params;
  const info = await rsvpInfo(tenant, token);
  if (!info) return new Response(null, { status: 404 });
  const url = `/rsvp/${tenant}/${token}`;
  const manifest = {
    name: info.title,
    short_name: info.title.slice(0, 24),
    id: url,
    start_url: url,
    scope: url,
    display: "standalone",
    background_color: "#1f4e79",
    theme_color: "#1f4e79",
    lang: "cs",
    icons: [
      {
        src: "/icons/portal-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any maskable",
      },
      {
        src: "/icons/portal-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any maskable",
      },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: {
      "Content-Type": "application/manifest+json",
      "Cache-Control": "no-store",
    },
  });
}
