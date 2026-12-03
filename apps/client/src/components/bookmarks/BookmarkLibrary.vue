<script setup lang="ts">
import { Archive, Bookmark as BookmarkIcon, Edit2, FolderOpen, Pin, Trash2 } from "@lucide/vue";
import { ref } from "vue";
import { useI18n } from "vue-i18n";
import ConfirmDialog from "../common/ConfirmDialog.vue";
import type { Bookmark, Category } from "../../types";
import { toSafeHttpUrl, toSafeImageSrc } from "../../utils/safeUrl";

defineProps<{
  bookmarks: Bookmark[];
  categories: Category[];
  selectedCategory: string;
  showArchived: boolean;
  failedIconIds: Set<string>;
}>();

const emit = defineEmits<{
  togglePinned: [bookmark: Bookmark];
  toggleArchived: [bookmark: Bookmark];
  removeBookmark: [bookmark: Bookmark];
  markIconFailed: [bookmarkId: string];
  editBookmark: [bookmark: Bookmark];
}>();

function getFallbackIconText(bookmark: Bookmark) {
  return (bookmark.domain || bookmark.title || "?").slice(0, 1).toUpperCase();
}

const { t } = useI18n();
const pendingDeleteBookmark = ref<Bookmark | null>(null);

function confirmDelete(bookmark: Bookmark) {
  pendingDeleteBookmark.value = bookmark;
}

function handleConfirmDelete() {
  if (pendingDeleteBookmark.value) {
    emit("removeBookmark", pendingDeleteBookmark.value);
  }
  pendingDeleteBookmark.value = null;
}

function handleCancelDelete() {
  pendingDeleteBookmark.value = null;
}
</script>

<template>
  <template v-if="true">
    <section class="library">
      <transition-group v-if="bookmarks.length" name="fade" tag="div" class="card-grid">
        <!-- 逐卡入场延迟：步长 25ms、封顶 350ms，配合 utilities.css 的 3D 级联入场 -->
        <article
          v-for="(bookmark, index) in bookmarks"
          :key="bookmark.id"
          class="bookmark-card"
          :style="{ '--stagger-delay': `${Math.min(index * 0.025, 0.35)}s` }"
        >
          <div class="card-header">
            <div
              class="site-icon"
              :style="{ backgroundImage: bookmark.coverImageUrl ? `url(${bookmark.coverImageUrl})` : '' }"
            >
              <img
                v-if="bookmark.faviconUrl && !failedIconIds.has(bookmark.id)"
                :src="toSafeImageSrc(bookmark.faviconUrl)"
                alt=""
                width="32"
                height="32"
                loading="lazy"
                decoding="async"
                @error="$emit('markIconFailed', bookmark.id)"
              />
              <span v-else>{{ getFallbackIconText(bookmark) }}</span>
            </div>
            <div class="card-title-wrap">
              <h2>
                <!-- 使用语义化链接并借伪元素铺满卡片，兼顾整卡点击、键盘聚焦与右键新标签打开 -->
                <a
                  v-if="toSafeHttpUrl(bookmark.url)"
                  class="bookmark-card-link"
                  :href="toSafeHttpUrl(bookmark.url)"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {{ bookmark.title }}
                </a>
                <template v-else>{{ bookmark.title }}</template>
              </h2>
              <div class="domain-line">
                <span>{{ bookmark.domain }}</span>
                <span v-if="bookmark.category" class="category-badge">{{ bookmark.category }}</span>
              </div>
            </div>
          </div>

          <p class="card-summary">{{ bookmark.summary || bookmark.description || t("library.noSummary") }}</p>

          <div class="card-actions-overlay">
            <button
              type="button"
              class="icon-action secondary-action"
              :class="{ selected: bookmark.pinned }"
              :title="t('library.pin')"
              :aria-label="`${t('library.pin')} ${bookmark.title}`"
              :aria-pressed="bookmark.pinned"
              @click.stop="$emit('togglePinned', bookmark)"
            >
              <Pin :size="16" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="icon-action secondary-action"
              :title="t('library.edit')"
              :aria-label="`${t('library.edit')} ${bookmark.title}`"
              @click.stop="$emit('editBookmark', bookmark)"
            >
              <Edit2 :size="16" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="icon-action secondary-action"
              :title="showArchived ? t('library.restore') : t('library.archive')"
              :aria-label="`${showArchived ? t('library.restore') : t('library.archive')} ${bookmark.title}`"
              @click.stop="$emit('toggleArchived', bookmark)"
            >
              <Archive :size="16" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="icon-action secondary-action danger"
              :title="t('library.delete')"
              :aria-label="`${t('library.delete')} ${bookmark.title}`"
              @click.stop.prevent="confirmDelete(bookmark)"
            >
              <Trash2 :size="16" aria-hidden="true" />
            </button>
          </div>
        </article>
      </transition-group>

      <div v-else class="empty-state">
        <!-- 首页空状态使用书签图标，分类空状态使用文件夹图标，与导航语义保持一致 -->
        <BookmarkIcon
          v-if="selectedCategory === '首页'"
          :size="48"
          :stroke-width="1.5"
          color="var(--text-tertiary)"
          class="empty-state-icon"
          aria-hidden="true"
        />
        <FolderOpen
          v-else
          :size="48"
          :stroke-width="1.5"
          color="var(--text-tertiary)"
          class="empty-state-icon"
          aria-hidden="true"
        />
        <h2>{{ selectedCategory === "首页" ? t("library.emptyHomeTitle") : t("library.emptyCategoryTitle") }}</h2>
        <p>{{ selectedCategory === "首页" ? t("library.emptyHomeDesc") : t("library.emptyCategoryDesc") }}</p>
      </div>
    </section>
    <ConfirmDialog
      :visible="Boolean(pendingDeleteBookmark)"
      :title="t('library.deleteTitle')"
      :message="
        pendingDeleteBookmark
          ? t('library.deleteConfirmTarget', { name: pendingDeleteBookmark.title || pendingDeleteBookmark.domain })
          : t('library.deleteConfirm')
      "
      :confirm-text="t('common.delete')"
      @confirm="handleConfirmDelete"
      @cancel="handleCancelDelete"
    />
  </template>
</template>
