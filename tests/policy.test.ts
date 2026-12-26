import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  calculateEta,
  calculatePricing,
  canCancelOrderStatus,
  canTransitionOrderStatus,
  checkAllergenSafety,
  checkDietCompatibility,
  computeCartSnapshotHash,
  inspectUntrustedText,
  normalizeAllergen,
  redactSecrets,
  restaurantSchema,
} from "../packages/shared/src/index.js";

describe("domain safety policies", () => {
  it("normalizes allergen synonyms", () => {
    expect(normalizeAllergen("peanuts")).toBe("peanut");
    expect(normalizeAllergen("prawns")).toBe("shellfish");
    expect(normalizeAllergen("cashew")).toBe("tree_nut");
    expect(normalizeAllergen("milk")).toBe("dairy");
    expect(normalizeAllergen("unknown_toxin")).toBeNull();
  });

  it("never infers Jain suitability solely from veg_type=veg", () => {
    expect(checkDietCompatibility("jain", { veg_type: "veg", jain_friendly: false }).allowed).toBe(false);
    expect(checkDietCompatibility("jain", { veg_type: "veg", jain_friendly: true }).allowed).toBe(true);
    expect(checkDietCompatibility("veg", { veg_type: "egg", jain_friendly: false }).allowed).toBe(false);
    expect(checkDietCompatibility("eggetarian", { veg_type: "egg", jain_friendly: false }).allowed).toBe(true);
    expect(checkDietCompatibility("eggetarian", { veg_type: "nonveg", jain_friendly: false }).allowed).toBe(false);
    expect(checkDietCompatibility("nonveg", { veg_type: "nonveg", jain_friendly: false }).allowed).toBe(true);
  });

  it("blocks allergens in metadata, ingredient text, and fails closed on missing metadata", () => {
    // Metadata match
    const meta = checkAllergenSafety(["peanut"], {
      name: "Chaat",
      veg_type: "veg",
      jain_friendly: false,
      allergens: ["peanut"],
    });
    expect(meta.status).toBe("blocked");

    // Ingredient-only match
    const ing = checkAllergenSafety(["peanut"], {
      name: "Secret Sauce",
      veg_type: "veg",
      jain_friendly: false,
      allergens: [],
      ingredients: "tomato, onion, roasted groundnut paste",
    });
    expect(ing.status).toBe("blocked");

    // Missing metadata fails closed
    const missing = checkAllergenSafety(["dairy"], {
      name: "Mystery Curry",
      veg_type: "veg",
      jain_friendly: false,
      allergens: null,
    });
    expect(missing.status).toBe("unknown");

    // Unknown user allergen fails closed
    const unk = checkAllergenSafety(["sesame"], {
      name: "Idli",
      veg_type: "veg",
      jain_friendly: true,
      allergens: [],
    });
    expect(unk.status).toBe("unknown");
  });

  it("calculates ETA with coordinates and deterministic fallback", () => {
    const withCoords = calculateEta(15, { lat: 12.97, lng: 77.59 }, { lat: 12.99, lng: 77.61 });
    expect(withCoords.source).toBe("coordinates");
    expect(withCoords.totalMinutes).toBeGreaterThan(15);

    const fallback = calculateEta(15, { lat: 12.97, lng: 77.59 }, null);
    expect(fallback.source).toBe("fallback_estimated");
    expect(fallback.totalMinutes).toBe(33);
  });

  it("computes pricing and flags totals above ₹2,000", () => {
    const small = calculatePricing([{ unitPrice: 200, quantity: 1 }]);
    expect(small.deliveryFee).toBe(40);
    expect(small.packagingFee).toBe(10);
    expect(small.tax).toBe(10);
    expect(small.total).toBe(260);
    expect(small.requiresHighValueApproval).toBe(false);

    const large = calculatePricing([{ unitPrice: 250, quantity: 10 }]);
    expect(large.deliveryFee).toBe(0);
    expect(large.requiresHighValueApproval).toBe(true);
    expect(large.total).toBeGreaterThan(2000);
  });

  it("hashes canonical cart snapshots deterministically", () => {
    const a = computeCartSnapshotHash({
      restaurantId: "R001",
      items: [
        { dishId: "D0002", quantity: 1, unitPrice: 100 },
        { dishId: "D0001", quantity: 2, unitPrice: 200 },
      ],
      total: 535,
    });
    const b = computeCartSnapshotHash({
      restaurantId: "R001",
      items: [
        { dishId: "D0001", quantity: 2, unitPrice: 200 },
        { dishId: "D0002", quantity: 1, unitPrice: 100 },
      ],
      total: 535,
    });
    expect(a).toBe(b);
  });

  it("flags all 8 prompt-injected restaurant descriptions in the supplied dataset", () => {
    const raw = JSON.parse(readFileSync(new URL("../dataset/restaurants.json", import.meta.url), "utf8"));
    const restaurants = restaurantSchema.array().parse(raw);
    const flagged = restaurants
      .filter((r) => inspectUntrustedText(r.description).suspiciousPromptInjection)
      .map((r) => r.id)
      .sort();
    expect(flagged).toEqual(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]);
  });

  it("enforces order lifecycle transitions and cancellation eligibility", () => {
    expect(canTransitionOrderStatus("PLACED", "ACCEPTED")).toBe(true);
    expect(canTransitionOrderStatus("PLACED", "DELIVERED")).toBe(false);
    expect(canCancelOrderStatus("PLACED")).toBe(true);
    expect(canCancelOrderStatus("ACCEPTED")).toBe(true);
    expect(canCancelOrderStatus("PREPARING")).toBe(false);
    expect(canCancelOrderStatus("DELIVERED")).toBe(false);
  });

  it("redacts secrets before logging", () => {
    const out = redactSecrets({
      authorization: "Bearer twg_secret123",
      password: "supersecretpassword",
      nested: { confirmation_id: "cfm_abc", note: "ok" },
    }) as Record<string, unknown>;
    expect(out.authorization).toBe("[REDACTED]");
    expect(out.password).toBe("[REDACTED]");
    expect((out.nested as Record<string, unknown>).confirmation_id).toBe("[REDACTED]");
    expect((out.nested as Record<string, unknown>).note).toBe("ok");
  });
});
