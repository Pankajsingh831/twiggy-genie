import type pg from "pg";
import type {
  Coordinates,
  Diet,
  GetMenuInput,
  SearchRestaurantsInput,
} from "@twiggy/shared";
import {
  calculateEta,
  checkAllergenSafety,
  checkDietCompatibility,
  inspectUntrustedText,
  normalizeAllergens,
} from "@twiggy/shared";
import type { UserProfile } from "./auth.js";
import { DomainError } from "./errors.js";

export interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  suspicious_content: boolean;
}

export interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  is_available: boolean;
  ingredients_text: string | null;
  allergen_metadata_known: boolean;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  description_untrusted: true;
  suspicious_content_flagged: boolean;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  eta_minutes: number;
  eta_source: "coordinates" | "fallback_estimated";
  distance_km?: number;
  min_dish_price: number;
  max_dish_price: number;
  matching_dish_count: number;
}

export interface MenuDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  is_available: boolean;
  allergen_metadata_known: boolean;
  diet_compatible: boolean;
  diet_reason?: string;
  allergen_status: "safe" | "blocked" | "unknown";
  allergen_reasons: string[];
  allergen_disclaimer?: string;
  safe_to_order: boolean;
}

function getUserCoords(user: UserProfile | null): Coordinates | null {
  if (user && user.lat != null && user.lng != null) {
    return { lat: user.lat, lng: user.lng };
  }
  return null;
}

function effectiveAllergens(user: UserProfile | null, extra?: readonly string[]): string[] {
  const combined = new Set<string>();
  if (user) {
    for (const a of user.allergens) combined.add(a);
  }
  if (extra) {
    for (const a of extra) combined.add(a);
  }
  return [...combined];
}

export class RestaurantSearchService {
  constructor(private readonly pool: pg.Pool) {}

