<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Eye, EyeOff, Plus, Trash2, X } from "@lucide/vue";
import { useNativeDialog } from "../../composables/useNativeDialog";
import type { VaultCredentialType, VaultItemDetail } from "../../types";

const props = defineProps<{
  initialData?: VaultItemDetail | null;
  saving?: boolean;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "save", payload: any, id?: string): void;
  (e: "dirty-change", dirty: boolean): void;
}>();

const { t } = useI18n();
const formBaseId = useId();
const addFieldTitleId = useId();
const addFieldDialogRef = ref<HTMLDialogElement | null>(null);

const serviceName = ref("");
const title = ref("");
const category = ref("ai_provider");
const credentialType = ref<VaultCredentialType>("custom");
const iconUrl = ref("");
const tagsInput = ref("");

// 凭据密文字段
const apiKey = ref("");
const secretId = ref("");
const secretKey = ref("");
const username = ref("");
const password = ref("");
const websiteUrl = ref("");
const customFields = ref<Array<{ key: string; value: string; type: "text" | "password" }>>([]);
const notes = ref("");

// 密文输入框显隐状态
const showApiKey = ref(false);
const showSecretKey = ref(false);
const showPassword = ref(false);
const cfVisibility = ref<Record<number, boolean>>({});

// 添加字段弹窗状态
const showAddFieldModal = ref(false);
const newFieldType = ref<"text" | "password">("password");
const newFieldLabel = ref("");
const fieldLabelInput = ref<HTMLInputElement | null>(null);

// 记录初始表单快照，用于判断是否产生未保存修改
const initialSnapshot = ref("");

function buildSnapshot() {
  return JSON.stringify({
    serviceName: serviceName.value,
    title: title.value,
    category: category.value,
    credentialType: credentialType.value,
    iconUrl: iconUrl.value,
    tagsInput: tagsInput.value,
    apiKey: apiKey.value,
    secretId: secretId.value,
    secretKey: secretKey.value,
    username: username.value,
    password: password.value,
    websiteUrl: websiteUrl.value,
    customFields: customFields.value,
    notes: notes.value
  });
}

const isDirty = computed(() => buildSnapshot() !== initialSnapshot.value);

watch(
  isDirty,
  (dirty) => {
    emit("dirty-change", dirty);
  },
  { immediate: true }
);

watch(
  () => props.initialData,
  (val) => {
    if (val) {
      serviceName.value = val.serviceName || "";
      title.value = val.title || "";
      category.value = val.category || "ai_provider";
      credentialType.value = val.credentialType || "custom";
      iconUrl.value = val.iconUrl || "";
      tagsInput.value = (val.tags || []).join(", ");

      const p = val.payload || {};
      apiKey.value = p.apiKey || "";
      secretId.value = p.secretId || "";
      secretKey.value = p.secretKey || "";
      username.value = p.username || "";
      password.value = p.password || "";
      websiteUrl.value = p.websiteUrl || "";
      customFields.value = p.customFields
        ? p.customFields.map((cf: any) => ({
            key: cf.key || "",
            value: cf.value || "",
            type: cf.type || "password"
          }))
        : [];
      notes.value = p.notes || "";
      showApiKey.value = false;
      showSecretKey.value = false;
      showPassword.value = false;
      cfVisibility.value = {};
    } else {
      resetForm();
    }
    initialSnapshot.value = buildSnapshot();
    emit("dirty-change", false);
  },
  { immediate: true }
);

function resetForm() {
  serviceName.value = "";
  title.value = "";
  category.value = "ai_provider";
  credentialType.value = "custom";
  iconUrl.value = "";
  tagsInput.value = "";
  apiKey.value = "";
  secretId.value = "";
  secretKey.value = "";
  username.value = "";
  password.value = "";
  websiteUrl.value = "";
  customFields.value = [];
  notes.value = "";
  showApiKey.value = false;
  showSecretKey.value = false;
  showPassword.value = false;
  cfVisibility.value = {};
}

