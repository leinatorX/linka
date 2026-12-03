import crypto from "node:crypto";
import { db, type CategoryRecord } from "../db.js";

const DEFAULT_CATEGORY = "未分类";
const DEFAULT_CATEGORIES = ["AI 工具", "开发工具", "设计资源", DEFAULT_CATEGORY];

const selectCategories = db.prepare(
  "SELECT * FROM categories WHERE user_id = ? ORDER BY sort_order ASC, created_at ASC"
);
const selectCategoryByName = db.prepare("SELECT * FROM categories WHERE name = ? AND user_id = ?");
const selectMaxSortOrder = db.prepare(
  "SELECT COALESCE(MAX(sort_order), -1) AS value FROM categories WHERE user_id = ?"
);
const insertCategoryRecord = db.prepare(`
  INSERT INTO categories (id, user_id, name, slug, sort_order, created_at, updated_at)
  VALUES (@id, @user_id, @name, @slug, @sort_order, @created_at, @updated_at)
`);
const updateCategoryRecord = db.prepare(`
  UPDATE categories
  SET name = @name,
      slug = @slug,
      updated_at = @updated_at
  WHERE id = @id AND user_id = @user_id
`);
const deleteCategoryRecord = db.prepare("DELETE FROM categories WHERE id = ? AND user_id = ?");
const reassignBookmarkCategory = db.prepare("UPDATE bookmarks SET category = ? WHERE category = ? AND user_id = ?");
const selectBookmarkCategories = db.prepare(
  "SELECT DISTINCT category FROM bookmarks WHERE user_id = ? AND category IS NOT NULL AND category != ''"
);
const updateCategorySortOrder = db.prepare(
  "UPDATE categories SET sort_order = ?, updated_at = ? WHERE id = ? AND user_id = ?"
);

function slugify(name: string): string {
  const normalized = name.trim().toLowerCase();
  const asciiSlug = normalized
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9\u4e00-\u9fa5-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  return asciiSlug || `category-${crypto.randomUUID().slice(0, 8)}`;
}

function nextSortOrder(userId: string): number {
  const row = selectMaxSortOrder.get(userId) as { value: number };
  return row.value + 1;
}

export function toCategory(record: CategoryRecord) {
  return {
    id: record.id,
    name: record.name,
    slug: record.slug,
    sortOrder: record.sort_order,
    createdAt: record.created_at,
    updatedAt: record.updated_at
  };
}

export function listCategories(userId: string) {
  return (selectCategories.all(userId) as CategoryRecord[]).map(toCategory);
}

export function ensureCategory(name: string, userId: string) {
  const normalizedName = name.trim() || DEFAULT_CATEGORY;
  const existing = selectCategoryByName.get(normalizedName, userId) as CategoryRecord | undefined;
  if (existing) {
    return toCategory(existing);
  }

  const now = new Date().toISOString();
  const record: CategoryRecord = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: normalizedName,
    slug: slugify(normalizedName),
    sort_order: nextSortOrder(userId),
    created_at: now,
    updated_at: now
  };

  insertCategoryRecord.run(record);
  return toCategory(record);
}

export function createCategory(name: string, userId: string) {
  return ensureCategory(name, userId);
}

export function updateCategory(id: string, name: string, userId: string) {
  const normalizedName = name.trim();
  if (!normalizedName) {
    return null;
  }

  const categories = selectCategories.all(userId) as CategoryRecord[];
  const current = categories.find((category) => category.id === id);
  if (!current || current.name === DEFAULT_CATEGORY) {
    return null;
  }

  // 同名分类会让书签归类出现歧义：直接抛错，由路由层返回 409。
  if (categories.some((category) => category.id !== id && category.name === normalizedName)) {
    throw new Error("分类名称已存在");
  }

  const now = new Date().toISOString();
  // 改名与书签归类迁移必须同时成功或同时失败，避免出现"分类已改名但书签还挂在旧名字上"。
  db.transaction(() => {
    updateCategoryRecord.run({
      id,
      user_id: userId,
      name: normalizedName,
      slug: slugify(normalizedName),
      updated_at: now
    });
    reassignBookmarkCategory.run(normalizedName, current.name, userId);
  })();

  const updated = selectCategoryByName.get(normalizedName, userId) as CategoryRecord | undefined;
  return updated ? toCategory(updated) : null;
}

export function deleteCategory(id: string, userId: string) {
  const current = (selectCategories.all(userId) as CategoryRecord[]).find((category) => category.id === id);
  if (!current || current.name === DEFAULT_CATEGORY) {
    return false;
  }

  ensureCategory(DEFAULT_CATEGORY, userId);
  // 书签归类与删除分类放在同一事务：任一步失败都不会留下指向已删分类的书签。
  return db.transaction(() => {
    reassignBookmarkCategory.run(DEFAULT_CATEGORY, current.name, userId);
    return deleteCategoryRecord.run(id, userId).changes > 0;
  })();
}

export function getCategoryNames(userId: string) {
  return listCategories(userId).map((category) => category.name);
}

// 批量重排分类：按 orderedIds 数组顺序依次分配 sort_order = 0, 1, 2...
// 一次事务保证原子性；orderedIds 中找不到的 id 静默跳过（已被删除/不属于当前集合）。
// 不在 orderedIds 中的分类按"末尾补齐"处理：保留其相对位置。
export function reorderCategories(orderedIds: string[], userId: string) {
  const all = selectCategories.all(userId) as CategoryRecord[];
  const allById = new Map(all.map((category) => [category.id, category]));
  const known = new Set(all.map((category) => category.id));

  // 过滤掉无效 id，保留首次出现的相对顺序
  const ids = orderedIds.filter((id, index) => known.has(id) && orderedIds.indexOf(id) === index);
  const headIds = new Set(ids);
  const tailIds = all.map((category) => category.id).filter((id) => !headIds.has(id));

  const now = new Date().toISOString();
  const finalOrder = [...ids, ...tailIds];

  const transaction = db.transaction((order: string[]) => {
    order.forEach((id, index) => {
      const record = allById.get(id);
      if (!record) {
        return;
      }
      updateCategorySortOrder.run(index, now, id, userId);
    });
  });

  transaction(finalOrder);
  return listCategories(userId);
}

export function normalizeCategoryName(name: string, userId: string) {
  const trimmed = name.trim();
  if (!trimmed) {
    return DEFAULT_CATEGORY;
  }

  const names = new Set(getCategoryNames(userId));
  return names.has(trimmed) ? trimmed : DEFAULT_CATEGORY;
}

export function initializeCategories(userId: string) {
  for (const name of DEFAULT_CATEGORIES) {
    ensureCategory(name, userId);
  }

  const rows = selectBookmarkCategories.all(userId) as Array<{ category: string }>;
  for (const row of rows) {
    ensureCategory(row.category, userId);
  }
}
