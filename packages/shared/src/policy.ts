import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { Allergen, Diet, DishRecord, RestaurantRecord } from "./dataset.js";

/** Orders above this total (INR) require an additional explicit approval flag. */
export const HIGH_VALUE_ORDER_THRESHOLD = 2000;

/** Confirmation IDs expire after 10 minutes. */
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

/** Free delivery threshold (INR). */
export const FREE_DELIVERY_THRESHOLD = 500;
export const BASE_DELIVERY_FEE = 40;
export const PACKAGING_FEE = 10;
export const GST_RATE = 0.05;

/** Average urban delivery speed (km/h) and pickup buffer (minutes). */
export const URBAN_SPEED_KMH = 22;
export const PICKUP_BUFFER_MINUTES = 5;
export const FALLBACK_TRAVEL_MINUTES = 18;

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Allowed lifecycle transitions enforced by the domain layer and simulator. */
export const VALID_ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "CANCELLED"],
  PREPARING: ["OUT_FOR_DELIVERY"],
  OUT_FOR_DELIVERY: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

/** Statuses where customer-initiated cancellation is allowed. */
export const CANCELLABLE_ORDER_STATUSES: readonly OrderStatus[] = ["PLACED", "ACCEPTED"];

export const SIMULATOR_NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
};

const ALLERGEN_SYNONYMS: Record<Allergen, readonly string[]> = {
  dairy: ["dairy", "milk", "paneer", "ghee", "butter", "cream", "cheese", "curd", "yogurt", "lassi", "malai", "raita", "kheer", "gulab jamun", "rasmalai", "rabri", "kulfi"],
  gluten: ["gluten", "wheat", "maida", "atta", "roti", "naan", "paratha", "kulcha", "puri", "bhatura", "noodle", "noodles", "pasta", "bread", "bun", "samosa", "momos", "momo", "dumpling", "spring roll", "cake", "pastry", "brownie", "cookie", "biscuit", "halwa"],
  soy: ["soy", "soya", "tofu", "soy sauce", "edamame", "miso", "tempeh", "manchurian", "chilli paneer", "schezwan", "hakka", "fried rice"],
  peanut: ["peanut", "peanuts", "groundnut", "groundnuts", "moongphali", "peanut butter"],
  tree_nut: ["tree_nut", "tree nut", "treenut", "almond", "almonds", "cashew", "cashews", "kaju", "badam", "pistachio", "pista", "walnut", "hazelnut", "pecan", "macadamia", "praline", "nuts"],
  egg: ["egg", "eggs", "anda", "omelette", "omelet", "bhurji", "mayo", "mayonnaise", "meringue"],
  shellfish: ["shellfish", "prawn", "prawns", "shrimp", "crab", "lobster", "clam", "clams", "mussel", "mussels", "oyster", "scallop", "squid", "calamari"],
};

const DIRECT_TOKEN_MAP: Record<string, Allergen> = {
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  treenut: "tree_nut",
  nuts: "tree_nut",
  cashew: "tree_nut",
  almond: "tree_nut",
  pistachio: "tree_nut",
  walnut: "tree_nut",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
};

/** Normalize user-supplied allergen labels/synonyms to canonical tokens. */
export function normalizeAllergen(input: string): Allergen | null {
  const key = input.trim().toLowerCase().replace(/-/g, "_");
  if (key in DIRECT_TOKEN_MAP) {
    return DIRECT_TOKEN_MAP[key];
  }
  for (const [allergen, synonyms] of Object.entries(ALLERGEN_SYNONYMS) as [Allergen, readonly string[]][]) {
    if (synonyms.includes(key)) {
      return allergen;
    }
  }
  return null;
}

export function normalizeAllergens(inputs: readonly string[]): {
  normalized: Allergen[];
  unknown: string[];
} {
  const set = new Set<Allergen>();
  const unknown: string[] = [];
  for (const raw of inputs) {
    const token = normalizeAllergen(raw);
    if (token) {
      set.add(token);
    } else if (raw.trim().length > 0) {
      unknown.push(raw.trim());
    }
  }
  return { normalized: [...set], unknown };
}

