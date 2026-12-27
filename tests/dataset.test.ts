import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { dishSchema, intentSchema, restaurantSchema } from "../packages/shared/src/index.js";
import { toPortableSourcePath } from "../packages/database/src/import.js";

const ABSOLUTE_PATH_PATTERNS = [
  /^[A-Za-z]:[\\/]/,
  /"[A-Za-z]:[\\/]/,
  /\/Users\//,
  /\/home\//,
  /\\Users\\/i,
  /^\/(?!\/)/,
];

function containsAbsolutePath(value: string): boolean {
  return ABSOLUTE_PATH_PATTERNS.some((pattern) => pattern.test(value));
}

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

describe("import report path sanitization", () => {
  it("sanitizes Windows absolute paths on every operating system", () => {
    // External Windows path against a Linux/macOS repo root (cross-platform leak case)
    const winOnLinux = toPortableSourcePath("C:\\Users\\alice\\Desktop\\dataset", "/srv/twiggy-genie");
    expect(winOnLinux).toBe("dataset");
    expect(containsAbsolutePath(winOnLinux)).toBe(false);
    expect(winOnLinux).not.toContain("alice");

    // External Windows path against a Windows repo root
    const externalWin = toPortableSourcePath(
      "C:\\Users\\alice\\Desktop\\open ai\\dataset",
      "C:\\Users\\bob\\repos\\twiggy-genie",
    );
    expect(externalWin).toBe("dataset");
    expect(containsAbsolutePath(externalWin)).toBe(false);
    expect(externalWin).not.toContain("alice");

    // Windows path inside a Windows repo root preserves relative path
    const insideWin = toPortableSourcePath(
      "C:\\Users\\bob\\repos\\twiggy-genie\\dataset\\custom",
      "C:\\Users\\bob\\repos\\twiggy-genie",
    );
    expect(insideWin).toBe("dataset/custom");
    expect(containsAbsolutePath(insideWin)).toBe(false);
    expect(insideWin).not.toContain("bob");
  });

  it("sanitizes Unix absolute paths on every operating system", () => {
    // External Unix path against a Windows repo root
    const unixOnWin = toPortableSourcePath("/home/alice/projects/dataset", "C:\\Users\\bob\\repos\\twiggy-genie");
    expect(unixOnWin).toBe("dataset");
    expect(containsAbsolutePath(unixOnWin)).toBe(false);
    expect(unixOnWin).not.toContain("alice");

    // External Unix path against a Linux/macOS repo root
    const externalUnix = toPortableSourcePath("/home/alice/projects/dataset", "/srv/twiggy-genie");
    expect(externalUnix).toBe("dataset");
    expect(containsAbsolutePath(externalUnix)).toBe(false);
    expect(externalUnix).not.toContain("alice");

    // Unix path inside a Unix repo root preserves relative path
    const insideUnix = toPortableSourcePath("/srv/twiggy-genie/dataset/sub", "/srv/twiggy-genie");
    expect(insideUnix).toBe("dataset/sub");
    expect(containsAbsolutePath(insideUnix)).toBe(false);
  });

  it("preserves repository-relative paths and sanitizes relative escapes outside the repo", () => {
    const repoDataset = toPortableSourcePath(resolve(process.cwd(), "dataset"));
    expect(repoDataset).toBe("dataset");
    expect(containsAbsolutePath(repoDataset)).toBe(false);

    expect(toPortableSourcePath("dataset")).toBe("dataset");
    expect(toPortableSourcePath("dataset/nested")).toBe("dataset/nested");

    const escaped = toPortableSourcePath("../../alice/private-dataset");
    expect(escaped).toBe("private-dataset");
    expect(containsAbsolutePath(escaped)).toBe(false);
    expect(escaped).not.toContain("alice");
  });

  it("ensures reports/import-report.json does not contain absolute Windows or Unix paths", () => {
    const raw = readFileSync(new URL("../reports/import-report.json", import.meta.url), "utf8");
    const report = JSON.parse(raw) as { source: string; restaurants: unknown; dishes: unknown; intents: unknown };

    expect(report.source).toBe("dataset");
    expect(containsAbsolutePath(report.source)).toBe(false);
    expect(raw).not.toMatch(/[A-Za-z]:\\\\|[A-Za-z]:\\|\/Users\/|\/home\/|\\\\Users\\\\/i);
    expect(report.restaurants).toBeDefined();
    expect(report.dishes).toBeDefined();
    expect(report.intents).toBeDefined();
  });
});
