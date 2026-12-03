import { describe, it, expect, vi, afterEach } from "vitest";
import { RateLimiter } from "../services/rateLimit.js";

describe("RateLimiter", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("窗口内次数超过阈值时拒绝并给出重试秒数", () => {
    const limiter = new RateLimiter({ name: "测试", windowMs: 60_000, max: 3 });

    expect(limiter.check("k").allowed).toBe(true);
    expect(limiter.check("k").allowed).toBe(true);
    expect(limiter.check("k").allowed).toBe(true);

    const blocked = limiter.check("k");
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    limiter.dispose();
  });

  it("不同键之间互不影响", () => {
    const limiter = new RateLimiter({ name: "测试", windowMs: 60_000, max: 1 });

    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("b").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(false);

    limiter.dispose();
  });

  it("窗口滑过之后重新放行", () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter({ name: "测试", windowMs: 1_000, max: 1 });

    expect(limiter.check("k").allowed).toBe(true);
    expect(limiter.check("k").allowed).toBe(false);

    vi.advanceTimersByTime(1_100);
    expect(limiter.check("k").allowed).toBe(true);

    limiter.dispose();
  });

  it("reset 可清除指定键的计数", () => {
    const limiter = new RateLimiter({ name: "测试", windowMs: 60_000, max: 1 });

    expect(limiter.check("k").allowed).toBe(true);
    expect(limiter.check("k").allowed).toBe(false);

    limiter.reset("k");
    expect(limiter.check("k").allowed).toBe(true);

    limiter.dispose();
  });

  it("键数量达到上限后不再为新键分配内存", () => {
    const limiter = new RateLimiter({ name: "测试", windowMs: 60_000, max: 10, maxKeys: 2 });

    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("b").allowed).toBe(true);

    // 新键不再进入计数表，直接按限流处理，避免攻击者用随机键撑爆内存。
    const overflow = limiter.check("c");
    expect(overflow.allowed).toBe(false);
    expect(overflow.retryAfterSeconds).toBeGreaterThan(0);

    limiter.dispose();
  });
});
