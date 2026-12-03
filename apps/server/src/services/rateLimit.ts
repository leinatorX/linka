// 内存滑动窗口限流器。
//
// 定位：单实例自托管场景下的轻量防护，目标是挡住暴力破解与脚本滥用，
// 不追求分布式一致性。若未来多副本部署，需替换为 Redis 等共享实现。

export interface RateLimitOptions {
  /** 限流器名称，用于日志与错误提示。 */
  name: string;
  /** 统计窗口长度（毫秒）。 */
  windowMs: number;
  /** 窗口内允许的最大请求次数。 */
  max: number;
  /** 同时跟踪的键数量上限，防止攻击者用海量随机键把内存撑满。 */
  maxKeys?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  /** 当前窗口内剩余可用次数。 */
  remaining: number;
  /** 被限流时建议的重试等待秒数。 */
  retryAfterSeconds: number;
}

export class RateLimiter {
  private readonly records = new Map<string, number[]>();
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor(private readonly options: RateLimitOptions) {
    // 定期清理长时间未活动的键，避免 Map 无限增长导致内存泄漏。
    this.cleanupTimer = setInterval(() => this.cleanup(), Math.max(options.windowMs, 30_000));
    // 定时器不应阻止进程退出。
    this.cleanupTimer.unref?.();
  }

  private cleanup() {
    const now = Date.now();
    const threshold = now - this.options.windowMs;
    for (const [key, hits] of this.records) {
      const alive = hits.filter((time) => time > threshold);
      if (alive.length === 0) {
        this.records.delete(key);
      } else {
        this.records.set(key, alive);
      }
    }
  }

  check(key: string): RateLimitResult {
    const now = Date.now();
    const threshold = now - this.options.windowMs;
    const existing = this.records.get(key);
    if (!existing && this.records.size >= (this.options.maxKeys ?? 10_000)) {
      // 键数已达上限：不再为新键分配内存，按窗口长度拒绝，等待清理周期释放旧键。
      return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil(this.options.windowMs / 1000)) };
    }
    const hits = (existing ?? []).filter((time) => time > threshold);

    if (hits.length >= this.options.max) {
      this.records.set(key, hits);
      const oldest = hits[0];
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((oldest + this.options.windowMs - now) / 1000))
      };
    }

    hits.push(now);
    this.records.set(key, hits);
    return {
      allowed: true,
      remaining: this.options.max - hits.length,
      retryAfterSeconds: 0
    };
  }

  /** 登录成功等场景下主动清理计数，避免正常用户被累计次数误伤。 */
  reset(key: string) {
    this.records.delete(key);
  }

  dispose() {
    clearInterval(this.cleanupTimer);
    this.records.clear();
  }
}

// ---- 预置限流桶 ----

// 登录按来源 IP 限制：拦截同一来源的高频尝试。
export const loginIpLimiter = new RateLimiter({
  name: "登录 IP",
  windowMs: 60_000,
  max: 10
});

// 登录按账号限制：即使攻击者更换 IP 也无法持续撞库。
export const loginAccountLimiter = new RateLimiter({
  name: "登录账号",
  windowMs: 15 * 60_000,
  max: 5
});

// 通用 API 桶：按用户限制请求频率，阈值宽松以兼容批量操作。
export const apiUserLimiter = new RateLimiter({
  name: "API 调用",
  windowMs: 60_000,
  max: 300
});

// AI 桶单独计数：AI 请求耗时长、单价高，阈值低于通用桶但远高于登录桶。
export const aiUserLimiter = new RateLimiter({
  name: "AI 调用",
  windowMs: 60_000,
  max: 60
});
