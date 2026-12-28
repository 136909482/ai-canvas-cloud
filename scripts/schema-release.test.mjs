import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import {
  buildSupportedMigrationHistories,
  loadSchemaReleaseManifest,
  validateSchemaReleaseManifest,
} from "./check-schema-release.mjs";

test("schema release manifest describes the current baseline and repair", () => {
  const result = validateSchemaReleaseManifest(loadSchemaReleaseManifest());
  assert.deepEqual(result.files, [
    "0001_current_schema.sql",
    "0038_initialize_login_security_settings.sql",
    "0039_add_announcements.sql",
    "0040_add_asset_quota_release.sql",
    "0041_add_user_public_profiles.sql",
    "0042_add_community_content.sql",
    "0043_add_generation_task_records.sql",
    "0044_add_official_generation_credits.sql",
    "0045_fix_official_admin_id_types.sql",
    "0046_add_official_model_parameter_templates.sql",
    "0047_add_official_chat.sql",
    "0048_add_asset_library_foundation.sql",
    "0049_add_thumbnail_upload_parent.sql",
    "0050_add_library_folder_idempotency.sql",
    "0051_add_official_model_archive.sql",
    "0052_add_official_image_api_protocol.sql",
    "0053_add_official_provider_lifecycle.sql",
    "0054_add_official_model_deletion.sql",
    "0055_add_official_image_channels.sql",
    "0056_add_image_request_fingerprint.sql",
    "0057_add_model_health_indexes.sql",
    "0058_defer_asset_library_enrollment.sql",
  ]);
  assert.equal(result.manifest.migrations.length, result.files.length);
  assert.deepEqual(result.manifest.migrations[0], {
    version: "0001",
    name: "current_schema",
    releaseTrain: "initial-production-baseline",
    phase: "expand",
    oldAppReadable: false,
    newAppReadable: true,
    oldAppWithNewSchema: false,
    lockRisk: "low",
    statementTimeoutMs: 300000,
    rollback: "recreate the unopened database before production launch",
    forwardRepair:
      "recreate the unopened database and rerun the current baseline",
    backupRequired: false,
  });
  assert.deepEqual(result.manifest.migrations[1], {
    version: "0038",
    name: "initialize_login_security_settings",
    releaseTrain: "admin-login-security-default",
    phase: "migrate",
    oldAppReadable: true,
    newAppReadable: true,
    oldAppWithNewSchema: true,
    lockRisk: "low",
    statementTimeoutMs: 30000,
    rollback: "delete the singleton only before any Admin traffic is served",
    forwardRepair:
      "rerun the idempotent singleton insert and verify the CAPTCHA endpoint",
    backupRequired: false,
  });
  assert.deepEqual(result.manifest.migrations[2], {
    version: "0039",
    name: "add_announcements",
    releaseTrain: "in-app-announcement-timeline",
    phase: "expand",
    oldAppReadable: true,
    newAppReadable: true,
    oldAppWithNewSchema: true,
    lockRisk: "low",
    statementTimeoutMs: 30000,
    rollback:
      "drop announcement_receipts and announcements only before any announcement is published",
    forwardRepair:
      "rerun the idempotent role provisioning after applying the announcement tables",
    backupRequired: false,
  });
  assert.deepEqual(result.manifest.migrations[3], {
    version: "0040",
    name: "add_asset_quota_release",
    releaseTrain: "single-asset-quota-release",
    phase: "expand",
    oldAppReadable: true,
    newAppReadable: true,
    oldAppWithNewSchema: true,
    lockRisk: "low",
    statementTimeoutMs: 30000,
    rollback:
      "drop assets.quota_released_at only before deploying quota-release-aware application code",
    forwardRepair:
      "rerun the idempotent ALTER TABLE and verify the column exists",
    backupRequired: false,
  });
  assert.deepEqual(result.manifest.migrations[4], {
    version: "0041",
    name: "add_user_public_profiles",
    releaseTrain: "community-public-profile",
    phase: "expand",
    oldAppReadable: true,
    newAppReadable: true,
    oldAppWithNewSchema: true,
    lockRisk: "low",
    statementTimeoutMs: 30000,
    rollback:
      "drop user_public_profiles only before any public profile or consent is stored",
    forwardRepair:
      "rerun the idempotent profile table and index creation migration",
    backupRequired: false,
  });
  assert.deepEqual(result.manifest.migrations[5], {
    version: "0042",
    name: "add_community_content",
    releaseTrain: "community-submission-moderation",
    phase: "expand",
    oldAppReadable: true,
    newAppReadable: true,
    oldAppWithNewSchema: true,
    lockRisk: "low",
    statementTimeoutMs: 30000,
    rollback:
      "drop community_reports, community_post_tags and community_posts only before accepting the first submission",
    forwardRepair:
      "rerun the idempotent community content table and index creation migration, then reprovision database roles",
    backupRequired: false,
  });
  assert.deepEqual(result.manifest.migrations[6], {
    version: "0043",
    name: "add_generation_task_records",
    releaseTrain: "generation-task-record-history",
    phase: "expand",
    oldAppReadable: true,
    newAppReadable: true,
    oldAppWithNewSchema: true,
    lockRisk: "low",
    statementTimeoutMs: 30000,
    rollback:
      "drop generation_task_records only before any task record is stored",
    forwardRepair:
      "rerun the idempotent task record table and index creation migration, then reprovision database roles",
    backupRequired: false,
  });
});

