<script setup lang="ts">
import { nextTick, ref, useId, watch } from "vue";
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
}>();

const { t } = useI18n();
const addFieldTitleId = useId();
const addFieldDialogRef = ref<HTMLDialogElement | null>(null);

const serviceName = ref("");
const title = ref("");
const category = ref("ai_provider");
const credentialType = ref<VaultCredentialType>("api_key");
const iconUrl = ref("");
const tagsInput = ref("");

// Payload fields
const apiKey = ref("");
const secretId = ref("");
const secretKey = ref("");
const username = ref("");
const password = ref("");
const websiteUrl = ref("");
const customFields = ref<Array<{ key: string; value: string; type: "text" | "password" }>>([]);
const notes = ref("");

// Add Field Modal State
const showAddFieldModal = ref(false);
const newFieldType = ref<"text" | "password">("password");
const newFieldLabel = ref("");
const fieldLabelInput = ref<HTMLInputElement | null>(null);
const cfVisibility = ref<Record<number, boolean>>({});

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
    } else {
      resetForm();
    }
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
  <div class="library-editor">
    <div class="editor-card">
      <div class="modal-header">
        <h3>{{ initialData ? t("vault.editItem") : t("vault.newItem") }}</h3>
        <button class="close-btn" :aria-label="t('common.cancel')" :disabled="saving" @click="$emit('close')">
          <X :size="18" />
        </button>
      </div>

      <div class="modal-body">
        <div class="form-row gap-2">
          <div class="form-group flex-1">
            <label>{{ t("vault.serviceName") }} *</label>
            <input v-model="serviceName" type="text" :placeholder="t('vault.serviceNamePlaceholder')" required />
          </div>
        </div>

        <div class="form-row gap-2">
          <div class="form-group flex-1">
            <label>{{ t("vault.category") }}</label>
            <select v-model="category">
              <option value="ai_provider">{{ t("vault.categories.ai_provider") }}</option>
              <option value="cloud_service">{{ t("vault.categories.cloud_service") }}</option>
              <option value="account_login">{{ t("vault.categories.account_login") }}</option>
              <option value="custom">{{ t("vault.categories.custom") }}</option>
            </select>
          </div>
          <div class="form-group flex-1">
            <label>{{ t("vault.credentialType") }}</label>
            <select v-model="credentialType">
              <option value="api_key">{{ t("vault.types.api_key") }}</option>
              <option value="secret_pair">{{ t("vault.types.secret_pair") }}</option>
              <option value="user_password">{{ t("vault.types.user_password") }}</option>
              <option value="custom">{{ t("vault.types.custom") }}</option>
            </select>
          </div>
        </div>

        <!-- Dynamic Inputs based on type -->
        <div v-if="credentialType === 'api_key'" class="form-group">
          <label>{{ t("vault.apiKey") }}</label>
          <input v-model="apiKey" type="password" :placeholder="t('vault.apiKeyPlaceholder')" />
        </div>

        <template v-else-if="credentialType === 'secret_pair'">
          <div class="form-group">
            <label>{{ t("vault.secretId") }}</label>
            <input v-model="secretId" type="text" placeholder="AKIA..." />
          </div>
          <div class="form-group">
            <label>{{ t("vault.secretKey") }}</label>
            <input v-model="secretKey" type="password" placeholder="..." />
          </div>
        </template>

        <template v-else-if="credentialType === 'user_password'">
          <div class="form-group">
            <label>{{ t("vault.username") }}</label>
            <input v-model="username" type="text" placeholder="admin@example.com" />
          </div>
          <div class="form-group">
            <label>{{ t("vault.password") }}</label>
            <input v-model="password" type="password" placeholder="••••••••" />
          </div>
          <div class="form-group">
            <label>{{ t("vault.websiteUrl") }}</label>
            <input v-model="websiteUrl" type="url" placeholder="https://example.com/login" />
          </div>
        </template>

        <!-- Custom Fields & Notes -->
        <div class="custom-fields-section">
          <div class="section-title">
            <span>{{ t("vault.customFields") }}</span>
            <button type="button" class="add-field-btn" @click.stop.prevent="openAddFieldModal">
              <Plus :size="14" />
              <span>{{ t("vault.addCustomField") }}</span>
            </button>
          </div>

          <div v-for="(cf, idx) in customFields" :key="idx" class="custom-field-row">
            <input v-model="cf.key" type="text" :placeholder="t('vault.fieldName')" class="flex-1" />
            <div class="custom-val-wrapper flex-2">
              <input
                v-model="cf.value"
                :type="cf.type === 'password' && !cfVisibility[idx] ? 'password' : 'text'"
                :placeholder="t('vault.fieldValue')"
              />
              <button
                v-if="cf.type === 'password'"
                type="button"
                class="eye-btn"
                :title="cfVisibility[idx] ? t('auth.hidePassword') : t('auth.showPassword')"
                @click="toggleCfVisibility(idx)"
              >
                <EyeOff v-if="cfVisibility[idx]" :size="14" />
                <Eye v-else :size="14" />
              </button>
            </div>
            <button class="remove-field-btn" @click="removeCustomField(idx)">
              <Trash2 :size="14" />
            </button>
          </div>
        </div>

        <div class="form-group">
          <label>{{ t("vault.notes") }}</label>
          <textarea v-model="notes" rows="3" :placeholder="t('vault.notesPlaceholder')"></textarea>
        </div>
      </div>

      <div class="modal-footer">
        <button class="btn-secondary" @click="$emit('close')">
          {{ t("common.cancel") }}
        </button>
        <button class="btn-primary" :disabled="saving" @click="handleSave">
          {{ t("common.save") }}
        </button>
      </div>
    </div>
  </div>

  <!-- 添加字段 原生模态弹窗 -->
  <dialog ref="addFieldDialogRef" class="native-modal" :aria-labelledby="addFieldTitleId" :closedby="addFieldClosedBy">
    <div v-if="showAddFieldModal" class="add-field-modal-card">
      <div class="add-field-header">
        <h4 :id="addFieldTitleId">{{ t("vault.addFieldTitle") }}</h4>
        <button type="button" class="close-btn" :aria-label="t('common.close')" @click="closeAddFieldModal">
          <X :size="18" aria-hidden="true" />
        </button>
      </div>

      <div class="add-field-body">
        <div class="form-group">
          <label>{{ t("vault.fieldType") }}</label>
          <select v-model="newFieldType">
            <option value="text">{{ t("vault.fieldTypeText") }}</option>
            <option value="password">{{ t("vault.fieldTypePassword") }}</option>
          </select>
          <div class="field-hint">
            {{ newFieldType === "text" ? t("vault.fieldTypeTextHint") : t("vault.fieldTypePasswordHint") }}
          </div>
        </div>

        <div class="form-group">
          <label>{{ t("vault.fieldLabel") }} <span class="required-star">*</span></label>
          <input
            ref="fieldLabelInput"
            v-model="newFieldLabel"
            type="text"
            :placeholder="t('vault.fieldLabelPlaceholder')"
            @keyup.enter="confirmAddField"
          />
        </div>
      </div>

      <div class="add-field-footer">
        <button type="button" class="btn-primary-sm" :disabled="!newFieldLabel.trim()" @click="confirmAddField">
          {{ t("vault.add") }}
        </button>
        <button type="button" class="btn-secondary-sm" @click="closeAddFieldModal">
          {{ t("common.cancel") }}
        </button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.library-editor {
  min-width: 0;
  width: 100%;
}
.editor-card {
  color: var(--text-primary);
  background: transparent;
  display: flex;
  flex-direction: column;
  width: 100%;
}
.modal-header {
  padding: 0 0 16px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: transparent;
}