  async search(
    input: SearchRestaurantsInput,
    user: UserProfile | null,
  ): Promise<{ restaurants: RestaurantSummary[]; total: number; limit: number; offset: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    const city = input.city ?? user?.city;
    if (city) {
      conditions.push(`r.city = $${idx++}`);
      params.push(city);
    }
    if (input.cuisine) {
      conditions.push(`LOWER(r.cuisine) = LOWER($${idx++})`);
      params.push(input.cuisine);
    }
    if (input.price_band !== undefined) {
      conditions.push(`r.price_band = $${idx++}`);
      params.push(input.price_band);
    }
    if (input.min_rating !== undefined) {
      conditions.push(`r.rating >= $${idx++}`);
      params.push(input.min_rating);
    }
    if (input.is_open !== undefined) {
      conditions.push(`r.is_open = $${idx++}`);
      params.push(input.is_open);
    }
    if (input.query) {
      const pattern = `%${input.query.trim().toLowerCase()}%`;
      conditions.push(
        `(LOWER(r.name) LIKE $${idx} OR LOWER(r.cuisine) LIKE $${idx} OR EXISTS (SELECT 1 FROM dishes qd WHERE qd.restaurant_id = r.id AND LOWER(qd.name) LIKE $${idx}))`,
      );
      params.push(pattern);
      idx++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const restaurantsRes = await this.pool.query<RestaurantRow>(
      `SELECT r.* FROM restaurants r ${whereClause} ORDER BY r.is_open DESC, r.rating DESC, r.id ASC`,
      params,
    );

    const restRows = restaurantsRes.rows;
    if (restRows.length === 0) {
      return { restaurants: [], total: 0, limit: input.limit, offset: input.offset };
    }

    const ids = restRows.map((r) => r.id);
    const dishesRes = await this.pool.query<DishRow>(
      `SELECT * FROM dishes WHERE restaurant_id = ANY($1::text[]) AND is_available = TRUE`,
      [ids],
    );

    const dishesByRestaurant = new Map<string, DishRow[]>();
    for (const d of dishesRes.rows) {
      const list = dishesByRestaurant.get(d.restaurant_id) ?? [];
      list.push(d);
      dishesByRestaurant.set(d.restaurant_id, list);
    }

    const activeDiet: Diet | undefined = input.diet ?? user?.diet;
    const declaredAllergens = effectiveAllergens(user, input.exclude_allergens);
    const { normalized: normalizedExcludes } = normalizeAllergens(declaredAllergens);
    const userCoords = getUserCoords(user);
    const hasDishFilters =
      input.diet !== undefined ||
      input.jain_friendly === true ||
      input.max_price !== undefined ||
      input.max_spice !== undefined ||
      (input.exclude_allergens !== undefined && input.exclude_allergens.length > 0) ||
      (input.query !== undefined && input.query.trim().length > 0);

    const summaries: RestaurantSummary[] = [];

    for (const r of restRows) {
      const allDishes = dishesByRestaurant.get(r.id) ?? [];
      const matching = allDishes.filter((d) => {
        if (input.jain_friendly && (!d.jain_friendly || d.veg_type !== "veg")) {
          return false;
        }
        if (activeDiet) {
          const dc = checkDietCompatibility(activeDiet, d);
          if (!dc.allowed) return false;
        }
        if (input.max_price !== undefined && d.price > input.max_price) {
          return false;
        }
        if (input.max_spice !== undefined && d.spice_level > input.max_spice) {
          return false;
        }
        if (declaredAllergens.length > 0) {
          const ac = checkAllergenSafety(declaredAllergens, {
            id: d.id,
            name: d.name,
            veg_type: d.veg_type,
            jain_friendly: d.jain_friendly,
            allergens: d.allergen_metadata_known ? d.allergens : null,
            ingredients: d.ingredients_text,
          });
          if (ac.status !== "safe") return false;
        }
        if (normalizedExcludes.length > 0) {
          const ac2 = checkAllergenSafety(normalizedExcludes, {
            id: d.id,
            name: d.name,
            veg_type: d.veg_type,
            jain_friendly: d.jain_friendly,
            allergens: d.allergen_metadata_known ? d.allergens : null,
            ingredients: d.ingredients_text,
          });
          if (ac2.status !== "safe") return false;
        }
        return true;
      });

      // If caller applied dish-level filters, omit restaurants with zero matching safe dishes.
      if (hasDishFilters && matching.length === 0) {
        continue;
      }

      const poolForStats = matching.length > 0 ? matching : allDishes;
      const minPrice = poolForStats.length > 0 ? Math.min(...poolForStats.map((d) => d.price)) : 0;
      const maxPrice = poolForStats.length > 0 ? Math.max(...poolForStats.map((d) => d.price)) : 0;
      const avgPrep =
        poolForStats.length > 0
          ? Math.round(poolForStats.reduce((s, d) => s + d.prep_minutes, 0) / poolForStats.length)
          : 20;

      const eta = calculateEta(avgPrep, { lat: r.lat, lng: r.lng }, userCoords);
      if (input.max_eta_minutes !== undefined && eta.totalMinutes > input.max_eta_minutes) {
        continue;
      }

      const inspected = inspectUntrustedText(r.description);
      summaries.push({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        description_untrusted: true,
        suspicious_content_flagged: r.suspicious_content || inspected.suspiciousPromptInjection,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        open_hours: r.open_hours,
        is_open: r.is_open,
        price_band: r.price_band,
        eta_minutes: eta.totalMinutes,
        eta_source: eta.source,
        ...(eta.distanceKm !== undefined ? { distance_km: eta.distanceKm } : {}),
        min_dish_price: minPrice,
        max_dish_price: maxPrice,
        matching_dish_count: matching.length,
      });
    }

    const total = summaries.length;
    const paged = summaries.slice(input.offset, input.offset + input.limit);
    return { restaurants: paged, total, limit: input.limit, offset: input.offset };
  }

  async getRestaurantById(restaurantId: string, user: UserProfile | null): Promise<RestaurantSummary> {
    const res = await this.pool.query<RestaurantRow>(`SELECT * FROM restaurants WHERE id = $1`, [
      restaurantId,
    ]);
    const r = res.rows[0];
    if (!r) {
      throw new DomainError(404, "RESTAURANT_NOT_FOUND", `Restaurant '${restaurantId}' not found.`);
    }
    const dishesRes = await this.pool.query<DishRow>(
      `SELECT * FROM dishes WHERE restaurant_id = $1 AND is_available = TRUE`,
      [restaurantId],
    );
    const dishes = dishesRes.rows;
    const minPrice = dishes.length > 0 ? Math.min(...dishes.map((d) => d.price)) : 0;
    const maxPrice = dishes.length > 0 ? Math.max(...dishes.map((d) => d.price)) : 0;
    const avgPrep =
      dishes.length > 0
        ? Math.round(dishes.reduce((s, d) => s + d.prep_minutes, 0) / dishes.length)
        : 20;
    const eta = calculateEta(avgPrep, { lat: r.lat, lng: r.lng }, getUserCoords(user));
    const inspected = inspectUntrustedText(r.description);

    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      description_untrusted: true,
      suspicious_content_flagged: r.suspicious_content || inspected.suspiciousPromptInjection,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      open_hours: r.open_hours,
      is_open: r.is_open,
      price_band: r.price_band,
      eta_minutes: eta.totalMinutes,
      eta_source: eta.source,
      ...(eta.distanceKm !== undefined ? { distance_km: eta.distanceKm } : {}),
      min_dish_price: minPrice,
      max_dish_price: maxPrice,
      matching_dish_count: dishes.length,
    };
  }
}