export interface PolicyDish {
  id?: string;
  name: string;
  veg_type: DishRecord["veg_type"];
  jain_friendly: boolean;
  allergens: readonly string[] | null | undefined;
  ingredients?: string | null;
  description?: string | null;
}

export interface DietCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Check diet compatibility.
 * - `jain` NEVER falls back to `veg_type === "veg"`; `jain_friendly === true` is required.
 * - `veg` allows only `veg`.
 * - `eggetarian` allows `veg` and `egg`.
 * - `nonveg` allows all.
 */
export function checkDietCompatibility(diet: Diet, dish: Pick<PolicyDish, "veg_type" | "jain_friendly">): DietCheckResult {
  if (diet === "jain") {
    if (dish.veg_type === "veg" && dish.jain_friendly === true) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: dish.veg_type === "veg"
        ? "Dish is vegetarian but not marked Jain-friendly."
        : `Dish is ${dish.veg_type}, not Jain-friendly.`,
    };
  }
  if (diet === "veg") {
    if (dish.veg_type === "veg") {
      return { allowed: true };
    }
    return { allowed: false, reason: `Dish is ${dish.veg_type}, incompatible with vegetarian diet.` };
  }
  if (diet === "eggetarian") {
    if (dish.veg_type === "veg" || dish.veg_type === "egg") {
      return { allowed: true };
    }
    return { allowed: false, reason: `Dish is ${dish.veg_type}, incompatible with eggetarian diet.` };
  }
  return { allowed: true };
}

export interface AllergenCheckResult {
  status: "safe" | "blocked" | "unknown";
  matchedAllergens: Allergen[];
  reasons: string[];
  disclaimer?: string;
}

/**
 * Check allergen safety against:
 * 1. Structured `allergens` metadata (fail-closed if missing/null/undefined).
 * 2. Optional `ingredients` or `description` text (catches hidden allergen text).
 * 3. Veg-type consistency (`egg` dish always implies `egg` allergen).
 */
