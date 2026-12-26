import { describe, expect, it } from "vitest";
import {
  ProviderCircuitBreaker,
  extractBudget,
  extractCuisine,
  extractMaxSpice,
  extractQuantity,
  isRetryableProviderError,
} from "../packages/agent/src/index.js";

describe("PART 10 — Agent Provider Reliability & Hinglish Understanding", () => {
  it("transitions circuit breaker CLOSED -> OPEN -> HALF_OPEN -> CLOSED", () => {
    const cb = new ProviderCircuitBreaker(2, 1000);
    expect(cb.getState(0)).toBe("CLOSED");
    expect(cb.canExecute(0)).toBe(true);

    cb.recordFailure(100);
    expect(cb.getState(100)).toBe("CLOSED");

    cb.recordFailure(200);
    expect(cb.getState(200)).toBe("OPEN");
    expect(cb.canExecute(500)).toBe(false);

    // After cooldown expires -> HALF_OPEN
    expect(cb.getState(1201)).toBe("HALF_OPEN");
    expect(cb.canExecute(1201)).toBe(true);

    // Success resets back to CLOSED
    cb.recordSuccess();
    expect(cb.getState(1300)).toBe("CLOSED");
  });

  it("classifies retryable vs non-retryable provider errors accurately", () => {
    expect(isRetryableProviderError(new Error("HTTP 429 rate limit exceeded"))).toBe(true);
    expect(isRetryableProviderError(new Error("503 UNAVAILABLE"))).toBe(true);
    expect(isRetryableProviderError(new Error("LLM provider timeout"))).toBe(true);
    expect(isRetryableProviderError(new Error("400 Invalid argument"))).toBe(false);
    expect(isRetryableProviderError(new Error("401 Unauthorized API key"))).toBe(false);
  });

  it("understands Hinglish quantities, spice levels, and dessert terms", () => {
    expect(extractQuantity("ek masala dosa")).toBe(1);
    expect(extractQuantity("do medu vada")).toBe(2);
    expect(extractQuantity("teen idli sambar")).toBe(3);
    expect(extractMaxSpice("kam teekha veg dish")).toBe(2);
    expect(extractMaxSpice("bina mirch khana")).toBe(0);
    expect(extractCuisine("kuch meetha under 200")).toBe("Desserts");
    expect(extractBudget("kuch meetha under 200")).toBe(200);
  });
});
