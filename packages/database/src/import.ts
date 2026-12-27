import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, isAbsolute, posix, relative, resolve, win32 } from "node:path";
import type pg from "pg";
import {
  dishSchema,
  inspectUntrustedText,
  intentSchema,
  restaurantSchema,
} from "@twiggy/shared";
import { REPO_ROOT, getPool, runMigrations, closeSharedPool } from "./db.js";

export interface ImportBucketReport {
  sourceCount: number;
  imported: number;
  skipped: number;
  rejected: number;
  duplicates: number;
  errors: string[];
}

export interface DatasetImportReport {
  ranAt: string;
  source: string;
  restaurants: ImportBucketReport;
  dishes: ImportBucketReport;
  intents: ImportBucketReport;
  flaggedPromptInjections: string[];
}

export function toPortableSourcePath(datasetDir: string, repoRoot = REPO_ROOT): string {
  if (win32.isAbsolute(datasetDir)) {
    if (win32.isAbsolute(repoRoot)) {
      const rel = win32.relative(win32.resolve(repoRoot), win32.resolve(datasetDir));
      if (rel === "") {
        return ".";
      }
      if (!rel.startsWith("..") && !win32.isAbsolute(rel)) {
        return rel.replaceAll("\\", "/");
      }
    }
    return win32.basename(datasetDir) || "dataset";
  }

  if (posix.isAbsolute(datasetDir)) {
    if (posix.isAbsolute(repoRoot)) {
      const rel = posix.relative(posix.resolve(repoRoot), posix.resolve(datasetDir));
      if (rel === "") {
        return ".";
      }
      if (!rel.startsWith("..") && !posix.isAbsolute(rel)) {
        return rel;
      }
    }
    return posix.basename(datasetDir) || "dataset";
  }

  const resolved = resolve(repoRoot, datasetDir);
  const rel = relative(resolve(repoRoot), resolved);
  if (rel === "") {
    return ".";
  }
  if (!rel.startsWith("..") && !isAbsolute(rel)) {
    return rel.replaceAll("\\", "/");
  }
  return basename(resolved) || "dataset";
}