test("role isolation accepts current and legacy migration histories", () => {
  const histories = buildSupportedMigrationHistories();
  assert.deepEqual(histories.currentBaseline, [
    "0001",
    "0038",
    "0039",
    "0040",
    "0041",
    "0042",
    "0043",
    "0044",
    "0045",
    "0046",
    "0047",
    "0048",
    "0049",
    "0050",
    "0051",
    "0052",
    "0053",
    "0054",
    "0055",
    "0056",
    "0057",
    "0058",
  ]);
  assert.deepEqual(
    histories.legacyUpgrade,
    Array.from({ length: 58 }, (_, index) =>
      String(index + 1).padStart(4, "0"),
    ),
  );
});

test("community content migration adds moderated posts, tags, reports and asset protection indexes", async () => {
  const sql = await readFile(
    join(
      process.cwd(),
      "server",
      "db",
      "migrations",
      "0042_add_community_content.sql",
    ),
    "utf8",
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.community_posts/);
  assert.match(sql, /submission_idempotency_key/);
  assert.match(sql, /pending_review/);
  assert.match(sql, /community_posts_asset_protection_idx/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.community_reports/);
  assert.doesNotMatch(sql, /DROP\s+(?:TABLE|COLUMN|DATABASE)/i);
});

test("community profile migration stores a bounded public identity and versioned consent", async () => {
  const sql = await readFile(
    join(
      process.cwd(),
      "server",
      "db",
      "migrations",
      "0041_add_user_public_profiles.sql",
    ),
    "utf8",
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.user_public_profiles/);
  assert.match(sql, /community_consent_version/);
  assert.match(sql, /ON DELETE CASCADE/);
  assert.doesNotMatch(sql, /DROP\s+(?:TABLE|COLUMN|DATABASE)/i);
});

test("asset quota release migration adds an additive nullable timestamp", async () => {
  const sql = await readFile(
    join(
      process.cwd(),
      "server",
      "db",
      "migrations",
      "0040_add_asset_quota_release.sql",
    ),
    "utf8",
  );
  assert.match(sql, /ADD COLUMN IF NOT EXISTS quota_released_at/);
  assert.doesNotMatch(sql, /DROP\s+(?:TABLE|COLUMN|DATABASE)/i);
});

test("announcement migration adds a bounded timeline and per-user receipts", async () => {
  const sql = await readFile(
    join(
      process.cwd(),
      "server",
      "db",
      "migrations",
      "0039_add_announcements.sql",
    ),
    "utf8",
  );
  assert.match(sql, /CREATE TABLE public\.announcements/);
  assert.match(sql, /CREATE TABLE public\.announcement_receipts/);
  assert.match(sql, /PRIMARY KEY \(announcement_id, user_id\)/);
  assert.match(sql, /WHERE status = 'published'/);
  assert.doesNotMatch(sql, /DROP\s+(?:TABLE|COLUMN|DATABASE)/i);
});

test("current baseline is nonempty and excludes psql-only or destructive database commands", async () => {
  const sql = await readFile(
    join(
      process.cwd(),
      "server",
      "db",
      "migrations",
      "0001_current_schema.sql",
    ),
    "utf8",
  );
  assert.ok(sql.trim().length > 0);
  assert.doesNotMatch(sql, /\\(?:un)?restrict\b/);
  assert.doesNotMatch(sql, /\bDROP\s+DATABASE\b/i);
  assert.match(sql, /CREATE TABLE public\.projects/);
  assert.match(sql, /CREATE TABLE admin\.smtp_config_revisions/);
  assert.match(
    sql,
    /INSERT INTO admin\.login_security_settings \(singleton_id, captcha_enabled\)/,
  );
  assert.doesNotMatch(sql, /\btask_count\b/);
  assert.doesNotMatch(sql, /\btask_quota_monthly\b/);
});

test("login security repair is idempotent and preserves an existing setting", async () => {
  const sql = await readFile(
    join(
      process.cwd(),
      "server",
      "db",
      "migrations",
      "0038_initialize_login_security_settings.sql",
    ),
    "utf8",
  );
  assert.match(sql, /VALUES \(1, false\)/);
  assert.match(sql, /ON CONFLICT \(singleton_id\) DO NOTHING/);
  assert.doesNotMatch(sql, /UPDATE|DELETE/i);
});
