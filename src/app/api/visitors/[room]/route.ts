import { NextRequest, NextResponse } from "next/server";
import { backDoor, clean, desk, type Reply } from "@/lib/honeypot";
import { getClientIP, rateLimit, rateLimitedResponse } from "@/lib/rate-limit";

// Honeypot (docs/honeypot.md). Reached through the rewrites in next.config.ts.
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ room: string }> };

/** The guest book is Vercel's runtime log. The IP address is never written to it. */
function answer(request: NextRequest, reply: Reply) {
  if (reply.visit) {
    const entry = {
      ...reply.visit,
      country: request.headers.get("x-vercel-ip-country") ?? "",
      agent: clean(request.headers.get("user-agent"), 160),
    };
    console.log(`[honeypot] ${JSON.stringify(entry)}`);
  }
  return new NextResponse(reply.body || null, {
    status: reply.status,
    headers: {
      "Content-Type": reply.type,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      ...(reply.status === 405 && { Allow: "POST" }),
    },
  });
}

// The IP is used only here, in memory, to stop one visitor filling the log.
function tooMany(request: NextRequest) {
  const { limited, resetAt } = rateLimit(`visitors:${getClientIP(request)}`, 30, 60_000);
  return limited ? rateLimitedResponse(resetAt) : null;
}

const notFound = () => new NextResponse("Not found\n", { status: 404 });

export async function GET(request: NextRequest, { params }: Context) {
  const { room } = await params;
  const reply: Reply | null =
    room === "desk"
      ? { status: 405, body: "Use POST\n", type: "text/plain", visit: { room: 2, act: "knock" } }
      : backDoor(room);
  if (!reply) return notFound();
  return tooMany(request) ?? answer(request, reply);
}

export async function POST(request: NextRequest, { params }: Context) {
  if ((await params).room !== "desk") return notFound();
  return tooMany(request) ?? answer(request, desk(await request.text(), request.headers.get("authorization")));
}