:root.light-theme .modal-header {
  border-bottom-color: rgba(0, 0, 0, 0.08);
  background: transparent;
}

.modal-header h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: inherit;
}

.close-btn {
  border: none;
  background: transparent;
  color: #9ca3af;
  cursor: pointer;
  padding: 4px;
  border-radius: 6px;
}

.close-btn:hover {
  background-color: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}

:root.light-theme .close-btn:hover {
  background-color: rgba(0, 0, 0, 0.05);
  color: #111827;
}

.modal-body {
  padding: 20px 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.form-row {
  display: flex;
}

.gap-2 {
  gap: 12px;
}

.flex-1 {
  flex: 1;
}

.flex-2 {
  flex: 2;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-group label {
  font-size: 13px;
  font-weight: 500;
  color: #9ca3af;
}

:root.light-theme .form-group label {
  color: #4b5563;
}

.form-group input,
.form-group select,
.form-group textarea {
  background-color: #242426;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  padding: 8px 12px;
  color: #ffffff;
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s ease;
}

:root.light-theme .form-group input,
:root.light-theme .form-group select,
:root.light-theme .form-group textarea {
  background-color: #f3f4f6;
  border-color: rgba(0, 0, 0, 0.1);
  color: #111827;
}

.form-group input:focus,
.form-group select:focus,
.form-group textarea:focus {
  border-color: #3b82f6;
}

.custom-fields-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 4px;
}

.section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  color: inherit;
}

