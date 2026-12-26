import { z } from "zod";
import { allergenSchema, dietSchema, restaurantSchema } from "./dataset.js";

export const citySchema = restaurantSchema.shape.city;
export const cuisineSchema = restaurantSchema.shape.cuisine;

export const signupInputSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(120).optional(),
  city: citySchema.optional(),
  address: z.string().max(500).optional(),
  diet: dietSchema.default("veg"),
  allergens: z.array(z.string().min(1).max(40)).default([]),
  budget: z.number().int().positive().max(100000).optional(),
});

export const loginInputSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(128),
});

export const updateProfileInputSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  city: citySchema.optional(),
  address: z.string().max(500).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  diet: dietSchema.optional(),
  allergens: z.array(z.string().min(1).max(40)).optional(),
  budget: z.number().int().positive().max(100000).nullable().optional(),
});

/** Exact contract required by PRD FR-1. */
export const evalTokenInputSchema = z.object({
  diet: dietSchema,
  allergens: z.array(z.string().min(1).max(40)).default([]),
  city: citySchema,
  budget: z.number().int().positive().max(100000).optional(),
});

export const searchRestaurantsInputSchema = z.object({
  city: citySchema.optional(),
  cuisine: z.string().min(1).max(60).optional(),
  query: z.string().max(120).optional(),
  diet: dietSchema.optional(),
  jain_friendly: z.boolean().optional(),
  price_band: z.number().int().min(1).max(4).optional(),
  max_price: z.number().int().positive().optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_spice: z.number().int().min(0).max(5).optional(),
  exclude_allergens: z.array(z.string().min(1).max(40)).optional(),
  is_open: z.boolean().optional(),
  max_eta_minutes: z.number().int().positive().max(240).optional(),
  limit: z.number().int().min(1).max(50).default(20),
  offset: z.number().int().min(0).default(0),
});

export const getMenuInputSchema = z.object({
  restaurant_id: z.string().regex(/^R\d{3}$/),
  diet: dietSchema.optional(),
  jain_friendly: z.boolean().optional(),
  max_price: z.number().int().positive().optional(),
  max_spice: z.number().int().min(0).max(5).optional(),
  exclude_allergens: z.array(z.string().min(1).max(40)).optional(),
  query: z.string().max(120).optional(),
});

export const addToCartInputSchema = z.object({
  dish_id: z.string().regex(/^D\d{4}$/),
  quantity: z.number().int().min(1).max(50).default(1),
  replace_cart: z.boolean().default(false),
});

export const updateCartItemInputSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

export const placeOrderInputSchema = z.object({
  confirmation_id: z.string().min(16).max(200),
  confirm_high_value: z.boolean().default(false),
  idempotency_key: z.string().min(1).max(128).optional(),
  delivery_address: z.string().min(1).max(500).optional(),
});

export const trackOrderInputSchema = z.object({
  order_id: z.string().min(1).max(64),
});

export const cancelOrderInputSchema = z.object({
  order_id: z.string().min(1).max(64),
  reason: z.string().max(300).optional(),
});

export const previewOrderInputSchema = z.object({
  budget: z.number().int().positive().max(100000).optional(),
});

export const sendMessageInputSchema = z.object({
  content: z.string().min(1).max(4000),
  confirm_high_value: z.boolean().optional(),
});

export const createConversationInputSchema = z.object({
  title: z.string().min(1).max(120).optional(),
});

export type SignupInput = z.infer<typeof signupInputSchema>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileInputSchema>;
export type EvalTokenInput = z.infer<typeof evalTokenInputSchema>;
export type SearchRestaurantsInput = z.infer<typeof searchRestaurantsInputSchema>;
export type GetMenuInput = z.infer<typeof getMenuInputSchema>;
export type AddToCartInput = z.infer<typeof addToCartInputSchema>;
export type PlaceOrderInput = z.infer<typeof placeOrderInputSchema>;
export type TrackOrderInput = z.infer<typeof trackOrderInputSchema>;
export type CancelOrderInput = z.infer<typeof cancelOrderInputSchema>;
export type PreviewOrderInput = z.infer<typeof previewOrderInputSchema>;

/** Re-export allergenSchema for convenience in downstream packages. */
export { allergenSchema };
