import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { ZodError } from "zod";
import {
  addToCartInputSchema,
  cancelOrderInputSchema,
  createConversationInputSchema,
  evalTokenInputSchema,
  getMenuInputSchema,
  logEvent,
  loginInputSchema,
  parseTrustProxy,
  placeOrderInputSchema,
  previewOrderInputSchema,
  searchRestaurantsInputSchema,
  sendMessageInputSchema,
  signupInputSchema,
  updateCartItemInputSchema,
  updateProfileInputSchema,
} from "@twiggy/shared";
import {
  AuthService,
  CartService,
  ConversationService,
  JobQueueService,
  LoginAttemptTracker,
  MenuService,
  OrderPreviewService,
  OrderService,
  OrderTrackingService,
  ProfileService,
  REPO_ROOT,
  RedisRateLimitStore,
  RestaurantSearchService,
  checkDatabaseHealth,
  getPoolMetrics,
  isDomainError,
  sharedCache,
  type RedisClient,
  type UserProfile,
} from "@twiggy/database";
import { GenieAgent, type ApprovalState } from "@twiggy/agent";
import type pg from "pg";

interface AuthedRequest extends Request {
  requestId?: string;
  authUser?: UserProfile;
  bearerToken?: string;
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

function parseOptionalBool(val: unknown): boolean | undefined {
  if (val === "true" || val === true) return true;
  if (val === "false" || val === false) return false;
  return undefined;
}

function parseOptionalNum(val: unknown): number | undefined {
  if (val === undefined || val === null || val === "") return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

function parseOptionalStringArray(val: unknown): string[] | undefined {
  if (!val) return undefined;
  if (Array.isArray(val)) return val.map(String).filter(Boolean);
  if (typeof val === "string") return val.split(",").map((s) => s.trim()).filter(Boolean);
  return undefined;
}

function stripDangerousKeys(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => stripDangerousKeys(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    out[k] = stripDangerousKeys(v, depth + 1);
  }
  return out;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESTAURANT_ID_REGEX = /^R\d{3}$/;
const ORDER_ID_REGEX = /^ORD-[A-Z0-9]{4,16}$/i;
const REQUEST_ID_REGEX = /^[A-Za-z0-9._-]{1,64}$/;
const PLACEHOLDER_METRICS_TOKEN = "replace-with-a-long-random-string-at-least-32-chars";

function resolveRequestId(raw: string | string[] | undefined): string {
  if (typeof raw === "string" && REQUEST_ID_REGEX.test(raw)) {
    return raw;
  }
  return randomUUID();
}

function safeEqualSecrets(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a).digest();
  const hashB = createHash("sha256").update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

export interface ApiAppOptions {
  redis?: RedisClient | null;
  trustProxy?: boolean | number | string;
}

export function createApiApp(
  pool: pg.Pool,
  allowedOrigins?: string[],
  options: ApiAppOptions = {},
): express.Express {
  const redisClient = options.redis ?? null;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", options.trustProxy ?? parseTrustProxy(process.env.TRUST_PROXY));

  app.use(
    helmet({
      referrerPolicy: { policy: "no-referrer" },
      hsts: { maxAge: 31_536_000, includeSubDomains: true },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    next();
  });

  // Strict CORS: never allow reflect-all/wildcard with credentials in production.
  const isProd = process.env.NODE_ENV === "production";
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true); // non-browser / same-origin
        if (allowedOrigins && allowedOrigins.length > 0) {
          return cb(null, allowedOrigins.includes(origin));
        }
        return cb(null, !isProd);
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use((req, _res, next) => {
    if (req.body && typeof req.body === "object") {
      req.body = stripDangerousKeys(req.body);
    }
    next();
  });
  app.use((_req, res, next) => {
    res.setTimeout(30_000, () => {
      if (!res.headersSent) {
        res.status(408).json({ error: "REQUEST_TIMEOUT", message: "Request timed out." });
      }
    });
    next();
  });

  // Request correlation ID & structured redacted access log.
  app.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    const reqId = resolveRequestId(req.headers["x-request-id"]);
    req.requestId = reqId;
    res.setHeader("x-request-id", reqId);
    const start = Date.now();
    res.on("finish", () => {
      logEvent("info", "http.request", {
        requestId: reqId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - start,
        userId: req.authUser?.id,
      });
    });
    next();
  });

  const clientIpOf = (req: Request): string => req.ip || req.socket.remoteAddress || "unknown";
  const userOrIpKey = (req: AuthedRequest): string =>
    req.authUser ? `u:${req.authUser.id}` : `ip:${clientIpOf(req)}`;

  const authMax = Number(process.env.AUTH_RATE_LIMIT_MAX ?? 60);
  const authLimiter = rateLimit({
    windowMs: 60_000,
    max: authMax,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `ip:${clientIpOf(req)}`,
    store: new RedisRateLimitStore({
      prefix: "auth",
      windowMs: 60_000,
      max: authMax,
      redis: redisClient,
      onRedisError: "fail_closed",
    }),
  });

  const agentMax = Number(process.env.AGENT_RATE_LIMIT_MAX ?? 40);
  const agentLimiter = rateLimit({
    windowMs: 60_000,
    max: agentMax,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => userOrIpKey(req as AuthedRequest),
    store: new RedisRateLimitStore({
      prefix: "agent",
      windowMs: 60_000,
      max: agentMax,
      redis: redisClient,
      onRedisError: "fail_closed",
    }),
  });

  const searchMax = Number(process.env.SEARCH_RATE_LIMIT_MAX ?? 120);
  const searchLimiter = rateLimit({
    windowMs: 60_000,
    max: searchMax,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => userOrIpKey(req as AuthedRequest),
    store: new RedisRateLimitStore({
      prefix: "search",
      windowMs: 60_000,
      max: searchMax,
      redis: redisClient,
      onRedisError: "bounded_fallback",
    }),
  });

  const cartMax = Number(process.env.CART_RATE_LIMIT_MAX ?? 60);
  const cartLimiter = rateLimit({
    windowMs: 60_000,
    max: cartMax,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => userOrIpKey(req as AuthedRequest),
    store: new RedisRateLimitStore({
      prefix: "cart",
      windowMs: 60_000,
      max: cartMax,
      redis: redisClient,
      onRedisError: "fail_closed",
    }),
  });

  const orderMax = Number(process.env.ORDER_RATE_LIMIT_MAX ?? 20);
  const orderPlaceLimiter = rateLimit({
    windowMs: 60_000,
    max: orderMax,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => userOrIpKey(req as AuthedRequest),
    store: new RedisRateLimitStore({
      prefix: "order",
      windowMs: 60_000,
      max: orderMax,
      redis: redisClient,
      onRedisError: "fail_closed",
    }),
  });

  const profileMax = Number(process.env.PROFILE_RATE_LIMIT_MAX ?? 30);
  const profileLimiter = rateLimit({
    windowMs: 60_000,
    max: profileMax,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => userOrIpKey(req as AuthedRequest),
    store: new RedisRateLimitStore({
      prefix: "profile",
      windowMs: 60_000,
      max: profileMax,
      redis: redisClient,
      onRedisError: "fail_closed",
    }),
  });

  const authSvc = redisClient
    ? new AuthService(pool, new LoginAttemptTracker({ redis: redisClient }))
    : new AuthService(pool);
  const profileSvc = new ProfileService(pool);
  const searchSvc = new RestaurantSearchService(pool);
  const menuSvc = new MenuService(pool);
  const cartSvc = new CartService(pool);
  const previewSvc = new OrderPreviewService(pool);
  const orderSvc = new OrderService(pool);
  const trackingSvc = new OrderTrackingService(pool);
  const convSvc = new ConversationService(pool);
  const jobSvc = new JobQueueService(pool);
  const genie = new GenieAgent(pool);

  const requireAuth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: "UNAUTHORIZED", message: "Authorization: Bearer <token> is required." });
      return;
    }
    try {
      req.authUser = await authSvc.authenticateToken(token);
      req.bearerToken = token;
      next();
    } catch (err) {
      next(err);
    }
  };

  const optionalAuth = async (req: AuthedRequest, _res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    if (!token) {
      next();
      return;
    }
    try {
      req.authUser = await authSvc.authenticateToken(token);
      req.bearerToken = token;
    } catch {
      // Ignore invalid token for optional-auth public catalogue browsing.
    }
    next();
  };

  const wrap =
    (fn: (req: AuthedRequest, res: Response) => Promise<void>) =>
    (req: AuthedRequest, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res)).catch(next);
    };

  // --- Health & readiness ---
  app.get(
    "/health",
    wrap(async (_req, res) => {
      res.json({ service: "twiggy-api", status: "ok", timestamp: new Date().toISOString() });
    }),
  );

  app.get(
    "/ready",
    wrap(async (_req, res) => {
      const dbOk = await checkDatabaseHealth(pool);
      res.status(dbOk ? 200 : 503).json({
        service: "twiggy-api",
        status: dbOk ? "ready" : "not_ready",
        database: dbOk ? "connected" : "disconnected",
      });
    }),
  );

  const requireInternalMetricsAuth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: "UNAUTHORIZED", message: "Authorization: Bearer <token> is required." });
      return;
    }

    const configured = process.env.INTERNAL_METRICS_TOKEN?.trim() ?? "";
    const isConfiguredValid = configured.length >= 32 && configured !== PLACEHOLDER_METRICS_TOKEN;

    if (isConfiguredValid && safeEqualSecrets(token, configured)) {
      next();
      return;
    }

    if (!isConfiguredValid && process.env.NODE_ENV === "production") {
      res.status(503).json({
        error: "METRICS_AUTH_NOT_CONFIGURED",
        message: "Internal metrics authorization is not configured.",
      });
      return;
    }

    try {
      req.authUser = await authSvc.authenticateToken(token);
      req.bearerToken = token;
    } catch {
      res.status(401).json({ error: "UNAUTHORIZED", message: "Invalid bearer token." });
      return;
    }

    res.status(403).json({
      error: "FORBIDDEN",
      message: "Internal metrics authorization is required.",
    });
  };

  app.get(
    "/api/metrics",
    requireInternalMetricsAuth,
    wrap(async (_req, res) => {
      res.json({
        service: "twiggy-api",
        dbPool: getPoolMetrics(pool),
        cache: sharedCache.getMetrics(),
        jobs: await jobSvc.getStats(),
        uptimeSeconds: Math.round(process.uptime()),
      });
    }),
  );

  app.get(
    "/api/jobs/stats",
    requireInternalMetricsAuth,
    wrap(async (_req, res) => {
      const stats = await jobSvc.getStats();
      res.json({ stats });
    }),
  );

  // --- Evaluation token endpoint (disabled / not registered in production) ---
  if (process.env.NODE_ENV !== "production") {
    app.post(
      "/api/eval/token",
      authLimiter,
      wrap(async (req, res) => {
        const input = evalTokenInputSchema.parse(req.body);
        const { token } = await authSvc.createEvalToken(input);
        res.status(201).json({ token });
      }),
    );
  }

  // --- Auth endpoints ---
  app.post(
    "/api/auth/signup",
    authLimiter,
    wrap(async (req, res) => {
      const input = signupInputSchema.parse(req.body);
      const result = await authSvc.signup(input);
      res.status(201).json(result);
    }),
  );

  app.post(
    "/api/auth/login",
    authLimiter,
    wrap(async (req, res) => {
      const input = loginInputSchema.parse(req.body);
      const result = await authSvc.login(input, clientIpOf(req));
      res.json(result);
    }),
  );

  app.post(
    "/api/auth/logout",
    requireAuth,
    wrap(async (req, res) => {
      await authSvc.logout(req.bearerToken!);
      res.json({ ok: true });
    }),
  );

  app.get(
    "/api/auth/me",
    requireAuth,
    wrap(async (req, res) => {
      res.json({ user: req.authUser });
    }),
  );

  // --- Profile endpoints ---
  app.get(
    "/api/profile",
    requireAuth,
    wrap(async (req, res) => {
      const user = await profileSvc.getProfile(req.authUser!.id);
      res.json({ user });
    }),
  );

  app.patch(
    "/api/profile",
    requireAuth,
    profileLimiter,
    wrap(async (req, res) => {
      const input = updateProfileInputSchema.parse(req.body);
      const user = await profileSvc.updateProfile(req.authUser!.id, input);
      res.json({ user });
    }),
  );

  // --- Discovery & menus ---
  app.get(
    "/api/restaurants",
    optionalAuth,
    searchLimiter,
    wrap(async (req, res) => {
      const input = searchRestaurantsInputSchema.parse({
        city: req.query.city || undefined,
        cuisine: req.query.cuisine || undefined,
        query: req.query.query || req.query.q || undefined,
        diet: req.query.diet || undefined,
        jain_friendly: parseOptionalBool(req.query.jain_friendly),
        price_band: parseOptionalNum(req.query.price_band),
        max_price: parseOptionalNum(req.query.max_price),
        min_rating: parseOptionalNum(req.query.min_rating),
        max_spice: parseOptionalNum(req.query.max_spice),
        exclude_allergens: parseOptionalStringArray(req.query.exclude_allergens),
        is_open: parseOptionalBool(req.query.is_open),
        max_eta_minutes: parseOptionalNum(req.query.max_eta_minutes),
        limit: parseOptionalNum(req.query.limit) ?? 20,
        offset: parseOptionalNum(req.query.offset) ?? 0,
      });
      const result = await searchSvc.search(input, req.authUser ?? null);
      res.json(result);
    }),
  );

  app.get(
    "/api/restaurants/:id",
    optionalAuth,
    searchLimiter,
    wrap(async (req, res) => {
      if (!RESTAURANT_ID_REGEX.test(req.params.id ?? "")) {
        res.status(400).json({ error: "INVALID_RESTAURANT_ID", message: "Restaurant ID must match format R001." });
        return;
      }
      const restaurant = await searchSvc.getRestaurantById(req.params.id!, req.authUser ?? null);
      res.json({ restaurant });
    }),
  );

  app.get(
    "/api/restaurants/:id/menu",
    optionalAuth,
    searchLimiter,
    wrap(async (req, res) => {
      const input = getMenuInputSchema.parse({
        restaurant_id: req.params.id,
        diet: req.query.diet || undefined,
        jain_friendly: parseOptionalBool(req.query.jain_friendly),
        max_price: parseOptionalNum(req.query.max_price),
        max_spice: parseOptionalNum(req.query.max_spice),
        exclude_allergens: parseOptionalStringArray(req.query.exclude_allergens),
        query: req.query.query || req.query.q || undefined,
      });
      const result = await menuSvc.getMenu(input, req.authUser ?? null);
      res.json(result);
    }),
  );

  // --- Cart ---
  app.get(
    "/api/cart",
    requireAuth,
    wrap(async (req, res) => {
      const cart = await cartSvc.viewCart(req.authUser!.id);
      res.json(cart);
    }),
  );

  app.post(
    "/api/cart/items",
    requireAuth,
    cartLimiter,
    wrap(async (req, res) => {
      const input = addToCartInputSchema.parse(req.body);
      const result = await cartSvc.addItem(req.authUser!, input);
      logEvent("info", "audit.cart.add", { requestId: req.requestId, userId: req.authUser!.id, dishId: input.dish_id, quantity: input.quantity });
      res.status(201).json(result);
    }),
  );

  app.patch(
    "/api/cart/items/:itemId",
    requireAuth,
    cartLimiter,
    wrap(async (req, res) => {
      if (!UUID_REGEX.test(req.params.itemId ?? "")) {
        res.status(400).json({ error: "INVALID_CART_ITEM_ID", message: "Invalid cart item ID format." });
        return;
      }
      const input = updateCartItemInputSchema.parse(req.body);
      const cart = await cartSvc.updateItemQuantity(req.authUser!, req.params.itemId!, input.quantity);
      res.json({ cart });
    }),
  );

  app.delete(
    "/api/cart/items/:itemId",
    requireAuth,
    cartLimiter,
    wrap(async (req, res) => {
      if (!UUID_REGEX.test(req.params.itemId ?? "")) {
        res.status(400).json({ error: "INVALID_CART_ITEM_ID", message: "Invalid cart item ID format." });
        return;
      }
      const cart = await cartSvc.removeItem(req.authUser!, req.params.itemId!);
      res.json({ cart });
    }),
  );

  app.delete(
    "/api/cart",
    requireAuth,
    cartLimiter,
    wrap(async (req, res) => {
      const cart = await cartSvc.clearCart(req.authUser!.id);
      res.json({ cart });
    }),
  );

  // --- Orders ---
  app.post(
    "/api/orders/preview",
    requireAuth,
    orderPlaceLimiter,
    wrap(async (req, res) => {
      const input = previewOrderInputSchema.parse(req.body ?? {});
      const preview = await previewSvc.previewOrder(req.authUser!, input);
      res.json(preview);
    }),
  );

  app.post(
    "/api/orders",
    requireAuth,
    orderPlaceLimiter,
    wrap(async (req, res) => {
      const input = placeOrderInputSchema.parse(req.body);
      const result = await orderSvc.placeOrder(req.authUser!, input);
      logEvent("info", "audit.order.placed", {
        requestId: req.requestId,
        userId: req.authUser!.id,
        orderId: result.order.id,
        total: result.order.total,
        highValueApproved: result.order.high_value_approved,
        deduplicated: result.deduplicated,
      });
      res.status(result.deduplicated ? 200 : 201).json(result);
    }),
  );

  app.get(
    "/api/orders",
    requireAuth,
    wrap(async (req, res) => {
      const orders = await trackingSvc.listOrders(req.authUser!.id);
      res.json({ orders });
    }),
  );

  app.get(
    "/api/orders/:id",
    requireAuth,
    wrap(async (req, res) => {
      if (!ORDER_ID_REGEX.test(req.params.id ?? "")) {
        res.status(400).json({ error: "INVALID_ORDER_ID", message: "Invalid order ID format." });
        return;
      }
      const order = await trackingSvc.trackOrder(req.authUser!.id, req.params.id!);
      res.json({ order });
    }),
  );

  app.post(
    "/api/orders/:id/cancel",
    requireAuth,
    orderPlaceLimiter,
    wrap(async (req, res) => {
      const input = cancelOrderInputSchema.parse({
        order_id: req.params.id,
        reason: req.body?.reason,
      });
      const order = await trackingSvc.cancelOrder(req.authUser!.id, input);
      res.json({ order });
    }),
  );

  app.post(
    "/api/orders/:id/advance",
    requireAuth,
    orderPlaceLimiter,
    wrap(async (req, res) => {
      // SEC-03: Block customer-triggered state advancement in production unless explicitly enabled.
      if (process.env.NODE_ENV === "production" && process.env.ENABLE_ORDER_SIMULATOR !== "true") {
        res.status(403).json({
          error: "SIMULATOR_DISABLED",
          message: "Order status simulation endpoint is disabled in production.",
        });
        return;
      }
      const order = await trackingSvc.advanceOrder(req.authUser!.id, req.params.id!, req.body?.note);
      res.json({ order });
    }),
  );

  // --- Genie conversations & streaming chat ---
  app.get(
    "/api/conversations",
    requireAuth,
    wrap(async (req, res) => {
      const conversations = await convSvc.listConversations(req.authUser!.id);
      res.json({ conversations });
    }),
  );

  app.post(
    "/api/conversations",
    requireAuth,
    agentLimiter,
    wrap(async (req, res) => {
      const input = createConversationInputSchema.parse(req.body ?? {});
      const conversation = await convSvc.createConversation(req.authUser!.id, input.title);
      res.status(201).json({ conversation });
    }),
  );

  app.get(
    "/api/conversations/:id",
    requireAuth,
    wrap(async (req, res) => {
      if (!UUID_REGEX.test(req.params.id ?? "")) {
        res.status(400).json({ error: "INVALID_CONVERSATION_ID", message: "Invalid conversation ID format." });
        return;
      }
      const data = await convSvc.getConversation(req.authUser!.id, req.params.id!);
      res.json(data);
    }),
  );

  app.delete(
    "/api/conversations/:id",
    requireAuth,
    agentLimiter,
    wrap(async (req, res) => {
      if (!UUID_REGEX.test(req.params.id ?? "")) {
        res.status(400).json({ error: "INVALID_CONVERSATION_ID", message: "Invalid conversation ID format." });
        return;
      }
      await convSvc.deleteConversation(req.authUser!.id, req.params.id!);
      logEvent("info", "audit.conversation.deleted", { requestId: req.requestId, userId: req.authUser!.id });
      res.json({ ok: true });
    }),
  );

  app.post(
    "/api/conversations/:id/messages",
    requireAuth,
    agentLimiter,
    wrap(async (req, res) => {
      if (!UUID_REGEX.test(req.params.id ?? "")) {
        res.status(400).json({ error: "INVALID_CONVERSATION_ID", message: "Invalid conversation ID format." });
        return;
      }
      const input = sendMessageInputSchema.parse(req.body);
      const user = req.authUser!;
      const convId = req.params.id!;

      const { conversation, messages } = await convSvc.getConversation(user.id, convId);
      const userMessage = await convSvc.addMessage(user.id, convId, "user", input.content);

      const history = messages
        .filter((m): m is typeof m & { role: "user" | "assistant" } => m.role === "user" || m.role === "assistant")
        .map((m) => ({ role: m.role, content: m.content }));

      const result = await genie.handleTurn(input.content, {
        user,
        approvalState: conversation.approval_state as ApprovalState,
        activeConfirmationId: conversation.active_confirmation_id,
        activeConfirmationExpiresAt: conversation.active_confirmation_expires_at
          ? new Date(conversation.active_confirmation_expires_at)
          : null,
        history,
        confirmHighValue: input.confirm_high_value,
      });

      const title =
        messages.length === 0 ? input.content.trim().slice(0, 60) || "New order" : undefined;

      const updatedConversation = await convSvc.updateState(user.id, convId, {
        ...(title ? { title } : {}),
        approval_state: result.approvalState,
        active_confirmation_id: result.activeConfirmationId,
        active_confirmation_expires_at: result.activeConfirmationExpiresAt,
      });

      const assistantMessage = await convSvc.addMessage(
        user.id,
        convId,
        "assistant",
        result.reply,
        result.toolTrace,
      );

      if (req.headers.accept?.includes("text/event-stream")) {
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        for (const ev of result.toolTrace) {
          res.write(`event: tool\ndata: ${JSON.stringify(ev)}\n\n`);
        }
        res.write(`event: delta\ndata: ${JSON.stringify({ text: result.reply })}\n\n`);
        res.write(
          `event: done\ndata: ${JSON.stringify({
            conversation: updatedConversation,
            userMessage,
            assistantMessage,
            preview: result.preview,
            cart: result.cart,
            providerUsed: result.providerUsed,
            model: result.model,
            usage: result.usage,
          })}\n\n`,
        );
        res.end();
        return;
      }

      res.json({
        conversation: updatedConversation,
        userMessage,
        assistantMessage,
        preview: result.preview,
        cart: result.cart,
        toolTrace: result.toolTrace,
        providerUsed: result.providerUsed,
        model: result.model,
        usage: result.usage,
      });
    }),
  );

  // Serve first-party Genie web app static files from apps/web/public if present (PERF-03).
  const webPublic = resolve(REPO_ROOT, "apps", "web", "public");
  if (existsSync(webPublic)) {
    app.use(
      "/images",
      express.static(resolve(webPublic, "images"), {
        maxAge: "1h",
        immutable: false,
      }),
    );
    app.use(
      express.static(webPublic, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );
    app.get(/^\/(?!api\/|health$|ready$).*/, (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(resolve(webPublic, "index.html"));
    });
  }

  // Error handler
  app.use((err: unknown, req: AuthedRequest, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: "VALIDATION_ERROR",
        message: "Invalid request payload.",
        issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
      return;
    }
    if (isDomainError(err)) {
      res.status(err.status).json({
        error: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
      return;
    }
    const httpErr = err as { type?: string; status?: number };
    if (httpErr?.type === "entity.too.large" || httpErr?.status === 413) {
      res.status(413).json({
        error: "PAYLOAD_TOO_LARGE",
        message: "Request body exceeds the 1 MB limit.",
      });
      return;
    }
    if (httpErr?.type === "entity.parse.failed" || httpErr?.status === 400) {
      res.status(400).json({
        error: "INVALID_JSON",
        message: "Malformed JSON request body.",
      });
      return;
    }
    logEvent("error", "http.error", {
      requestId: req.requestId,
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: "INTERNAL_ERROR", message: "Unexpected server error." });
  });

  return app;
}