.add-field-btn {
  display: flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  color: #3b82f6;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.custom-field-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.custom-field-row input {
  background-color: #242426;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  padding: 6px 10px;
  color: #ffffff;
  font-size: 13px;
  outline: none;
}

:root.light-theme .custom-field-row input {
  background-color: #f3f4f6;
  border-color: rgba(0, 0, 0, 0.1);
  color: #111827;
}

.remove-field-btn {
  border: none;
  background: transparent;
  color: #9ca3af;
  cursor: pointer;
  padding: 6px;
  border-radius: 6px;
}

.remove-field-btn:hover {
  color: #ef4444;
  background-color: rgba(239, 68, 68, 0.1);
}

.modal-footer {
  padding: 16px 0 0;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  background: transparent;
}

:root.light-theme .modal-footer {
  border-top-color: rgba(0, 0, 0, 0.08);
  background: transparent;
}

.btn-primary {
  background-color: var(--accent-primary);
  color: #ffffff;
  border: none;
  padding: 8px 20px;
  border-radius: var(--radius-sm);
  font-weight: 500;
  font-size: 13.5px;
  cursor: pointer;
  box-shadow: 0 2px 10px var(--accent-glow);
  transition: all var(--transition-fast);
}

.btn-primary:hover {
  filter: brightness(1.1);
}

.btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-secondary {
  background-color: var(--bg-surface);
  color: var(--text-secondary);
  border: 1px solid var(--border-subtle);
  padding: 8px 18px;
  border-radius: var(--radius-sm);
  font-size: 13.5px;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.btn-secondary:hover {
  background-color: var(--bg-surface-hover);
  color: var(--text-primary);
}

:root.light-theme .btn-secondary {
  background-color: #f3f4f6;
  color: #4b5563;
  border-color: rgba(0, 0, 0, 0.1);
}

/* Custom Field Row Wrapper & Eye button */
.custom-val-wrapper {
  position: relative;
  display: flex;
  align-items: center;
}

.custom-val-wrapper input {
  width: 100%;
  padding-right: 32px;
}

.eye-btn {
  position: absolute;
  right: 6px;
  background: transparent;
  border: none;
  color: #9ca3af;
  cursor: pointer;
  padding: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
}

.eye-btn:hover {
  color: #ffffff;
}

:root.light-theme .eye-btn:hover {
  color: #111827;
}

/* Add Field Modal */
.add-field-modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 20000;
  background-color: rgba(0, 0, 0, 0.65);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

:root.light-theme .add-field-modal-overlay {
  background-color: rgba(0, 0, 0, 0.4);
}

.add-field-modal-card {
  background-color: #1c1c1e;
  color: #f3f4f6;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 16px;
  width: 100%;
  max-width: 440px;
  display: flex;
  flex-direction: column;
  box-shadow: 0 20px 40px -5px rgba(0, 0, 0, 0.5);
  overflow: hidden;
  animation: modalPopIn 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes modalPopIn {
  from {
    opacity: 0;
    transform: scale(0.95);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

:root.light-theme .add-field-modal-card {
  background-color: #ffffff;
  color: #111827;
  border: 1px solid rgba(0, 0, 0, 0.08);
  box-shadow: 0 20px 40px -10px rgba(0, 0, 0, 0.15);
}

.add-field-header {
  padding: 16px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

:root.light-theme .add-field-header {
  border-bottom-color: rgba(0, 0, 0, 0.06);
}

.add-field-header h4 {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
}

.add-field-body {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.field-hint {
  font-size: 12px;
  color: #9ca3af;
  margin-top: 4px;
}

:root.light-theme .field-hint {
  color: #6b7280;
}

.required-star {
  color: #ef4444;
}

.add-field-footer {
  padding: 16px 20px;
  display: flex;
  gap: 10px;
  justify-content: flex-start;
}

.btn-primary-sm {
  background-color: #3b82f6;
  color: #ffffff;
  border: none;
  padding: 8px 20px;
  border-radius: 8px;
  font-weight: 500;
  font-size: 14px;
  cursor: pointer;
}

.btn-primary-sm:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-secondary-sm {
  background-color: #242426;
  color: #9ca3af;
  border: 1px solid rgba(255, 255, 255, 0.12);
  padding: 8px 20px;
  border-radius: 8px;
  font-size: 14px;
  cursor: pointer;
}

:root.light-theme .btn-secondary-sm {
  background-color: #f3f4f6;
  color: #4b5563;
  border-color: rgba(0, 0, 0, 0.1);
}
</style>
