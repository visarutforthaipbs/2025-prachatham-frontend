import { NextRequest, NextResponse } from "next/server";
import { wpRestRoute } from "@/lib/wp-config";
import { rateLimit, getClientIP, rateLimitedResponse } from "@/lib/rate-limit";
import { searchIndex } from "@/lib/search";
import { getSearchIndex } from "@/lib/search-index";

const WORDPRESS_API_URL = wpRestRoute("posts");

// Only allow safe query parameters to be forwarded to WordPress
const ALLOWED_PARAMS = new Set([
  "page", "per_page", "search", "categories", "tags",
  "slug", "_embed", "_fields", "acf", "orderby", "order",
  "after", "before", "offset", "exclude", "include",
  "categories_exclude",
]);

// With any of these the search goes to WordPress unchanged
const OWN_SEARCH_BLOCKERS = [
  "categories", "tags", "slug", "orderby", "order",
  "after", "before", "offset", "exclude", "include", "categories_exclude",
];

/**
 * WordPress can't split Thai words, so a plain `search` is ranked here and
 * swapped for the ids of the requested page (`include`). WordPress still
 * supplies the posts themselves. Returns the number of matches, or null when
 * WordPress should do the search itself.
 */
async function rankSearch(params: URLSearchParams): Promise<{ total: number; perPage: number } | null> {
  const query = params.get("search")?.trim();
  if (!query || OWN_SEARCH_BLOCKERS.some((key) => params.has(key))) return null;
  const perPage = Math.min(Math.max(Math.trunc(Number(params.get("per_page"))) || 10, 1), 100);
  const page = Math.max(Math.trunc(Number(params.get("page"))) || 1, 1);
  try {
    const ids = searchIndex(await getSearchIndex(), query);
    params.delete("search");
    params.delete("page");
    params.set("per_page", String(perPage));
    params.set("orderby", "include");
    params.set("include", ids.slice((page - 1) * perPage, page * perPage).join(","));
    return { total: ids.length, perPage };
  } catch (error) {
    console.error("Thai search unavailable, using WordPress search:", error);
    return null;
  }
}

export async function GET(request: NextRequest) {
  // Rate limit: 60 requests per IP per minute
  const ip = getClientIP(request);
  const { limited, resetAt } = rateLimit(`posts:${ip}`, 60, 60_000);
  if (limited) return rateLimitedResponse(resetAt);

  const { searchParams } = new URL(request.url);

  // Build a safe set of query parameters (whitelist only)
  const safeParams = new URLSearchParams();
  for (const [key, value] of searchParams.entries()) {
    if (ALLOWED_PARAMS.has(key)) {
      safeParams.set(key, value);
    }
  }

  // Add ACF fields to the request by default
  if (!safeParams.has("acf")) {
    safeParams.set("acf", "true");
  }

  const ranked = await rankSearch(safeParams);
  if (ranked && !safeParams.get("include")) {
    return NextResponse.json([], {
      headers: {
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=300",
        "X-WP-TotalPages": String(Math.ceil(ranked.total / ranked.perPage)),
        "X-WP-Total": String(ranked.total),
      },
    });
  }

  // Forward only whitelisted query parameters
  const queryString = safeParams.toString();
  const url = `${WORDPRESS_API_URL}${queryString ? `&${queryString}` : ""}`;

  try {
    const response = await fetch(url, {
      headers: {
        "Content-Type": "application/json",
      },
      next: { revalidate: 300 }, // Cache for 5 minutes
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();

    // Forward headers from WordPress API
    const totalPages = ranked
      ? String(Math.ceil(ranked.total / ranked.perPage))
      : response.headers.get("X-WP-TotalPages") || "1";
    const total = ranked ? String(ranked.total) : response.headers.get("X-WP-Total") || String(data.length);

    return NextResponse.json(data, {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=300",
        "X-WP-TotalPages": totalPages,
        "X-WP-Total": total,
      },
    });
  } catch (error) {
    console.error("Error fetching posts:", error);
    return NextResponse.json(
      { error: "Failed to fetch posts" },
      { status: 500 }
    );
  }
}
