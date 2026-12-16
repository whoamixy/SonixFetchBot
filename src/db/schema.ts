/**
 * Database schema — single source of truth for the PostgreSQL tables.
 *
 * Migration contract: the physical DDL below MUST stay in sync with
 * `drizzle/0000_adorable_raider.sql` (and any later migration). Changing any
 * column, default, constraint or index requires a new migration — do NOT edit
 * this file to "fix" a schema mismatch without a matching migration. There are
 * intentionally NO foreign-key constraints (the app orchestrates referential
 * integrity in code — see services/*). Keep numbering/ordering of columns the
 * same as the migration.
 */
import {
  pgTable,
  serial,
  bigint,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------ status unions */

/** Known values for the `users.role` column (stored as text; admins may only be user | admin). */
export type UserRole = "user" | "admin";
/** Known values for the `users.status` column. */
export type UserStatus = "active" | "restricted";
/** Known values for the `users.quality` column (seeded/validated against QUALITY_CHOICES in lib/quality.ts). */
export type QualityValue = "original" | "320" | "192" | "128";
/** Known values for the `users.format` column. */
export type UserFormat = "original" | "mp3";
/** Known lifecycle values for the `downloads.status` column. */
export type DownloadStatus = "queued" | "processing" | "done" | "failed" | "cancelled";
/** Known queue stages written by the worker (report/reportProgress in worker/processor.ts). */
export type DownloadStage =
  | "queued"
  | "starting"
  | "cached"
  | "authorizing"
  | "downloading"
  | "validating"
  | "tagging"
  | "converting"
  | "uploading"
  | "retrying"
  | "done"
  | "failed"
  | "cancelled";
/** Download origin (who started the job). */
export type DownloadSource = "bot" | "miniapp";
/** Known values for `payments.kind`. */
export type PaymentKind = "premium" | "donation";
/** Known values for `payments.status`. */
export type PaymentStatus = "pending" | "paid" | "refunded" | "failed";
/** Known values for `broadcasts.audience`. */
export type BroadcastAudience = "all" | "premium" | "free" | "active";
/** Known values for `broadcasts.status`. */
export type BroadcastStatus = "draft" | "sending" | "done" | "cancelled";
/** Known values for `logs.level` (kept in sync with lib/log.ts). */
export type LogLevel = "debug" | "info" | "warn" | "error";
/** Known values for `logs.category` (kept in sync with lib/log.ts). */
export type LogCategory = "app" | "error" | "admin" | "download" | "provider" | "security" | "worker" | "payment" | "bot";
/** Known values for `admin_users.role` (see RBAC table in server/admin-routes.ts). */
export type AdminRole = "superadmin" | "admin" | "support";
/** Known values for provider health in `providers.last_status`. */
export type ProviderStatus = "unknown" | "ok" | "error";

/* ----------------------------------------------------------------- tables */

/** Telegram (and guest web) users. */
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    telegramId: bigint("telegram_id", { mode: "number" }).notNull().unique(),
    username: text("username"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    languageCode: text("language_code"),
    role: text("role").notNull().default("user"), // user | admin
    status: text("status").notNull().default("active"), // active | restricted
    restrictedReason: text("restricted_reason"),
    plan: text("plan").notNull().default("free"),
    premiumUntil: timestamp("premium_until", { withTimezone: true }),
    quality: text("quality").notNull().default("320"), // original | 320 | 192 | 128
    format: text("format").notNull().default("original"), // original | mp3
    state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
    isGuest: boolean("is_guest").notNull().default(false),
    botBlocked: boolean("bot_blocked").notNull().default(false),
    showDonor: boolean("show_donor").notNull().default(false),
    customDailyLimit: integer("custom_daily_limit"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("users_last_seen_idx").on(t.lastSeenAt), index("users_plan_idx").on(t.plan)],
);

/** Configurable subscription plans (Free / Premium / ...). `key` is a stable slug used for lookups and invoice payloads. */
export const plans = pgTable("plans", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  dailyLimit: integer("daily_limit").notNull().default(5),
  maxFileMb: integer("max_file_mb").notNull().default(20),
  maxBitrate: integer("max_bitrate").notNull().default(192), // 0 = original
  concurrentJobs: integer("concurrent_jobs").notNull().default(1),
  priority: integer("priority").notNull().default(0),
  priceStars: integer("price_stars").notNull().default(0),
  durationDays: integer("duration_days").notNull().default(30),
  features: jsonb("features").$type<string[]>().notNull().default([]),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** Provider registry rows (enable/disable, config, health). Secrets live in env only. */
export const providers = pgTable("providers", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  priority: integer("priority").notNull().default(10),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  requests: integer("requests").notNull().default(0),
  failures: integer("failures").notNull().default(0),
  lastStatus: text("last_status").notNull().default("unknown"), // unknown | ok | error
  lastError: text("last_error"),
  lastLatencyMs: integer("last_latency_ms"),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
});

/** Track catalogue + central archive (a track is "archived" when file_hash is set). */
export const tracks = pgTable(
  "tracks",
  {
    id: serial("id").primaryKey(),
    provider: text("provider").notNull(),
    externalId: text("external_id").notNull(),
    title: text("title").notNull(),
    artist: text("artist").notNull().default("Unknown artist"),
    album: text("album"),
    durationSec: integer("duration_sec"),
    artworkUrl: text("artwork_url"),
    sourceUrl: text("source_url"),
    previewUrl: text("preview_url"),
    downloadable: boolean("downloadable").notNull().default(false),
    license: text("license"),
    licenseUrl: text("license_url"),
    sourceQuality: text("source_quality"), // honest label, e.g. "MP3 (VBR)"
    fileHash: text("file_hash"),
    filePath: text("file_path"),
    fileSize: integer("file_size"),
    fileFormat: text("file_format"),
    fileBitrate: integer("file_bitrate"),
    telegramFileId: text("telegram_file_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true }),
    downloadCount: integer("download_count").notNull().default(0),
    hidden: boolean("hidden").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tracks_provider_ext_idx").on(t.provider, t.externalId),
    index("tracks_hash_idx").on(t.fileHash),
    index("tracks_downloads_idx").on(t.downloadCount),
  ],
);

/** Download jobs (queue + history). */
export const downloads = pgTable(
  "downloads",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    trackId: integer("track_id").notNull(),
    status: text("status").notNull().default("queued"), // queued | processing | done | failed | cancelled
    stage: text("stage").notNull().default("queued"),
    progress: integer("progress").notNull().default(0),
    quality: text("quality").notNull().default("original"),
    source: text("source").notNull().default("bot"), // bot | miniapp
    chatId: bigint("chat_id", { mode: "number" }),
    statusMessageId: integer("status_message_id"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    error: text("error"),
    priority: integer("priority").notNull().default(0),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    bytes: integer("bytes"),
    resultBitrate: integer("result_bitrate"),
    delivered: boolean("delivered").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("downloads_queue_idx").on(t.status, t.priority, t.runAfter),
    index("downloads_user_idx").on(t.userId, t.createdAt),
  ],
);

/** User-tracked favorites — composite PK (user_id, track_id). */
export const favorites = pgTable(
  "favorites",
  {
    userId: integer("user_id").notNull(),
    trackId: integer("track_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.trackId] })],
);

/** Telegram Stars payments & donations. A row is created `pending` when an invoice is issued. */
export const payments = pgTable(
  "payments",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    kind: text("kind").notNull(), // premium | donation
    planKey: text("plan_key"),
    amount: integer("amount").notNull(),
    currency: text("currency").notNull().default("XTR"),
    nonce: text("nonce").notNull(),
    chargeId: text("charge_id").unique(),
    status: text("status").notNull().default("pending"), // pending | paid | refunded | failed
    donorPublic: boolean("donor_public").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
  },
  (t) => [index("payments_user_idx").on(t.userId), index("payments_status_idx").on(t.status)],
);

/** Global key/value settings (bot texts, plans, providers' non-secret config). */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Bulk broadcast jobs (admin → all/premium/free/active users). */
export const broadcasts = pgTable("broadcasts", {
  id: serial("id").primaryKey(),
  text: text("text").notNull(),
  audience: text("audience").notNull().default("all"), // all | premium | free | active
  status: text("status").notNull().default("draft"), // draft | sending | done | cancelled (a draft with run_at set is scheduled)
  total: integer("total").notNull().default(0),
  sent: integer("sent").notNull().default(0),
  failed: integer("failed").notNull().default(0),
  blocked: integer("blocked").notNull().default(0),
  cursor: integer("cursor").notNull().default(0),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  runAt: timestamp("run_at", { withTimezone: true }),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

/** Structured logs (stdout + DB). `meta` never carries secrets (see lib/log.ts). */
export const logs = pgTable(
  "logs",
  {
    id: serial("id").primaryKey(),
    level: text("level").notNull().default("info"), // debug | info | warn | error
    category: text("category").notNull().default("app"), // app | error | admin | download | provider | security | worker | payment | bot
    message: text("message").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("logs_cat_idx").on(t.category, t.createdAt)],
);

/** Admin dashboard accounts (username/password, RBAC role). */
export const adminUsers = pgTable("admin_users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("admin"), // superadmin | admin | support
  disabled: boolean("disabled").notNull().default(false),
  failedAttempts: integer("failed_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
});

/* ------------------------------------------------------------ row types */

export type User = typeof users.$inferSelect;
export type UserInsert = typeof users.$inferInsert;
export type Plan = typeof plans.$inferSelect;
export type PlanInsert = typeof plans.$inferInsert;
export type Provider = typeof providers.$inferSelect;
export type ProviderInsert = typeof providers.$inferInsert;
export type Track = typeof tracks.$inferSelect;
export type TrackInsert = typeof tracks.$inferInsert;
export type Download = typeof downloads.$inferSelect;
export type DownloadInsert = typeof downloads.$inferInsert;
export type Favorite = typeof favorites.$inferSelect;
export type FavoriteInsert = typeof favorites.$inferInsert;
export type Payment = typeof payments.$inferSelect;
export type PaymentInsert = typeof payments.$inferInsert;
export type Setting = typeof settings.$inferSelect;
export type SettingInsert = typeof settings.$inferInsert;
export type Broadcast = typeof broadcasts.$inferSelect;
export type BroadcastInsert = typeof broadcasts.$inferInsert;
export type Log = typeof logs.$inferSelect;
export type LogInsert = typeof logs.$inferInsert;
export type AdminUser = typeof adminUsers.$inferSelect;
export type AdminUserInsert = typeof adminUsers.$inferInsert;
