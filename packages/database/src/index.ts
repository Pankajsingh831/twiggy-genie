/** Connection string env key for PostgreSQL. */
export const databaseUrlEnv = "DATABASE_URL";

export {
  REPO_ROOT,
  checkDatabaseHealth,
  closeSharedPool,
  getDatabaseUrl,
  getPool,
  getPoolConfig,
  getPoolMetrics,
  getTokenPepper,
  loadEnvFile,
  runMigrations,
  withTransaction,
} from "./db.js";
export type { PoolClient, QueryResultRow } from "./db.js";

export { DomainError, isDomainError } from "./errors.js";

export {
  CACHE_TTLS,
  CacheService,
  MemoryCacheAdapter,
  sharedCache,
} from "./cache.js";
export type { CacheAdapter, CacheMetrics, CacheNamespace } from "./cache.js";

export { importDataset } from "./import.js";
export type { DatasetImportReport, ImportBucketReport } from "./import.js";

export {
  AuthService,
  ProfileService,
  generateOpaqueToken,
  hashPassword,
  hashSecretToken,
  resetLoginAttemptsForTests,
  verifyPassword,
} from "./auth.js";
export type { UserProfile } from "./auth.js";

export { MenuService, RestaurantSearchService } from "./catalogue.js";
export type { DishRow, MenuDish, RestaurantRow, RestaurantSummary } from "./catalogue.js";

export {
  CartService,
  OrderPreviewService,
  OrderService,
  OrderSimulator,
  OrderTrackingService,
} from "./commerce.js";
export type {
  CartItemView,
  CartView,
  OrderItemView,
  OrderPreviewView,
  OrderStatusHistoryView,
  OrderView,
} from "./commerce.js";

export { ConversationService } from "./conversations.js";
export type { ConversationView, MessageView } from "./conversations.js";

export { JobQueueService, computeBackoffMs } from "./jobs.js";
export type { BackgroundJobRow, EnqueueJobInput, JobHandler, JobStatus } from "./jobs.js";

export { RedisCacheAdapter, RedisClient } from "./redis.js";
export type { RedisClientOptions } from "./redis.js";

export {
  BoundedWindowStore,
  LoginAttemptTracker,
  RedisRateLimitStore,
} from "./rate-limit.js";
export type {
  LoginAttemptTrackerOptions,
  RateLimitFailurePolicy,
  RedisRateLimitStoreOptions,
} from "./rate-limit.js";