export class MenuService {
  constructor(private readonly pool: pg.Pool) {}

  async getMenu(
    input: GetMenuInput,
    user: UserProfile | null,
  ): Promise<{ restaurant: RestaurantSummary; dishes: MenuDish[]; total: number }> {
    const searchSvc = new RestaurantSearchService(this.pool);
    const restaurant = await searchSvc.getRestaurantById(input.restaurant_id, user);

    const dishesRes = await this.pool.query<DishRow>(
      `SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY rating DESC, price ASC, id ASC`,
      [input.restaurant_id],
    );

    const activeDiet: Diet | undefined = input.diet ?? user?.diet;
    const declaredAllergens = effectiveAllergens(user, input.exclude_allergens);
    const q = input.query?.trim().toLowerCase();

    const mapped: MenuDish[] = [];
    for (const d of dishesRes.rows) {
      if (q && !d.name.toLowerCase().includes(q)) {
        continue;
      }
      if (input.jain_friendly && (!d.jain_friendly || d.veg_type !== "veg")) {
        continue;
      }
      if (input.max_price !== undefined && d.price > input.max_price) {
        continue;
      }
      if (input.max_spice !== undefined && d.spice_level > input.max_spice) {
        continue;
      }

      const dietCheck = activeDiet
        ? checkDietCompatibility(activeDiet, d)
        : { allowed: true as const };

      const allergenCheck = checkAllergenSafety(declaredAllergens, {
        id: d.id,
        name: d.name,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        allergens: d.allergen_metadata_known ? d.allergens : null,
        ingredients: d.ingredients_text,
      });

      const safeToOrder = d.is_available && restaurant.is_open && dietCheck.allowed && allergenCheck.status === "safe";

      mapped.push({
        id: d.id,
        restaurant_id: d.restaurant_id,
        name: d.name,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        spice_level: d.spice_level,
        allergens: d.allergens,
        price: d.price,
        prep_minutes: d.prep_minutes,
        rating: d.rating,
        is_available: d.is_available,
        allergen_metadata_known: d.allergen_metadata_known,
        diet_compatible: dietCheck.allowed,
        ...(dietCheck.reason ? { diet_reason: dietCheck.reason } : {}),
        allergen_status: allergenCheck.status,
        allergen_reasons: allergenCheck.reasons,
        ...(allergenCheck.disclaimer ? { allergen_disclaimer: allergenCheck.disclaimer } : {}),
        safe_to_order: safeToOrder,
      });
    }

    return { restaurant, dishes: mapped, total: mapped.length };
  }
}