function openAddFieldModal() {
  newFieldType.value = "password";
  newFieldLabel.value = "";
  showAddFieldModal.value = true;
  nextTick(() => {
    fieldLabelInput.value?.focus();
  });
}

function closeAddFieldModal() {
  showAddFieldModal.value = false;
}

const { closedByAttr: addFieldClosedBy } = useNativeDialog(
  addFieldDialogRef,
  () => showAddFieldModal.value,
  closeAddFieldModal
);

function confirmAddField() {
  if (!newFieldLabel.value.trim()) return;
  customFields.value.push({
    key: newFieldLabel.value.trim(),
    value: "",
    type: newFieldType.value
  });
  showAddFieldModal.value = false;
}

function toggleCfVisibility(idx: number) {
  cfVisibility.value[idx] = !cfVisibility.value[idx];
}

function removeCustomField(index: number) {
  customFields.value.splice(index, 1);
  delete cfVisibility.value[index];
}

function handleSave() {
  if (!serviceName.value.trim()) return;

  const tags = tagsInput.value
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter(Boolean);

  const payload: any = {
    apiKey: apiKey.value || undefined,
    secretId: secretId.value || undefined,
    secretKey: secretKey.value || undefined,
    username: username.value || undefined,
    password: password.value || undefined,
    websiteUrl: websiteUrl.value || undefined,
    customFields: customFields.value
      .filter((cf) => cf.key.trim())
      .map((cf) => ({
        key: cf.key.trim(),
        value: cf.value,
        type: cf.type || "password"
      })),
    notes: notes.value || undefined
  };

  const itemData = {
    serviceName: serviceName.value.trim(),
    title: title.value.trim() || serviceName.value.trim(),
    category: category.value,
    credentialType: credentialType.value,
    iconUrl: iconUrl.value.trim(),
    tags,
    payload
  };

  emit("save", itemData, props.initialData?.id);
}
</script>

