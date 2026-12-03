<script setup lang="ts">
// 强制改密页面：账号仍在使用初始口令时展示，完成改密前无法进入主界面。
import { Eye, EyeOff, Loader2, LogOut, ShieldAlert } from "@lucide/vue";
import { ref, watch } from "vue";
import { useI18n } from "vue-i18n";

const props = withDefaults(
  defineProps<{
    username: string;
    message: string;
    isSaving: boolean;
    initialCurrentPassword?: string;
  }>(),
  {
    initialCurrentPassword: ""
  }
);

const emit = defineEmits<{
  submit: [payload: { currentPassword: string; newPassword: string }];
  logout: [];
}>();

const { t } = useI18n();

const currentPassword = ref(props.initialCurrentPassword);
const newPassword = ref("");
const confirmPassword = ref("");
const showCurrent = ref(false);
const showNew = ref(false);
const localError = ref("");

// 登录页刚验证通过进入强制改密时，自动回填内存中的当前密码
watch(
  () => props.initialCurrentPassword,
  (val) => {
    if (val && !currentPassword.value) {
      currentPassword.value = val;
    }
  }
);

function handleSubmit() {
  localError.value = "";

  if (!currentPassword.value) {
    localError.value = t("auth.force.currentRequired");
    return;
  }

  if (!newPassword.value) {
    localError.value = t("auth.force.newRequired");
    return;
  }

  if (newPassword.value !== confirmPassword.value) {
    localError.value = t("auth.force.mismatch");
    return;
  }

  // 与服务端规则保持一致：长度按原文计算，但纯空白字符不计入有效长度。
  if (newPassword.value.length < 8 || newPassword.value.trim().length < 8) {
    localError.value = t("auth.force.tooShort");
    return;
  }

  emit("submit", {
    currentPassword: currentPassword.value,
    newPassword: newPassword.value
  });
}
</script>

<template>
  <main class="login-shell">
    <section class="login-panel">
      <div class="login-brand">
        <div class="login-logo-wrap">
          <img class="login-logo" src="/logo.svg" alt="" />
        </div>
        <div>
          <h1>Linka</h1>
          <p>{{ t("auth.force.desc") }}</p>
        </div>
      </div>

      <div class="login-defaults">
        <ShieldAlert :size="16" aria-hidden="true" />
        <span>{{ t("auth.force.notice") }} {{ t("auth.force.defaultPasswordHint") }}</span>
      </div>

      <form class="login-form" @submit.prevent="handleSubmit">
        <label>
          <span>{{ t("auth.username") }}</span>
          <input :value="username" disabled autocomplete="username" />
        </label>
        <label>
          <span>{{ t("auth.force.currentPassword") }}</span>
          <div class="login-password-field">
            <input
              v-model="currentPassword"
              :type="showCurrent ? 'text' : 'password'"
              autocomplete="current-password"
              :placeholder="t('auth.force.currentPlaceholder')"
            />
            <button
              type="button"
              :title="showCurrent ? t('auth.hidePassword') : t('auth.showPassword')"
              :aria-label="showCurrent ? t('auth.hidePassword') : t('auth.showPassword')"
              :aria-pressed="showCurrent"
              @click="showCurrent = !showCurrent"
            >
              <EyeOff v-if="showCurrent" :size="16" aria-hidden="true" />
              <Eye v-else :size="16" aria-hidden="true" />
            </button>
          </div>
        </label>
        <label>
          <span>{{ t("auth.force.newPassword") }}</span>
          <div class="login-password-field">
            <input
              v-model="newPassword"
              :type="showNew ? 'text' : 'password'"
              autocomplete="new-password"
              :placeholder="t('auth.force.newPlaceholder')"
            />
            <button
              type="button"
              :title="showNew ? t('auth.hidePassword') : t('auth.showPassword')"
              :aria-label="showNew ? t('auth.hidePassword') : t('auth.showPassword')"
              :aria-pressed="showNew"
              @click="showNew = !showNew"
            >
              <EyeOff v-if="showNew" :size="16" aria-hidden="true" />
              <Eye v-else :size="16" aria-hidden="true" />
            </button>
          </div>
        </label>
        <label>
          <span>{{ t("auth.force.confirmPassword") }}</span>
          <input
            v-model="confirmPassword"
            type="password"
            autocomplete="new-password"
            :placeholder="t('auth.force.confirmPlaceholder')"
          />
        </label>

        <button class="btn-primary login-submit" :disabled="isSaving" type="submit">
          <Loader2 v-if="isSaving" class="spin" :size="18" aria-hidden="true" />
          <ShieldAlert v-else :size="18" aria-hidden="true" />
          <span>{{ t("auth.force.submit") }}</span>
        </button>
        <button class="btn-secondary login-submit" :disabled="isSaving" type="button" @click="emit('logout')">
          <LogOut :size="16" aria-hidden="true" />
          <span>{{ t("auth.force.logout") }}</span>
        </button>
        <p v-if="localError" class="login-message">{{ localError }}</p>
        <p v-else-if="message" class="login-message">{{ message }}</p>
      </form>
    </section>
  </main>
</template>
