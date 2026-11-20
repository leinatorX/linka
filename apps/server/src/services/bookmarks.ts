import crypto from "node:crypto";
import { db, type BookmarkRecord, toBookmark } from "../db.js";
import { classifyBookmark } from "./ai.js";
import { ensureCategory, getCategoryNames, normalizeCategoryName } from "./categories.js";
import { fallbackFaviconUrl, fetchPageMetadata } from "./metadata.js";
import { getDomain, normalizeUrl } from "../utils/url.js";
import { generateEmbedding, calculateKeywordScore, cosineSimilarity, calculateHybridScore } from "./vector.js";
import { upsertBookmarkVectorRecord, getAllBookmarkVectorRecords } from "../db.js";

export interface BookmarkInput {
  userId: string;
  url: string;
  title?: string;
  category?: string;
  faviconUrl?: string;
  showOnHome?: boolean;
  source?: string;
}

export interface BookmarkQuery {
  userId: string;
  q?: string;
  category?: string;
  home?: boolean;
  archived?: boolean;
}

const selectAll = db.prepare("SELECT * FROM bookmarks WHERE user_id = ? ORDER BY pinned DESC, created_at DESC");
const selectById = db.prepare("SELECT * FROM bookmarks WHERE id = ? AND user_id = ?");
const selectByNormalizedUrl = db.prepare("SELECT * FROM bookmarks WHERE normalized_url = ? AND user_id = ?");
const insertBookmark = db.prepare(`
  INSERT INTO bookmarks (
    id, user_id, url, normalized_url, title, description, summary, domain, favicon_url,
    cover_image_url, category, pinned, show_on_home, archived, source, created_at, updated_at
  ) VALUES (
    @id, @user_id, @url, @normalized_url, @title, @description, @summary, @domain, @favicon_url,
    @cover_image_url, @category, @pinned, @show_on_home, @archived, @source, @created_at, @updated_at
  )
`);
const updateBookmarkRecord = db.prepare(`
  UPDATE bookmarks
  SET title = @title,
      summary = @summary,
      category = @category,
      pinned = @pinned,
      show_on_home = @show_on_home,
      archived = @archived,
      url = @url,
      domain = @domain,
      favicon_url = @favicon_url,
      updated_at = @updated_at
  WHERE id = @id AND user_id = @user_id
`);
const deleteBookmarkRecord = db.prepare("DELETE FROM bookmarks WHERE id = ? AND user_id = ?");

export function listBookmarks(query: BookmarkQuery) {
  let bookmarks = (selectAll.all(query.userId) as BookmarkRecord[]).map(toBookmark);

  if (query.archived !== undefined) {
    bookmarks = bookmarks.filter((bookmark) => bookmark.archived === query.archived);
  } else {
    bookmarks = bookmarks.filter((bookmark) => !bookmark.archived);
  }

  if (query.category) {
    bookmarks = bookmarks.filter((bookmark) => bookmark.category === query.category);
  }

  if (query.home) {
    bookmarks = bookmarks.filter((bookmark) => bookmark.showOnHome);
  }

  if (query.q) {
    const keyword = query.q.toLowerCase();
    const queryVector = generateEmbedding(keyword);
    const vectors = getAllBookmarkVectorRecords(bookmarks.map((bookmark) => bookmark.id));
    const vectorMap = new Map(vectors.map((v) => [v.bookmark_id, v.embedding_json]));

    bookmarks = bookmarks
      .map((bookmark) => {
        const content = [bookmark.title, bookmark.description, bookmark.summary, bookmark.domain, bookmark.category]
          .join(" ")
          .toLowerCase();

        const keywordScore = calculateKeywordScore(content, keyword);

        let vectorScore = 0;
        const embeddingJson = vectorMap.get(bookmark.id);
        if (embeddingJson) {
          try {
            const vec = JSON.parse(embeddingJson);
            vectorScore = cosineSimilarity(vec, queryVector);
          } catch {}
        }

        const score = calculateHybridScore(vectorScore, keywordScore);
        return { bookmark, score };
      })
      .filter((item) => item.score > 0.1 || item.bookmark.title.toLowerCase().includes(keyword))
      .sort((a, b) => b.score - a.score)
      .map((item) => item.bookmark);
  }

  return bookmarks;
}