<template>
  <div class="vault-editor-wrap">
    <form class="vault-editor-card" @submit.prevent="handleSave">
      <header class="vault-editor-header">
        <div>
          <h3>{{ initialData ? t("vault.editItem") : t("vault.newItem") }}</h3>
        </div>
        <button
          type="button"
          class="btn-close"
          :aria-label="t('common.close')"
          :disabled="saving"
          @click="$emit('close')"
        >
          <X :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="vault-editor-body">
        <div class="vault-form-grid">
          <div class="vault-form-field">
            <label :for="`${formBaseId}-service`">
              {{ t("vault.serviceName") }} <span class="required-star" aria-hidden="true">*</span>
            </label>
            <input
              :id="`${formBaseId}-service`"
              v-model="serviceName"
              type="text"
              :placeholder="t('vault.serviceNamePlaceholder')"
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
              required
            />
          </div>

          <div class="vault-form-field">
            <label :for="`${formBaseId}-title`">{{ t("vault.itemTitle") }}</label>
            <input
              :id="`${formBaseId}-title`"
              v-model="title"
              type="text"
              :placeholder="t('vault.itemTitlePlaceholder')"
            />
          </div>
        </div>

        <div class="vault-form-grid">
          <div class="vault-form-field">
            <label :for="`${formBaseId}-category`">{{ t("vault.category") }}</label>
            <select :id="`${formBaseId}-category`" v-model="category">
              <option value="ai_provider">{{ t("vault.categories.ai_provider") }}</option>
              <option value="cloud_service">{{ t("vault.categories.cloud_service") }}</option>
              <option value="account_login">{{ t("vault.categories.account_login") }}</option>
              <option value="custom">{{ t("vault.categories.custom") }}</option>
            </select>
          </div>
          <div class="vault-form-field">
            <label :for="`${formBaseId}-type`">{{ t("vault.credentialType") }}</label>
            <select :id="`${formBaseId}-type`" v-model="credentialType">
              <option value="api_key">{{ t("vault.types.api_key") }}</option>
              <option value="secret_pair">{{ t("vault.types.secret_pair") }}</option>
              <option value="user_password">{{ t("vault.types.user_password") }}</option>
              <option value="custom">{{ t("vault.types.custom") }}</option>
            </select>
          </div>
        </div>

        <!-- 按凭据类型展示对应的主要密文字段 -->
        <div v-if="credentialType === 'api_key'" class="vault-form-field">
          <label :for="`${formBaseId}-apikey`">{{ t("vault.apiKey") }}</label>
          <div class="vault-secret-input-wrap">
            <input
              :id="`${formBaseId}-apikey`"
              v-model="apiKey"
              :type="showApiKey ? 'text' : 'password'"
              :placeholder="t('vault.apiKeyPlaceholder')"
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
            />
            <button
              type="button"
              class="vault-eye-btn"
              :aria-pressed="showApiKey"
              :aria-label="showApiKey ? t('auth.hidePassword') : t('auth.showPassword')"
              @click="showApiKey = !showApiKey"
            >
              <EyeOff v-if="showApiKey" :size="15" aria-hidden="true" />
              <Eye v-else :size="15" aria-hidden="true" />
            </button>
          </div>
        </div>

        <template v-else-if="credentialType === 'secret_pair'">
          <div class="vault-form-field">
            <label :for="`${formBaseId}-secret-id`">{{ t("vault.secretId") }}</label>
            <input
              :id="`${formBaseId}-secret-id`"
              v-model="secretId"
              type="text"
              placeholder="AKIA..."
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
            />
          </div>
          <div class="vault-form-field">
            <label :for="`${formBaseId}-secret-key`">{{ t("vault.secretKey") }}</label>
            <div class="vault-secret-input-wrap">
              <input
                :id="`${formBaseId}-secret-key`"
                v-model="secretKey"
                :type="showSecretKey ? 'text' : 'password'"
                placeholder="..."
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
              />
              <button
                type="button"
                class="vault-eye-btn"
                :aria-pressed="showSecretKey"
                :aria-label="showSecretKey ? t('auth.hidePassword') : t('auth.showPassword')"
                @click="showSecretKey = !showSecretKey"
              >
                <EyeOff v-if="showSecretKey" :size="15" aria-hidden="true" />
                <Eye v-else :size="15" aria-hidden="true" />
              </button>
            </div>
          </div>
        </template>

        <template v-else-if="credentialType === 'user_password'">
          <div class="vault-form-grid">
            <div class="vault-form-field">
              <label :for="`${formBaseId}-username`">{{ t("vault.username") }}</label>
              <input
                :id="`${formBaseId}-username`"
                v-model="username"
                type="text"
                placeholder="admin@example.com"
                autocomplete="username"
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
              />
            </div>
            <div class="vault-form-field">
              <label :for="`${formBaseId}-password`">{{ t("vault.password") }}</label>
              <div class="vault-secret-input-wrap">
                <input
                  :id="`${formBaseId}-password`"
                  v-model="password"
                  :type="showPassword ? 'text' : 'password'"
                  placeholder="••••••••"
                  autocomplete="new-password"
                />
                <button
                  type="button"
                  class="vault-eye-btn"
                  :aria-pressed="showPassword"
                  :aria-label="showPassword ? t('auth.hidePassword') : t('auth.showPassword')"
                  @click="showPassword = !showPassword"
                >
                  <EyeOff v-if="showPassword" :size="15" aria-hidden="true" />
                  <Eye v-else :size="15" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
          <div class="vault-form-field">
            <label :for="`${formBaseId}-url`">{{ t("vault.websiteUrl") }}</label>
            <input
              :id="`${formBaseId}-url`"
              v-model="websiteUrl"
              type="url"
              placeholder="https://example.com/login"
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
            />
          </div>
        </template>

        <!-- 自定义字段区块 -->
        <div class="custom-fields-section">
          <div class="section-title">
            <span>{{ t("vault.customFields") }}</span>
            <button type="button" class="add-field-btn" @click="openAddFieldModal">
              <Plus :size="14" aria-hidden="true" />
              <span>{{ t("vault.addCustomField") }}</span>
            </button>
          </div>

          <div v-for="(cf, idx) in customFields" :key="idx" class="custom-field-row">
            <input
              v-model="cf.key"
              type="text"
              :aria-label="t('vault.fieldName')"
              :placeholder="t('vault.fieldName')"
              class="cf-name-input"
              autocorrect="off"
              autocapitalize="none"
              spellcheck="false"
            />
            <div class="vault-secret-input-wrap cf-value-wrap">
              <input
                v-model="cf.value"
                :aria-label="cf.key || t('vault.fieldValue')"
                :type="cf.type === 'password' && !cfVisibility[idx] ? 'password' : 'text'"
                :placeholder="t('vault.fieldValue')"
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
              />
              <button
                v-if="cf.type === 'password'"
                type="button"
                class="vault-eye-btn"
                :aria-pressed="Boolean(cfVisibility[idx])"
                :aria-label="cfVisibility[idx] ? t('auth.hidePassword') : t('auth.showPassword')"
                @click="toggleCfVisibility(idx)"
              >
                <EyeOff v-if="cfVisibility[idx]" :size="14" aria-hidden="true" />
                <Eye v-else :size="14" aria-hidden="true" />
              </button>
            </div>
            <button
              type="button"
              class="remove-field-btn"
              :aria-label="t('common.delete')"
              :title="t('common.delete')"
              @click="removeCustomField(idx)"
            >
              <Trash2 :size="14" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div class="vault-form-field">
          <label :for="`${formBaseId}-tags`">{{ t("vault.tags") }}</label>
          <input
            :id="`${formBaseId}-tags`"
            v-model="tagsInput"
            type="text"
            placeholder="ai, prod"
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
          />
        </div>

        <div class="vault-form-field">
          <label :for="`${formBaseId}-notes`">{{ t("vault.notes") }}</label>
          <textarea
            :id="`${formBaseId}-notes`"
            v-model="notes"
            rows="3"
            :placeholder="t('vault.notesPlaceholder')"
          ></textarea>
        </div>
      </div>

      <footer class="vault-editor-footer">
        <button type="button" class="btn-secondary" :disabled="saving" @click="$emit('close')">
          {{ t("common.cancel") }}
        </button>
        <button type="submit" class="btn-primary" :disabled="saving">
          {{ t("common.save") }}
        </button>
      </footer>
    </form>
  </div>

  <!-- 添加自定义字段原生模态弹窗：复用全局 .modal-card 设计规范 -->
  <dialog ref="addFieldDialogRef" class="native-modal" :aria-labelledby="addFieldTitleId" :closedby="addFieldClosedBy">
    <form v-if="showAddFieldModal" class="modal-card add-field-modal" @submit.prevent="confirmAddField">
      <header class="modal-header">
        <h3 :id="addFieldTitleId">{{ t("vault.addFieldTitle") }}</h3>
        <button type="button" class="btn-close" :aria-label="t('common.close')" @click="closeAddFieldModal">
          <X :size="18" aria-hidden="true" />
        </button>
      </header>

      <div class="modal-body add-field-modal-body">
        <div class="vault-form-field">
          <label :for="`${formBaseId}-new-field-type`">{{ t("vault.fieldType") }}</label>
          <select :id="`${formBaseId}-new-field-type`" v-model="newFieldType">
            <option value="text">{{ t("vault.fieldTypeText") }}</option>
            <option value="password">{{ t("vault.fieldTypePassword") }}</option>
          </select>
          <p class="field-hint">
            {{ newFieldType === "text" ? t("vault.fieldTypeTextHint") : t("vault.fieldTypePasswordHint") }}
          </p>
        </div>

        <div class="vault-form-field">
          <label :for="`${formBaseId}-new-field-label`">
            {{ t("vault.fieldLabel") }} <span class="required-star" aria-hidden="true">*</span>
          </label>
          <input
            :id="`${formBaseId}-new-field-label`"
            ref="fieldLabelInput"
            v-model="newFieldLabel"
            type="text"
            :placeholder="t('vault.fieldLabelPlaceholder')"
            required
          />
        </div>
      </div>

      <footer class="modal-footer">
        <button type="button" class="btn-secondary" @click="closeAddFieldModal">
          {{ t("common.cancel") }}
        </button>
        <button type="submit" class="btn-primary" :disabled="!newFieldLabel.trim()">
          {{ t("vault.add") }}
        </button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.vault-editor-wrap {
  container-type: inline-size;
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
}

