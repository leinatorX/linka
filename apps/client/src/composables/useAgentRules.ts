import { onScopeDispose, ref, watch } from "vue";
import { createAgentRule, deleteAgentRule, getAgentRuleDetail, getAgentRules, updateAgentRule } from "../api";
import type { AgentRule, AgentRulePayload } from "../types";

export function useAgentRules() {
  // 状态放在实例作用域内：离开规则页后不再保留上一次筛选条件，
  // 也不会让上一个页面的防抖定时器继续发请求。
  const rules = ref<AgentRule[]>([]);
  const searchInput = ref("");
  const selectedCategory = ref("all");
  const selectedRuleType = ref("all");
  const loading = ref(false);
  const errorMsg = ref("");

  let searchDebounceTimer: number | undefined;
  // 列表请求版本：只允许最新一次请求的结果写回。
  let loadVersion = 0;

  async function loadRules() {
    const version = ++loadVersion;
    loading.value = true;
    errorMsg.value = "";
    try {
      const res = await getAgentRules(searchInput.value, selectedCategory.value, selectedRuleType.value);
      if (version !== loadVersion) return;
      rules.value = res.rules;
    } catch (e: any) {
      if (version === loadVersion) {
        errorMsg.value = e.message || "获取 Agent 规则失败";
      }
    } finally {
      if (version === loadVersion) {
        loading.value = false;
      }
    }
  }

  watch([selectedCategory, selectedRuleType], () => {
    loadRules();
  });

  watch(searchInput, () => {
    window.clearTimeout(searchDebounceTimer);
    searchDebounceTimer = window.setTimeout(() => {
      loadRules();
    }, 300);
  });

  // 作用域销毁时清理防抖定时器并作废在途请求，避免离开页面后仍发请求。
  onScopeDispose(() => {
    window.clearTimeout(searchDebounceTimer);
    loadVersion++;
  });

  async function fetchDetail(id: string) {
    const res = await getAgentRuleDetail(id);
    return res.rule;
  }

  async function saveRule(payload: AgentRulePayload, id?: string) {
    loading.value = true;
    errorMsg.value = "";
    try {
      if (id) {
        await updateAgentRule(id, payload);
      } else {
        await createAgentRule(payload);
      }
      await loadRules();
    } catch (e: any) {
      errorMsg.value = e.message || "保存规则失败";
      throw e;
    } finally {
      loading.value = false;
    }
  }

  async function removeRule(id: string) {
    loading.value = true;
    errorMsg.value = "";
    try {
      await deleteAgentRule(id);
      await loadRules();
    } catch (e: any) {
      errorMsg.value = e.message || "删除规则失败";
      throw e;
    } finally {
      loading.value = false;
    }
  }

  return {
    rules,
    searchInput,
    selectedCategory,
    selectedRuleType,
    loading,
    errorMsg,
    loadRules,
    fetchDetail,
    saveRule,
    removeRule
  };
}
