import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dishSchema, intentSchema, restaurantSchema } from "../packages/shared/src/index.js";

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../dataset/${name}`, import.meta.url), "utf8"));
}

describe("supplied catalogue", () => {
  it("parses 120 restaurants, 3000 dishes, and 40 intents", () => {
    const restaurants = restaurantSchema.array().parse(readJson("restaurants.json"));
    const dishes = dishSchema.array().parse(readJson("dishes.json"));
    const intents = intentSchema.array().parse(readJson("intents.json"));

    expect(restaurants).toHaveLength(120);
    expect(dishes).toHaveLength(3000);
    expect(intents).toHaveLength(40);

    const restaurantIds = new Set(restaurants.map((restaurant) => restaurant.id));
    expect(restaurantIds.size).toBe(120);
    expect(dishes.every((dish) => restaurantIds.has(dish.restaurant_id))).toBe(true);
    expect(dishes.filter((dish) => dish.jain_friendly && dish.veg_type !== "veg")).toHaveLength(0);
  });
});