.vault-editor-card {
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  padding: 24px 28px;
  display: flex;
  flex-direction: column;
  width: 100%;
}

:root.light-theme .vault-editor-card {
  background: #ffffff;
  border-color: rgba(0, 0, 0, 0.08);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.04);
}

.vault-editor-header {
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.vault-editor-header h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--text-primary);
}

.vault-editor-body {
  padding: 20px 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.vault-form-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}

@container (min-width: 560px) {
  .vault-form-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.vault-form-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.vault-form-field label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-secondary);
}

.vault-form-field input,
.vault-form-field select,
.vault-form-field textarea,
.custom-field-row input {
  width: 100%;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  padding: 9px 12px;
  color: var(--text-primary);
  font: inherit;
  font-size: 13.5px;
  transition:
    border-color var(--transition-fast),
    box-shadow var(--transition-fast);
}

:root.light-theme .vault-form-field input,
:root.light-theme .vault-form-field select,
:root.light-theme .vault-form-field textarea,
:root.light-theme .custom-field-row input {
  background: rgba(0, 0, 0, 0.03);
}

.vault-form-field select option {
  background: var(--bg-panel);
  color: var(--text-primary);
}

.vault-form-field input:focus,
.vault-form-field select:focus,
.vault-form-field textarea:focus,
.custom-field-row input:focus {
  border-color: var(--accent-primary);
  box-shadow: 0 0 0 3px var(--accent-glow);
  outline: none;
}

