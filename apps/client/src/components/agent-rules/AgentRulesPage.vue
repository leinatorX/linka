<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import { useI18n } from "vue-i18n";
import { Check, Copy, Download, Edit3, Plus, Search, Trash2 } from "@lucide/vue";
import { useAgentRules } from "../../composables/useAgentRules";
import AgentRulesIcon from "../common/AgentRulesIcon.vue";
import AgentRuleForm from "./AgentRuleForm.vue";
import type { AgentRule, AgentRulePayload } from "../../types";
import { ClipboardUnavailableError, copyToClipboard } from "../../utils/clipboard";

const emit = defineEmits<{
  (e: "show-toast", msg: string): void;
}>();

const { t } = useI18n();

const { rules, searchInput, selectedCategory, selectedRuleType, loading, errorMsg, loadRules, saveRule, removeRule } =
  useAgentRules();

const isEditing = ref(false);
const editingRule = ref<AgentRule | null>(null);
const isSaving = ref(false);
const copiedRuleId = ref<string | null>(null);

const selectedId = ref("");
const selectedRule = computed(() => rules.value.find((rule) => rule.id === selectedId.value));
onMounted(loadRules);
watch([selectedCategory, selectedRuleType, searchInput], () => {
  selectedId.value = "";
});

function closeEditor() {
  if (!isSaving.value && confirm(t("resourceLibrary.discard"))) isEditing.value = false;
}
function closeDetail() {
  if (isEditing.value) {
    if (isSaving.value || !confirm(t("resourceLibrary.discard"))) return;
    isEditing.value = false;
    editingRule.value = null;
  }
  selectedId.value = "";
}
onBeforeRouteLeave(() => !isEditing.value || confirm(t("resourceLibrary.discard")));
function selectRule(rule: AgentRule) {
  if (isEditing.value && !confirm(t("resourceLibrary.discard"))) return;
  isEditing.value = false;
  selectedId.value = rule.id;
}

function openCreate() {
  if (isEditing.value && !confirm(t("resourceLibrary.discard"))) return;
  editingRule.value = null;
  isEditing.value = true;
}

function openEditor(rule: AgentRule) {
  if (isEditing.value && !confirm(t("resourceLibrary.discard"))) return;
  selectedId.value = rule.id;
  editingRule.value = rule;
  isEditing.value = true;
}

async function handleSaveRule(payload: AgentRulePayload, id?: string) {
  isSaving.value = true;
  try {
    await saveRule(payload, id);
    isEditing.value = false;
    emit("show-toast", t("common.success"));
  } catch (e: any) {
    emit("show-toast", e.message || "保存失败");
  } finally {
    isSaving.value = false;
  }
}

async function handleDeleteRule(rule: AgentRule) {
  if (!confirm(t("agentRules.deleteConfirm"))) return;
  try {
    await removeRule(rule.id);
    emit("show-toast", "规则已删除");
  } catch (e: any) {
    emit("show-toast", e.message || "删除失败");
  }
}

async function copyRuleContent(rule: AgentRule) {
  try {
    await copyToClipboard(rule.content);
    copiedRuleId.value = rule.id;
    emit("show-toast", t("agentRules.copySuccess"));
    setTimeout(() => {
      if (copiedRuleId.value === rule.id) {
        copiedRuleId.value = null;
      }
    }, 2000);
  } catch (e: any) {
    emit(
      "show-toast",
      e instanceof ClipboardUnavailableError ? t("common.copyFailed") : e?.message || t("common.copyFailed")
    );
  }
}