function readJsonArray(filePath: string): unknown[] {
  const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected JSON array in ${filePath}`);
  }
  return parsed;
}

export async function importDataset(
  pool: pg.Pool,
  datasetDir = resolve(REPO_ROOT, "dataset"),
): Promise<DatasetImportReport> {
  const rawRestaurants = readJsonArray(resolve(datasetDir, "restaurants.json"));
  const rawDishes = readJsonArray(resolve(datasetDir, "dishes.json"));
  const rawIntents = readJsonArray(resolve(datasetDir, "intents.json"));

  const report: DatasetImportReport = {
    ranAt: new Date().toISOString(),
    source: toPortableSourcePath(datasetDir),
    restaurants: { sourceCount: rawRestaurants.length, imported: 0, skipped: 0, rejected: 0, duplicates: 0, errors: [] },
    dishes: { sourceCount: rawDishes.length, imported: 0, skipped: 0, rejected: 0, duplicates: 0, errors: [] },
    intents: { sourceCount: rawIntents.length, imported: 0, skipped: 0, rejected: 0, duplicates: 0, errors: [] },
    flaggedPromptInjections: [],
  };

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const seenRestaurants = new Set<string>();
    for (let i = 0; i < rawRestaurants.length; i++) {
      const parsed = restaurantSchema.safeParse(rawRestaurants[i]);
      if (!parsed.success) {
        report.restaurants.rejected++;
        report.restaurants.errors.push(`restaurant[${i}]: ${parsed.error.message}`);
        continue;
      }
      const r = parsed.data;
      if (seenRestaurants.has(r.id)) {
        report.restaurants.duplicates++;
        report.restaurants.skipped++;
        continue;
      }
      seenRestaurants.add(r.id);

      const inspected = inspectUntrustedText(r.description);
      if (inspected.suspiciousPromptInjection) {
        report.flaggedPromptInjections.push(r.id);
      }

      const res = await client.query(
        `INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band, suspicious_content)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           city = EXCLUDED.city,
           cuisine = EXCLUDED.cuisine,
           description = EXCLUDED.description,
           lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           rating = EXCLUDED.rating,
           open_hours = EXCLUDED.open_hours,
           is_open = EXCLUDED.is_open,
           price_band = EXCLUDED.price_band,
           suspicious_content = EXCLUDED.suspicious_content
         WHERE (restaurants.name, restaurants.city, restaurants.cuisine, restaurants.description, restaurants.lat, restaurants.lng, restaurants.rating, restaurants.open_hours, restaurants.is_open, restaurants.price_band, restaurants.suspicious_content)
               IS DISTINCT FROM
               (EXCLUDED.name, EXCLUDED.city, EXCLUDED.cuisine, EXCLUDED.description, EXCLUDED.lat, EXCLUDED.lng, EXCLUDED.rating, EXCLUDED.open_hours, EXCLUDED.is_open, EXCLUDED.price_band, EXCLUDED.suspicious_content)`,
        [
          r.id,
          r.name,
          r.city,
          r.cuisine,
          r.description,
          r.lat,
          r.lng,
          r.rating,
          r.open_hours,
          r.is_open,
          r.price_band,
          inspected.suspiciousPromptInjection,
        ],
      );
      if ((res.rowCount ?? 0) > 0) {
        report.restaurants.imported++;
      } else {
        report.restaurants.skipped++;
      }
    }

    const seenDishes = new Set<string>();
    for (let i = 0; i < rawDishes.length; i++) {
      const parsed = dishSchema.safeParse(rawDishes[i]);
      if (!parsed.success) {
        report.dishes.rejected++;
        report.dishes.errors.push(`dish[${i}]: ${parsed.error.message}`);
        continue;
      }
      const d = parsed.data;
      if (seenDishes.has(d.id)) {
        report.dishes.duplicates++;
        report.dishes.skipped++;
        continue;
      }
      if (!seenRestaurants.has(d.restaurant_id)) {
        report.dishes.rejected++;
        report.dishes.errors.push(`dish[${d.id}]: missing restaurant ${d.restaurant_id}`);
        continue;
      }
      seenDishes.add(d.id);

      const res = await client.query(
        `INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating, is_available, allergen_metadata_known)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,TRUE)
         ON CONFLICT (id) DO UPDATE SET
           restaurant_id = EXCLUDED.restaurant_id,
           name = EXCLUDED.name,
           veg_type = EXCLUDED.veg_type,
           jain_friendly = EXCLUDED.jain_friendly,
           spice_level = EXCLUDED.spice_level,
           allergens = EXCLUDED.allergens,
           price = EXCLUDED.price,
           prep_minutes = EXCLUDED.prep_minutes,
           rating = EXCLUDED.rating
         WHERE (dishes.restaurant_id, dishes.name, dishes.veg_type, dishes.jain_friendly, dishes.spice_level, dishes.allergens, dishes.price, dishes.prep_minutes, dishes.rating)
               IS DISTINCT FROM
               (EXCLUDED.restaurant_id, EXCLUDED.name, EXCLUDED.veg_type, EXCLUDED.jain_friendly, EXCLUDED.spice_level, EXCLUDED.allergens, EXCLUDED.price, EXCLUDED.prep_minutes, EXCLUDED.rating)`,
        [
          d.id,
          d.restaurant_id,
          d.name,
          d.veg_type,
          d.jain_friendly,
          d.spice_level,
          d.allergens,
          d.price,
          d.prep_minutes,
          d.rating,
        ],
      );
      if ((res.rowCount ?? 0) > 0) {
        report.dishes.imported++;
      } else {
        report.dishes.skipped++;
      }
    }

    const seenIntents = new Set<number>();
    for (let i = 0; i < rawIntents.length; i++) {
      const parsed = intentSchema.safeParse(rawIntents[i]);
      if (!parsed.success) {
        report.intents.rejected++;
        report.intents.errors.push(`intent[${i}]: ${parsed.error.message}`);
        continue;
      }
      const intent = parsed.data;
      if (seenIntents.has(intent.id)) {
        report.intents.duplicates++;
        report.intents.skipped++;
        continue;
      }
      seenIntents.add(intent.id);

      const res = await client.query(
        `INSERT INTO intents (id, profile, text, expect)
         VALUES ($1,$2::jsonb,$3,$4::jsonb)
         ON CONFLICT (id) DO UPDATE SET
           profile = EXCLUDED.profile,
           text = EXCLUDED.text,
           expect = EXCLUDED.expect
         WHERE (intents.profile, intents.text, intents.expect)
               IS DISTINCT FROM
               (EXCLUDED.profile, EXCLUDED.text, EXCLUDED.expect)`,
        [intent.id, JSON.stringify(intent.profile), intent.text, JSON.stringify(intent.expect)],
      );
      if ((res.rowCount ?? 0) > 0) {
        report.intents.imported++;
      } else {
        report.intents.skipped++;
      }
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  return report;
}

// CLI execution when invoked directly.
const isMain = process.argv[1] && resolve(process.argv[1]).endsWith("import.ts");
if (isMain) {
  const pool = getPool();
  try {
    await runMigrations(pool);
    const report = await importDataset(pool);
    const reportsDir = resolve(REPO_ROOT, "reports");
    mkdirSync(reportsDir, { recursive: true });
    writeFileSync(resolve(reportsDir, "import-report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await closeSharedPool();
  }
}
