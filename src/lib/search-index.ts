import { unstable_cache } from "next/cache";
import { wpRestRoute } from "./wp-config";
import { buildSearchIndex, plainText, type SearchDoc, type SearchIndex } from "./search";

/**
 * Keeps the search index of all published posts in this server instance's memory.
 *
 * At most once a minute a tiny request asks whether any post changed; only then
 * are the posts read again. Their plain text is kept in Next's data cache under
 * that version, so a freshly started instance skips the slow read from
 * WordPress, and the cache is written only when the newsroom changes something
 * (don't switch it to a timed revalidate: that would add to the Vercel bill).
 */
const CHECK_EVERY_MS = 60_000;
const TIMEOUT_MS = 10_000;
/** Keeps one cache entry (~1 MB of text) under the 2 MB limit */
const POSTS_PER_ENTRY = 50;

let current: { index: SearchIndex; version: string } | null = null;
let checkedAt = 0;
let refreshing: Promise<void> | null = null;

async function wpPosts(params: Record<string, string>) {
  const response = await fetch(`${wpRestRoute("posts")}&${new URLSearchParams(params)}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`WordPress answered ${response.status}`);
  return response;
}

async function readPage(page: number): Promise<SearchDoc[]> {
  const response = await wpPosts({ per_page: String(POSTS_PER_ENTRY), page: String(page), _fields: "id,title,content" });
  const posts: { id: number; title: { rendered: string }; content: { rendered: string } }[] = await response.json();
  return posts.map((post) => ({
    id: post.id,
    title: plainText(post.title.rendered),
    content: plainText(post.content.rendered),
  }));
}

async function refresh() {
  // Changes when a post is published, edited, unpublished or deleted
  const latest = await wpPosts({ per_page: "1", orderby: "modified", _fields: "id,modified" });
  const total = Number(latest.headers.get("X-WP-Total"));
  const version = `${total}:${JSON.stringify(await latest.json())}`;
  if (current?.version !== version) {
    const pages = await Promise.all(
      Array.from({ length: Math.ceil(total / POSTS_PER_ENTRY) }, (_, i) =>
        unstable_cache(() => readPage(i + 1), ["search-text", version, String(i + 1)], { revalidate: false })()
      )
    );
    const docs = pages.flat();
    if (!docs.length) throw new Error("WordPress returned no posts");
    current = { index: buildSearchIndex(docs), version };
  }
  checkedAt = Date.now();
}

export async function getSearchIndex(): Promise<SearchIndex> {
  if (!current || Date.now() - checkedAt > CHECK_EVERY_MS) {
    refreshing ??= refresh().finally(() => {
      refreshing = null;
    });
    try {
      await refreshing;
    } catch (error) {
      if (!current) throw error;
      // The CMS is slow or down: keep answering from the last good copy
      console.error("Search index refresh failed:", error);
      checkedAt = Date.now();
    }
  }
  return current!.index;
}