function downloadRuleFile(rule: AgentRule) {
  const link = document.createElement("a");
  link.href = `/api/agent-rules/${rule.id}/download`;
  link.download = getRuleFilename(rule);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function handleChipsWheel(event: WheelEvent) {
  const container = event.currentTarget as HTMLElement | null;
  if (!container || container.scrollWidth <= container.clientWidth) return;

  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  const maxScrollLeft = container.scrollWidth - container.clientWidth;
  const nextScrollLeft = Math.min(maxScrollLeft, Math.max(0, container.scrollLeft + delta));
  if (nextScrollLeft === container.scrollLeft) return;

  event.preventDefault();
  container.scrollLeft = nextScrollLeft;
}

function getRuleFilename(rule: AgentRule) {
  switch (rule.ruleType) {
    case "agents_md":
      return "AGENTS.md";
    case "cursorrules":
      return ".cursorrules";
    case "windsurfrules":
      return ".windsurfrules";
    case "claude_md":
      return "CLAUDE.md";
    default:
      return `${rule.title.replace(/[\\/\\?%*:|"<>]/g, "-") || "rule"}.md`;
  }
}
</script>

<template>
  <section class="library-page rules-page">
    <div class="library-surface">
      <!-- 顶部工作区工具栏 -->
      <header class="library-header">
        <div class="library-header-title">
          <div class="library-header-icon">
            <AgentRulesIcon :size="20" />
          </div>
          <div>
            <h2>{{ t("agentRules.title") }}</h2>
            <p>{{ t("agentRules.desc") }}</p>
          </div>
        </div>

        <div class="library-header-actions">
          <button type="button" class="library-button primary" @click="openCreate">
            <Plus :size="15" />
            <span>{{ t("agentRules.newRule") }}</span>
          </button>
        </div>
      </header>

      <!-- 双栏主体 -->
      <p v-if="errorMsg" class="library-error" role="alert">{{ errorMsg }}</p>

      <div class="library-split" :class="{ 'has-detail': selectedRule || isEditing }">
        <!-- 左侧边栏：检索与规则列表 -->
        <aside class="library-sidebar">
          <div class="library-filter-panel">
            <div class="library-search-input-wrap">
              <Search :size="14" />
              <input v-model="searchInput" type="text" :placeholder="t('agentRules.searchPlaceholder')" />
            </div>

            <select v-model="selectedRuleType" class="library-filter-select" :aria-label="t('agentRules.ruleType')">
              <option value="all">{{ t("agentRules.types.all") }}</option>
              <option value="agents_md">{{ t("agentRules.types.agents_md") }}</option>
              <option value="cursorrules">{{ t("agentRules.types.cursorrules") }}</option>
              <option value="windsurfrules">{{ t("agentRules.types.windsurfrules") }}</option>
              <option value="claude_md">{{ t("agentRules.types.claude_md") }}</option>
              <option value="prompt">{{ t("agentRules.types.prompt") }}</option>
              <option value="custom">{{ t("agentRules.types.custom") }}</option>
            </select>

            <div class="library-chips-scroll" @wheel="handleChipsWheel">
              <button
                v-for="cat in ['all', 'general', 'frontend', 'backend', 'fullstack', 'devops'] as const"
                :key="cat"
                type="button"
                class="library-chip"
                :class="{ active: selectedCategory === cat }"
                @click="selectedCategory = cat"
              >
                {{ t(`agentRules.categories.${cat}`) }}
              </button>
            </div>
          </div>

          <div class="library-list">
            <div v-if="loading && rules.length === 0" class="library-empty-workspace">
              <p>{{ t("auth.checkingStatus") }}</p>
            </div>

            <div v-else-if="rules.length === 0" class="library-empty-workspace">
              <AgentRulesIcon :size="36" class="empty-icon" />
              <p>{{ t("agentRules.emptyHint") }}</p>
            </div>

            <article
              v-for="rule in rules"
              v-else
              :key="rule.id"
              class="library-item-card"
              :class="{ selected: selectedId === rule.id }"
              @click="selectRule(rule)"
            >
              <div class="library-item-row-top">
                <span class="library-item-title">{{ rule.title }}</span>
                <div class="library-item-tags">
                  <span class="library-tag-pill blue">
                    {{
                      rule.ruleType === "agents_md"
                        ? "AGENTS.md"
                        : rule.ruleType === "cursorrules"
                          ? ".cursorrules"
                          : rule.ruleType === "windsurfrules"
                            ? ".windsurfrules"
                            : rule.ruleType === "claude_md"
                              ? "CLAUDE.md"
                              : rule.ruleType === "prompt"
                                ? "Prompt"
                                : "Custom"
                    }}
                  </span>
                  <span class="library-tag-pill">{{
                    t(`agentRules.categories.${rule.category}`) || rule.category
                  }}</span>
                </div>
              </div>
              <div class="library-item-desc">
                {{ rule.description || rule.content.slice(0, 80).trim() || "（无描述）" }}
              </div>
              <div class="library-item-footer">
                <span>{{ getRuleFilename(rule) }}</span>
                <span v-if="rule.tags && rule.tags.length">#{{ rule.tags.join(" #") }}</span>
              </div>
            </article>
          </div>
        </aside>

        <!-- 右侧工作区：表单/详情/空状态 -->
        <main class="library-detail" :aria-label="t('resourceLibrary.detail')">
          <button
            v-if="selectedRule || isEditing"
            type="button"
            class="library-button detail-back"
            @click="closeDetail"
          >
            {{ t("resourceLibrary.back") }}
          </button>

          <!-- 状态 1: 编辑/新建表单 -->
          <AgentRuleForm
            v-if="isEditing"
            :initial-data="editingRule"
            :saving="isSaving"
            @close="closeEditor"
            @save="handleSaveRule"
          />

          <!-- 状态 2: 查看规则详情 -->
          <div v-else-if="selectedRule" class="rule-detail-container">
            <div class="rule-detail-header-row">
              <div class="rule-detail-title-group">
                <h2>{{ selectedRule.title }}</h2>
                <div class="rule-detail-meta">
                  <span class="library-tag-pill blue">{{ getRuleFilename(selectedRule) }}</span>
                  <span class="library-tag-pill">{{
                    t(`agentRules.categories.${selectedRule.category}`) || selectedRule.category
                  }}</span>
                  <span class="char-count">{{ selectedRule.content.length }} 字符</span>
                </div>
              </div>

              <div class="library-actions">
                <button type="button" class="library-button" @click="copyRuleContent(selectedRule)">
                  <Check v-if="copiedRuleId === selectedRule.id" :size="14" style="color: var(--accent-primary)" />
                  <Copy v-else :size="14" />
                  <span>{{
                    copiedRuleId === selectedRule.id ? t("resourceLibrary.copied") : t("agentRules.copyContent")
                  }}</span>
                </button>
                <button type="button" class="library-button" @click="downloadRuleFile(selectedRule)">
                  <Download :size="14" />
                  <span>{{ t("agentRules.downloadFile") }}</span>
                </button>
                <button type="button" class="library-button" @click="openEditor(selectedRule)">
                  <Edit3 :size="14" />
                  <span>{{ t("common.edit") }}</span>
                </button>
                <button type="button" class="library-button danger" @click="handleDeleteRule(selectedRule)">
                  <Trash2 :size="14" />
                </button>
              </div>
            </div>

            <p v-if="selectedRule.description" class="rule-detail-desc">
              {{ selectedRule.description }}
            </p>

            <div v-if="selectedRule.tags && selectedRule.tags.length" class="rule-detail-tags">
              <span v-for="tag in selectedRule.tags" :key="tag" class="library-tag-pill">#{{ tag }}</span>
            </div>

            <!-- macOS 风格代码窗口 -->
            <div class="code-window">
              <div class="code-window-header">
                <div class="code-window-dots">
                  <span class="red"></span>
                  <span class="yellow"></span>
                  <span class="green"></span>
                </div>
                <span class="code-window-filename">{{ getRuleFilename(selectedRule) }}</span>
              </div>
              <pre class="code-window-content"><code>{{ selectedRule.content }}</code></pre>
            </div>
          </div>

          <!-- 状态 3: 未选中项 Empty State -->
          <div v-else class="library-empty-workspace">
            <div class="library-empty-glow-icon">
              <AgentRulesIcon :size="32" />
            </div>
            <h3>{{ t("resourceLibrary.selectRule") }}</h3>
            <p>{{ t("resourceLibrary.selectRuleDesc") }}</p>
            <button type="button" class="library-button primary" @click="openCreate">
              <Plus :size="15" />
              <span>{{ t("agentRules.newRule") }}</span>
            </button>
          </div>
        </main>
      </div>
    </div>
  </section>
</template>

<style scoped>
.rule-detail-container {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
}

.rule-detail-header-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
}

.rule-detail-title-group h2 {
  margin: 0 0 6px;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: -0.01em;
}

.rule-detail-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}

.char-count {
  font-size: 12px;
  color: var(--text-tertiary);
}

.rule-detail-desc {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.rule-detail-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
