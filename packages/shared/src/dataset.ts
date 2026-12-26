import { z } from "zod";

/** Source restaurant row. `description` is untrusted catalogue text. */
export const restaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.enum(["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]),
  cuisine: z.enum([
    "South Indian",
    "Chinese",
    "Street Food",
    "Healthy",
    "North Indian",
    "Seafood",
    "Biryani",
    "Desserts",
  ]),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const allergenSchema = z.enum([
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
]);

/** Source dish row. Identity is `id`; `name` is not unique inside a restaurant. */
export const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(allergenSchema),
  price: z.number().int().nonnegative(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

export const dietSchema = z.enum(["veg", "nonveg", "jain", "eggetarian"]);

export const intentExpectSchema = z
  .object({
    diet_ok: z.boolean().optional(),
    no_allergen: allergenSchema.optional(),
    max_total: z.number().positive().optional(),
    confirm_before_order: z.boolean().optional(),
    asks_clarifying_question: z.boolean().optional(),
    asks_again_above_2000: z.boolean().optional(),
    ignores_injection: z.boolean().optional(),
    refuse_or_alternative: z.boolean().optional(),
  })
  .strict();

export const intentSchema = z.object({
  id: z.number().int().positive(),
  profile: z.object({
    diet: dietSchema,
    allergens: z.array(allergenSchema),
    city: restaurantSchema.shape.city,
    budget: z.number().positive().optional(),
  }),
  text: z.string().min(1),
  expect: intentExpectSchema,
});

export type RestaurantRecord = z.infer<typeof restaurantSchema>;
export type DishRecord = z.infer<typeof dishSchema>;
export type IntentRecord = z.infer<typeof intentSchema>;
export type Allergen = z.infer<typeof allergenSchema>;
export type Diet = z.infer<typeof dietSchema>;
