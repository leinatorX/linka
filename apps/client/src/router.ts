import { nextTick } from "vue";
import { START_LOCATION, createRouter, createWebHistory } from "vue-router";

const EmptyRoute = { template: "<span />" };

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "home", component: EmptyRoute },
    { path: "/category/:slug", name: "category", component: EmptyRoute },
    { path: "/vault", name: "vault", component: () => import("./components/vault/VaultPage.vue") },
    { path: "/rules", name: "rules", component: () => import("./components/agent-rules/AgentRulesPage.vue") },
    { path: "/settings", name: "settings", component: EmptyRoute },
    { path: "/:pathMatch(.*)*", redirect: "/" }
  ]
});

// 将路由按视觉页面归类：首页与分类页同属书签库，同类内部切换交给卡片级动画。
function pageKeyOf(name: unknown): "vault" | "rules" | "settings" | "library" {
  if (name === "vault" || name === "rules" || name === "settings") {
    return name;
  }
  return "library";
}

// 页面级切换用 View Transitions 做整页动效：
// 首次进入、同页切换、浏览器不支持、用户偏好减弱动态时直接更新 DOM；
// 动画细节由 utilities.css 中的 ::view-transition-* 关键帧定义。
router.afterEach((to, from) => {
  if (from === START_LOCATION) return;
  if (pageKeyOf(to.name) === pageKeyOf(from.name)) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const doc = document as Document & {
    startViewTransition?: (callback: () => Promise<void> | void) => unknown;
  };
  if (typeof doc.startViewTransition !== "function") return;

  doc.startViewTransition(async () => {
    // 等待 Vue 完成本次路由触发的 DOM 更新，浏览器才能截取到新页面状态。
    await nextTick();
  });
});