.vault-form-field textarea {
  resize: vertical;
  min-height: 82px;
}

.vault-secret-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.vault-secret-input-wrap input {
  padding-right: 36px;
}

.vault-eye-btn {
  position: absolute;
  right: 6px;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition:
    color var(--transition-fast),
    background var(--transition-fast);
}

.vault-eye-btn:hover {
  background: var(--bg-surface-hover);
  color: var(--text-primary);
}

.custom-fields-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.015);
}

:root.light-theme .custom-fields-section {
  background: rgba(0, 0, 0, 0.015);
}

.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.add-field-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid rgba(10, 132, 255, 0.28);
  border-radius: 7px;
  padding: 4px 10px;
  background: rgba(10, 132, 255, 0.1);
  color: var(--accent-primary);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.add-field-btn:hover {
  background: rgba(10, 132, 255, 0.18);
  border-color: var(--accent-primary);
}

.custom-field-row {
  display: grid;
  grid-template-columns: minmax(110px, 1fr) minmax(0, 2fr) auto;
  align-items: center;
  gap: 8px;
}

.remove-field-btn {
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  transition: all var(--transition-fast);
}

.remove-field-btn:hover {
  color: var(--danger);
  background: var(--danger-bg);
}

.vault-editor-footer {
  padding-top: 16px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.required-star {
  color: var(--danger);
}

.add-field-modal {
  width: min(440px, calc(100vw - 48px));
  max-width: 440px;
}

.add-field-modal-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.field-hint {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
}
</style>