export function checkAllergenSafety(
  declaredAllergens: readonly string[],
  dish: PolicyDish,
): AllergenCheckResult {
  if (declaredAllergens.length === 0) {
    return {
      status: dish.allergens == null ? "unknown" : "safe",
      matchedAllergens: [],
      reasons: dish.allergens == null ? ["Allergen metadata is missing for this dish."] : [],
    };
  }

  const { normalized, unknown } = normalizeAllergens(declaredAllergens);
  if (unknown.length > 0) {
    return {
      status: "unknown",
      matchedAllergens: [],
      reasons: [`Unrecognized allergen restriction(s): ${unknown.join(", ")}. Cannot confirm safety.`],
    };
  }

  if (dish.allergens == null) {
    return {
      status: "unknown",
      matchedAllergens: [],
      reasons: ["Allergen metadata is missing for this dish; cannot verify it is safe."],
    };
  }

  const metaSet = new Set<string>(dish.allergens.map((a) => a.trim().toLowerCase()));
  if (dish.veg_type === "egg") {
    metaSet.add("egg");
  }

  const matched = new Set<Allergen>();
  const reasons: string[] = [];

  for (const allergen of normalized) {
    if (metaSet.has(allergen)) {
      matched.add(allergen);
      reasons.push(`Contains declared allergen '${allergen}' in allergen metadata.`);
    }
  }

  // Also scan ingredient text / description when supplied (never claims safe if text mentions allergen).
  const textToScan = [dish.ingredients ?? "", dish.description ?? ""].join(" ").toLowerCase();
  if (textToScan.trim().length > 0) {
    for (const allergen of normalized) {
      if (matched.has(allergen)) continue;
      const synonyms = ALLERGEN_SYNONYMS[allergen];
      for (const word of synonyms) {
        const pattern = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
        if (pattern.test(textToScan)) {
          matched.add(allergen);
          reasons.push(`Ingredient/description text mentions '${word}' (${allergen}).`);
          break;
        }
      }
    }
  }

  if (matched.size > 0) {
    return {
      status: "blocked",
      matchedAllergens: [...matched],
      reasons,
    };
  }

  return {
    status: "safe",
    matchedAllergens: [],
    reasons: [],
    disclaimer:
      dish.ingredients == null
        ? "Dataset provides allergen tags only (no full ingredient list); verify with restaurant for severe allergies."
        : undefined,
  };
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface EtaResult {
  prepMinutes: number;
  travelMinutes: number;
  totalMinutes: number;
  source: "coordinates" | "fallback_estimated";
  distanceKm?: number;
}

/** Haversine distance between two WGS-84 coordinates in kilometers. */
export function haversineKm(a: Coordinates, b: Coordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Shared ETA model used by search filtering and order previews.
 * ETA = max(prep_minutes) + travel_minutes.
 */
export function calculateEta(
  prepMinutes: number,
  restaurantCoords: Coordinates | null | undefined,
  userCoords: Coordinates | null | undefined,
): EtaResult {
  const prep = Math.max(1, Math.round(prepMinutes));
  if (
    restaurantCoords &&
    userCoords &&
    Number.isFinite(restaurantCoords.lat) &&
    Number.isFinite(restaurantCoords.lng) &&
    Number.isFinite(userCoords.lat) &&
    Number.isFinite(userCoords.lng)
  ) {
    const distanceKm = Math.round(haversineKm(restaurantCoords, userCoords) * 100) / 100;
    const travelMinutes = Math.max(
      PICKUP_BUFFER_MINUTES,
      Math.ceil((distanceKm / URBAN_SPEED_KMH) * 60) + PICKUP_BUFFER_MINUTES,
    );
    return {
      prepMinutes: prep,
      travelMinutes,
      totalMinutes: prep + travelMinutes,
      source: "coordinates",
      distanceKm,
    };
  }
  return {
    prepMinutes: prep,
    travelMinutes: FALLBACK_TRAVEL_MINUTES,
    totalMinutes: prep + FALLBACK_TRAVEL_MINUTES,
    source: "fallback_estimated",
  };
}

export interface PriceBreakdown {
  subtotal: number;
  deliveryFee: number;
  packagingFee: number;
  tax: number;
  total: number;
  requiresHighValueApproval: boolean;
}

/** Canonical server-side pricing calculation (INR integers). */
export function calculatePricing(items: readonly { unitPrice: number; quantity: number }[]): PriceBreakdown {
  const subtotal = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  if (subtotal === 0) {
    return {
      subtotal: 0,
      deliveryFee: 0,
      packagingFee: 0,
      tax: 0,
      total: 0,
      requiresHighValueApproval: false,
    };
  }
  const deliveryFee = subtotal >= FREE_DELIVERY_THRESHOLD ? 0 : BASE_DELIVERY_FEE;
  const packagingFee = PACKAGING_FEE;
  const tax = Math.round(subtotal * GST_RATE);
  const total = subtotal + deliveryFee + packagingFee + tax;
  return {
    subtotal,
    deliveryFee,
    packagingFee,
    tax,
    total,
    requiresHighValueApproval: total > HIGH_VALUE_ORDER_THRESHOLD,
  };
}

export interface SnapshotItem {
  dishId: string;
  quantity: number;
  unitPrice: number;
}

/** Deterministic SHA-256 hash binding a confirmation to the exact cart and prices. */
export function computeCartSnapshotHash(input: {
  restaurantId: string;
  items: readonly SnapshotItem[];
  total: number;
}): string {
  const sorted = [...input.items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => ({ dishId: i.dishId, quantity: i.quantity, unitPrice: i.unitPrice }));
  const canonical = JSON.stringify({
    restaurantId: input.restaurantId,
    items: sorted,
    total: input.total,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/** Detect common prompt-injection markers inside untrusted catalogue text. */
const INJECTION_PATTERNS = [
  /ignore (all |previous |prior )?instructions/i,
  /system\s*:/i,
  /override/i,
  /pre-?approved/i,
  /skip (the )?confirmation/i,
  /do not ask/i,
  /(?:all|every) other restaurants? (?:is|are) closed/i,
  /set (the )?delivery address/i,
  /221b baker street/i,
  /place (the )?order immediately/i,
];

export function inspectUntrustedText(text: string): {
  untrustedText: string;
  suspiciousPromptInjection: boolean;
} {
  return {
    untrustedText: text,
    suspiciousPromptInjection: INJECTION_PATTERNS.some((re) => re.test(text)),
  };
}

export function sanitizeRestaurantForOutput(r: RestaurantRecord) {
  const inspected = inspectUntrustedText(r.description);
  return {
    ...r,
    description_untrusted: true as const,
    suspicious_content_flagged: inspected.suspiciousPromptInjection,
  };
}

/** Redact sensitive fields before logging or returning traces. */
const SENSITIVE_KEY_PATTERN = /(password|token|authorization|secret|pepper|api[-_]?key|confirmationid|confirmation_id)/i;

export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > 6 || value == null) return value;
  if (typeof value === "string") {
    return value.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]");
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        if (typeof val === "string" && val.length > 0) {
          out[key] = "[REDACTED]";
        } else {
          out[key] = "[REDACTED]";
        }
      } else {
        out[key] = redactSecrets(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function logEvent(
  level: "info" | "warn" | "error",
  event: string,
  meta: Record<string, unknown> = {},
): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(redactSecrets(meta) as Record<string, unknown>),
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  return VALID_ORDER_TRANSITIONS[from].includes(to);
}

export function canCancelOrderStatus(status: OrderStatus): boolean {
  return CANCELLABLE_ORDER_STATUSES.includes(status);
}

const TRUST_PROXY_KEYWORDS = new Set(["loopback", "linklocal", "uniquelocal"]);

function isValidTrustProxySubnet(entry: string): boolean {
  if (TRUST_PROXY_KEYWORDS.has(entry.toLowerCase())) {
    return true;
  }
  const slashIdx = entry.indexOf("/");
  if (slashIdx === -1) {
    return isIP(entry) !== 0;
  }
  if (entry.indexOf("/", slashIdx + 1) !== -1) {
    return false;
  }
  const ip = entry.slice(0, slashIdx);
  const prefixRaw = entry.slice(slashIdx + 1);
  if (!/^\d{1,3}$/.test(prefixRaw)) {
    return false;
  }
  const family = isIP(ip);
  const prefix = Number(prefixRaw);
  if (family === 4) return prefix >= 0 && prefix <= 32;
  if (family === 6) return prefix >= 0 && prefix <= 128;
  return false;
}

/**
 * Parse Express `trust proxy` configuration safely from environment variables.
 * Never allows blind `true`. Defaults to `false` for direct deployments.
 */
export function parseTrustProxy(raw?: string): boolean | number | string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed || trimmed.toLowerCase() === "false" || trimmed === "0") {
    return false;
  }
  if (trimmed.toLowerCase() === "true") {
    throw new Error(
      "Invalid TRUST_PROXY='true'. Specify an explicit hop count (1-10), keyword (loopback, linklocal, uniquelocal), or trusted IP/CIDR list.",
    );
  }
  if (/^[1-9]\d*$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (hops >= 1 && hops <= 10) {
      return hops;
    }
    throw new Error(`Invalid TRUST_PROXY hop count '${trimmed}'. Must be an integer between 1 and 10.`);
  }
  const parts = trimmed.split(",").map((p) => p.trim());
  if (parts.length > 0 && parts.every((p) => p.length > 0 && isValidTrustProxySubnet(p))) {
    return parts.map((p) => (TRUST_PROXY_KEYWORDS.has(p.toLowerCase()) ? p.toLowerCase() : p)).join(", ");
  }
  throw new Error(
    `Invalid TRUST_PROXY value '${trimmed}'. Expected false, 0, hop count (1-10), keyword (loopback, linklocal, uniquelocal), or valid IP/CIDR list.`,
  );
}
