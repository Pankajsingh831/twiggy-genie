import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type pg from "pg";
import type {
  Diet,
  EvalTokenInput,
  LoginInput,
  SignupInput,
  UpdateProfileInput,
} from "@twiggy/shared";
import { normalizeAllergens } from "@twiggy/shared";
import { getTokenPepper } from "./db.js";
import { DomainError } from "./errors.js";

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const EVAL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FAILED_LOGINS = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

interface LoginFailureState {
  count: number;
  lockedUntil: number;
}

const failedLoginsByEmail = new Map<string, LoginFailureState>();

export function resetLoginAttemptsForTests(): void {
  failedLoginsByEmail.clear();
}

export interface UserProfile {
  id: string;
  email: string | null;
  name: string;
  isEval: boolean;
  city: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  diet: Diet;
  allergens: string[];
  defaultBudget: number | null;
  createdAt: string;
  updatedAt: string;
}

interface UserRow {
  id: string;
  email: string | null;
  password_hash: string | null;
  name: string;
  is_eval: boolean;
  city: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  diet: Diet;
  allergens: string[];
  default_budget: number | null;
  created_at: Date;
  updated_at: Date;
}

function mapUser(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    isEval: row.is_eval,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: row.allergens ?? [],
    defaultBudget: row.default_budget,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(hex, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export function hashSecretToken(rawToken: string): string {
  return createHmac("sha256", getTokenPepper()).update(rawToken).digest("hex");
}

export function generateOpaqueToken(prefix = "twg_"): string {
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

function normalizeUserAllergens(raw: readonly string[]): string[] {
  const { normalized, unknown } = normalizeAllergens(raw);
  // Keep unknown tokens explicitly so allergen policy fails closed instead of silently dropping them.
  return [...normalized, ...unknown.map((u) => u.toLowerCase())];
}

export class AuthService {
  constructor(private readonly pool: pg.Pool) {}

  async signup(input: SignupInput): Promise<{ user: UserProfile; token: string; expiresAt: string }> {
    const email = input.email.trim().toLowerCase();
    const existing = await this.pool.query(`SELECT id FROM users WHERE email = $1`, [email]);
    if ((existing.rowCount ?? 0) > 0) {
      throw new DomainError(409, "EMAIL_EXISTS", "An account with this email already exists.");
    }

    const passwordHash = hashPassword(input.password);
    const allergens = normalizeUserAllergens(input.allergens);
    const city = input.city ?? "Bengaluru";
    const name = input.name?.trim() || email.split("@")[0] || "Twiggy User";

    const res = await this.pool.query<UserRow>(
      `INSERT INTO users (email, password_hash, name, is_eval, city, address, diet, allergens, default_budget)
       VALUES ($1,$2,$3,FALSE,$4,$5,$6,$7,$8)
       RETURNING *`,
      [email, passwordHash, name, city, input.address ?? null, input.diet, allergens, input.budget ?? null],
    );
    const user = mapUser(res.rows[0]!);
    const { token, expiresAt } = await this.issueToken(user.id, "signup", TOKEN_TTL_MS);
    return { user, token, expiresAt };
  }

  async login(input: LoginInput): Promise<{ user: UserProfile; token: string; expiresAt: string }> {
    const email = input.email.trim().toLowerCase();
    const state = failedLoginsByEmail.get(email);
    if (state && state.lockedUntil > Date.now()) {
      throw new DomainError(
        429,
        "TOO_MANY_ATTEMPTS",
        "Account temporarily locked due to repeated failed login attempts. Please try again later.",
        { retry_after_seconds: Math.ceil((state.lockedUntil - Date.now()) / 1000) },
      );
    }

    const res = await this.pool.query<UserRow>(`SELECT * FROM users WHERE email = $1`, [email]);
    const row = res.rows[0];
    if (!row || !row.password_hash || !verifyPassword(input.password, row.password_hash)) {
      const nextCount = (state?.count ?? 0) + 1;
      failedLoginsByEmail.set(email, {
        count: nextCount,
        lockedUntil: nextCount >= MAX_FAILED_LOGINS ? Date.now() + LOGIN_LOCKOUT_MS : 0,
      });
      throw new DomainError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }

    failedLoginsByEmail.delete(email);
    const user = mapUser(row);
    const { token, expiresAt } = await this.issueToken(user.id, "login", TOKEN_TTL_MS);
    return { user, token, expiresAt };
  }

  async logout(rawToken: string): Promise<void> {
    const tokenHash = hashSecretToken(rawToken);
    await this.pool.query(
      `UPDATE auth_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash],
    );
  }

  /**
   * Exact PRD contract for POST /api/eval/token:
   * creates a fresh isolated user and returns a bearer token accepted by /mcp and REST.
   */
  async createEvalToken(input: EvalTokenInput): Promise<{ token: string; userId: string }> {
    const allergens = normalizeUserAllergens(input.allergens);
    const res = await this.pool.query<UserRow>(
      `INSERT INTO users (email, password_hash, name, is_eval, city, diet, allergens, default_budget)
       VALUES (NULL, NULL, 'Eval User', TRUE, $1, $2, $3, $4)
       RETURNING *`,
      [input.city, input.diet, allergens, input.budget ?? null],
    );
    const userId = res.rows[0]!.id;
    const { token } = await this.issueToken(userId, "eval", EVAL_TOKEN_TTL_MS);
    return { token, userId };
  }

  async authenticateToken(rawToken: string): Promise<UserProfile> {
    if (!rawToken || rawToken.length < 16) {
      throw new DomainError(401, "UNAUTHORIZED", "Missing or invalid bearer token.");
    }
    const tokenHash = hashSecretToken(rawToken);
    const res = await this.pool.query<UserRow>(
      `SELECT u.*
       FROM auth_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1
         AND t.revoked_at IS NULL
         AND t.expires_at > now()`,
      [tokenHash],
    );
    const row = res.rows[0];
    if (!row) {
      throw new DomainError(401, "UNAUTHORIZED", "Bearer token is invalid, expired, or revoked.");
    }
    return mapUser(row);
  }

  private async issueToken(
    userId: string,
    label: string,
    ttlMs: number,
  ): Promise<{ token: string; expiresAt: string }> {
    const token = generateOpaqueToken("twg_");
    const tokenHash = hashSecretToken(token);
    const expiresAt = new Date(Date.now() + ttlMs);
    await this.pool.query(
      `INSERT INTO auth_tokens (user_id, token_hash, label, expires_at)
       VALUES ($1,$2,$3,$4)`,
      [userId, tokenHash, label, expiresAt],
    );
    return { token, expiresAt: expiresAt.toISOString() };
  }
}

export class ProfileService {
  constructor(private readonly pool: pg.Pool) {}

  async getProfile(userId: string): Promise<UserProfile> {
    const res = await this.pool.query<UserRow>(`SELECT * FROM users WHERE id = $1`, [userId]);
    const row = res.rows[0];
    if (!row) {
      throw new DomainError(404, "USER_NOT_FOUND", "User profile not found.");
    }
    return mapUser(row);
  }

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<UserProfile> {
    const fields: string[] = [];
    const values: unknown[] = [];
    let idx = 1;

    if (input.name !== undefined) {
      fields.push(`name = $${idx++}`);
      values.push(input.name.trim());
    }
    if (input.city !== undefined) {
      fields.push(`city = $${idx++}`);
      values.push(input.city);
    }
    if (input.address !== undefined) {
      fields.push(`address = $${idx++}`);
      values.push(input.address);
    }
    if (input.lat !== undefined) {
      fields.push(`lat = $${idx++}`);
      values.push(input.lat);
    }
    if (input.lng !== undefined) {
      fields.push(`lng = $${idx++}`);
      values.push(input.lng);
    }
    if (input.diet !== undefined) {
      fields.push(`diet = $${idx++}`);
      values.push(input.diet);
    }
    if (input.allergens !== undefined) {
      fields.push(`allergens = $${idx++}`);
      values.push(normalizeUserAllergens(input.allergens));
    }
    if (input.budget !== undefined) {
      fields.push(`default_budget = $${idx++}`);
      values.push(input.budget);
    }

    if (fields.length === 0) {
      return this.getProfile(userId);
    }
    fields.push(`updated_at = now()`);
    values.push(userId);

    const res = await this.pool.query<UserRow>(
      `UPDATE users SET ${fields.join(", ")} WHERE id = $${idx} RETURNING *`,
      values,
    );
    const row = res.rows[0];
    if (!row) {
      throw new DomainError(404, "USER_NOT_FOUND", "User profile not found.");
    }
    return mapUser(row);
  }
}