export function getBookmarkById(id: string, userId: string) {
  const record = selectById.get(id, userId) as BookmarkRecord | undefined;
  return record ? toBookmark(record) : null;
}

export async function createBookmark(input: BookmarkInput) {
  const normalizedUrl = normalizeUrl(input.url);
  const existing = selectByNormalizedUrl.get(normalizedUrl, input.userId) as BookmarkRecord | undefined;

  if (existing) {
    return { status: "exists", bookmark: toBookmark(existing) };
  }

  let metadata;
  try {
    metadata = await fetchPageMetadata(normalizedUrl);
  } catch (error) {
    console.warn(`[bookmarks] 抓取网页元数据失败 (${normalizedUrl}):`, error instanceof Error ? error.message : error);
    const domain = getDomain(normalizedUrl);
    metadata = {
      title: input.title || domain,
      description: "",
      faviconUrl: fallbackFaviconUrl(normalizedUrl),
      coverImageUrl: "",
      domain,
      textSample: ""
    };
  }

  const ai = await classifyBookmark(
    { ...metadata, title: input.title || metadata.title },
    getCategoryNames(input.userId)
  );
  const category = normalizeCategoryName(input.category || ai.category, input.userId);
  ensureCategory(category, input.userId);
  const now = new Date().toISOString();
  const record: BookmarkRecord = {
    id: crypto.randomUUID(),
    user_id: input.userId,
    url: input.url,
    normalized_url: normalizedUrl,
    title: ai.title || input.title || metadata.title,
    description: metadata.description,
    summary: ai.summary,
    domain: metadata.domain,
    favicon_url: input.faviconUrl?.trim() || metadata.faviconUrl,
    cover_image_url: metadata.coverImageUrl,
    category,
    pinned: 0,
    show_on_home: input.showOnHome ? 1 : 0,
    archived: 0,
    source: input.source || "web",
    created_at: now,
    updated_at: now
  };

  insertBookmark.run(record);

  const contentForEmbedding = `${record.title} ${record.description} ${record.summary} ${record.domain} ${record.category}`;
  upsertBookmarkVectorRecord(record.id, generateEmbedding(contentForEmbedding));

  return { status: "saved", bookmark: toBookmark(record) };
}

export function updateBookmark(id: string, userId: string, patch: Record<string, unknown>) {
  const current = getBookmarkById(id, userId);
  if (!current) {
    return null;
  }

  let nextUrl = current.url;
  let nextDomain = current.domain;
  if (typeof patch.url === "string" && patch.url.trim() !== "") {
    nextUrl = patch.url.trim();
    try {
      nextDomain = new URL(nextUrl).hostname;
    } catch {
      // Ignore invalid URL formatting
    }
  }

  const next = {
    id,
    user_id: userId,
    title: String(patch.title ?? current.title),
    summary: String(patch.summary ?? current.summary),
    category: normalizeCategoryName(String(patch.category ?? current.category), userId),
    pinned: typeof patch.pinned === "boolean" ? Number(patch.pinned) : Number(current.pinned),
    show_on_home: typeof patch.showOnHome === "boolean" ? Number(patch.showOnHome) : Number(current.showOnHome),
    archived: typeof patch.archived === "boolean" ? Number(patch.archived) : Number(current.archived),
    url: nextUrl,
    domain: nextDomain,
    favicon_url: String(patch.faviconUrl ?? current.faviconUrl),
    updated_at: new Date().toISOString()
  };

  updateBookmarkRecord.run(next);
  const updated = getBookmarkById(id, userId);

  if (updated) {
    const contentForEmbedding = `${updated.title} ${updated.description} ${updated.summary} ${updated.domain} ${updated.category}`;
    upsertBookmarkVectorRecord(updated.id, generateEmbedding(contentForEmbedding));
  }

  return updated;
}

export function deleteBookmark(id: string, userId: string) {
  return deleteBookmarkRecord.run(id, userId).changes > 0;
}
