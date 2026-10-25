import { describe, expect, it } from "vitest";
import {
  calculateHybridScore,
  calculateKeywordScore,
  generateEmbedding,
  cosineSimilarity
} from "../services/vector.js";

describe("轻量检索打分", () => {
  it("关键词完全命中优先于仅字符特征相近的文本", () => {
    const query = "linka";
    const exact = "linka";
    const lookalike = "aaaa";
    const exactScore = calculateHybridScore(
      cosineSimilarity(generateEmbedding(exact), generateEmbedding(query)),
      calculateKeywordScore(exact, query)
    );
    const lookalikeScore = calculateHybridScore(
      cosineSimilarity(generateEmbedding(lookalike), generateEmbedding(query)),
      calculateKeywordScore(lookalike, query)
    );
    expect(exactScore).toBeGreaterThan(lookalikeScore);
    expect(lookalikeScore).toBeLessThan(0.3);
  });
});
