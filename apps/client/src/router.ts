import { createRouter, createWebHistory } from "vue-router";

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
