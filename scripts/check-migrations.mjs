import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const migrationsDir = join(process.cwd(), "server", "db", "migrations");
const migrationPattern = /^(\d{4})_([a-z0-9_]+)\.sql$/;

function readDotEnv() {
  const envPath = join(process.cwd(), ".env");
  if (!existsSync(envPath)) return;

  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex <= 0) continue;
    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();
    process.env[key] ??= value.replace(/^"(.*)"$/, "$1");
  }
}

function loadMigrations() {
  const files = readdirSync(migrationsDir)
    .filter((fileName) => fileName.endsWith(".sql"))
    .sort();
  assert.deepEqual(files, [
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
  return files.map((fileName) => {
    const match = migrationPattern.exec(fileName);
    assert.ok(match);
    const sql = readFileSync(join(migrationsDir, fileName), "utf8").trim();
    assert.ok(sql.length > 0, `${fileName} must not be empty`);
    assert.doesNotMatch(sql, /\\(?:un)?restrict\b/);
    assert.doesNotMatch(sql, /\bDROP\s+DATABASE\b/i);
    return { fileName, version: match[1], name: match[2], sql };
  });
}

function isolatedBaselineSql(sql, publicSchema, adminSchema) {
  return sql
    .replace("CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;", "")
    .replace("CREATE SCHEMA admin;", `CREATE SCHEMA "${adminSchema}";`)
    .replaceAll("admin.", `"${adminSchema}".`)
    .replaceAll("public.", `"${publicSchema}".`);
}

async function tableNames(client, schema) {
  const result = await client.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = $1 AND table_type = 'BASE TABLE'
     ORDER BY table_name`,
    [schema],
  );
  return result.rows.map((row) => row.table_name);
}

async function constraintNames(client, schemas) {
  const result = await client.query(
    `SELECT conname FROM pg_constraint c
     JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE n.nspname = ANY($1::text[])`,
    [schemas],
  );
  return new Set(result.rows.map((row) => row.conname));
}

async function triggerNames(client, schema) {
  const result = await client.query(
    `SELECT trigger_name FROM information_schema.triggers
     WHERE trigger_schema = $1`,
    [schema],
  );
  return new Set(result.rows.map((row) => row.trigger_name));
}

async function columnNames(client, schema, table) {
  const result = await client.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = $2`,
    [schema, table],
  );
  return new Set(result.rows.map((row) => row.column_name));
}

readDotEnv();
const [
  baseline,
  loginSecurityRepair,
  announcementsMigration,
  assetQuotaReleaseMigration,
  communityProfileMigration,
  communityContentMigration,
  generationRecordsMigration,
  officialGenerationMigration,
  officialAdminTypesMigration,
  officialParameterTemplatesMigration,
  officialChatMigration,
  assetLibraryMigration,
  thumbnailUploadMigration,
  libraryFolderMigration,
  officialModelArchiveMigration,
  imageProtocolMigration,
  providerLifecycleMigration,
  modelDeletionMigration,
  imageChannelsMigration,
  imageFingerprintMigration,
  modelHealthMigration,
  deferredAssetEnrollmentMigration,
] = loadMigrations();
const databaseUrl =
  process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    "Missing MIGRATION_DATABASE_URL or DATABASE_URL. Migration tests require a disposable PostgreSQL database.",
  );
}

const suffix = randomUUID().replaceAll("-", "");
const publicSchema = `baseline_public_${suffix}`;
const adminSchema = `baseline_admin_${suffix}`;
const client = new pg.Client({ connectionString: databaseUrl });

const expectedPublicTables = [
  "account",
  "account_erasure_jobs",
  "asset_references",
  "asset_uploads",
  "assets",
  "auth_audit_events",
  "auth_devices",
  "generation_telemetry",
  "migration_exports",
  "migration_import_asset_uploads",
  "migration_imports",
  "object_storage_config_publications",
  "password_reset_email_challenges",
  "project_changes",
  "project_edges",
  "project_nodes",
  "project_snapshots",
  "projects",
  "registration_email_challenges",
  "session",
  "site_config_publications",
  "smtp_config_publications",
  "user",
  "verification",
  "workspace_members",
  "workspace_user_state",
  "workspaces",
];

const expectedAdminTables = [
  "account",
  "audit_events",
  "login_captcha_challenges",
  "login_security_settings",
  "object_storage_config_current",
  "object_storage_config_revisions",
  "object_storage_test_attempts",
  "session",
  "site_assets",
  "site_config_current",
  "site_config_revisions",
  "smtp_config_current",
  "smtp_config_revisions",
  "smtp_test_attempts",
  "two_factor",
  "user",
  "verification",
];

try {
  await client.connect();
  await client.query(
    "CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public",
  );
  await client.query("BEGIN");
  await client.query(`CREATE SCHEMA "${publicSchema}"`);
  await client.query(
    isolatedBaselineSql(baseline.sql, publicSchema, adminSchema),
  );

  assert.deepEqual(
    await tableNames(client, publicSchema),
    expectedPublicTables,
  );
  assert.deepEqual(await tableNames(client, adminSchema), expectedAdminTables);

  assert.equal(
    (await columnNames(client, publicSchema, "projects")).has("task_count"),
    false,
  );
  assert.equal(
    (await columnNames(client, publicSchema, "workspaces")).has(
      "task_quota_monthly",
    ),
    false,
  );

  const constraints = await constraintNames(client, [
    publicSchema,
    adminSchema,
  ]);
  for (const name of [
    "projects_workspace_id_id_unique",
    "project_nodes_pkey",
    "asset_references_workspace_asset_fk",
    "workspace_members_pkey",
    "smtp_config_current_revision_id_fkey",
    "object_storage_config_current_revision_id_fkey",
  ]) {
    assert.ok(constraints.has(name), `Missing current constraint: ${name}`);
  }

  const adminTriggers = await triggerNames(client, adminSchema);
  for (const name of [
    "admin_audit_events_append_only",
    "admin_site_config_revisions_immutable",
    "admin_smtp_config_revisions_immutable",
    "admin_object_storage_config_revisions_immutable",
  ]) {
    assert.ok(adminTriggers.has(name), `Missing current trigger: ${name}`);
  }

  const loginSecurityTable = `"${adminSchema}".login_security_settings`;
  const initialLoginSecurity = await client.query(
    `SELECT captcha_enabled FROM ${loginSecurityTable} WHERE singleton_id = 1`,
  );
  assert.equal(initialLoginSecurity.rowCount, 1);
  assert.equal(initialLoginSecurity.rows[0].captcha_enabled, false);

  await client.query(
    `DELETE FROM ${loginSecurityTable} WHERE singleton_id = 1`,
  );
  const repairSql = isolatedBaselineSql(
    loginSecurityRepair.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(repairSql);
  await client.query(repairSql);
  const repairedLoginSecurity = await client.query(
    `SELECT captcha_enabled FROM ${loginSecurityTable} WHERE singleton_id = 1`,
  );
  assert.equal(repairedLoginSecurity.rowCount, 1);
  assert.equal(repairedLoginSecurity.rows[0].captcha_enabled, false);

  const announcementsSql = isolatedBaselineSql(
    announcementsMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(announcementsSql);
  const expandedTables = await tableNames(client, publicSchema);
  assert.ok(expandedTables.includes("announcements"));
  assert.ok(expandedTables.includes("announcement_receipts"));

  const assetQuotaReleaseSql = isolatedBaselineSql(
    assetQuotaReleaseMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(assetQuotaReleaseSql);

  const communityProfileSql = isolatedBaselineSql(
    communityProfileMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(communityProfileSql);
  await client.query(communityProfileSql);
  const communityTables = await tableNames(client, publicSchema);
  assert.ok(communityTables.includes("user_public_profiles"));
  const profileColumns = await columnNames(
    client,
    publicSchema,
    "user_public_profiles",
  );
  for (const column of [
    "user_id",
    "public_nickname",
    "profile_status",
    "community_consent_version",
    "community_consent_at",
  ]) {
    assert.ok(
      profileColumns.has(column),
      `Missing community profile ${column}`,
    );
  }

  const communityContentSql = isolatedBaselineSql(
    communityContentMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(communityContentSql);
  await client.query(communityContentSql);
  const contentTables = await tableNames(client, publicSchema);
  for (const table of [
    "community_posts",
    "community_post_tags",
    "community_reports",
  ]) {
    assert.ok(
      contentTables.includes(table),
      `Missing community table ${table}`,
    );
  }

  for (const migration of [
    generationRecordsMigration,
    officialGenerationMigration,
    officialAdminTypesMigration,
  ]) {
    await client.query(
      isolatedBaselineSql(migration.sql, publicSchema, adminSchema),
    );
  }
  const provider = await client.query(
    `INSERT INTO "${publicSchema}".official_provider_revisions (display_name,protocol,base_url,credential_envelope) VALUES ('Migration test','openai-compatible','https://example.com/v1','{}') RETURNING id`,
  );
  const existingModel = await client.query(
    `INSERT INTO "${publicSchema}".official_models (provider_revision_id,public_name,upstream_model_id,price_1k) VALUES ($1,'Existing model','gpt-image-1',1) RETURNING id`,
    [provider.rows[0].id],
  );
  const templateSql = isolatedBaselineSql(
    officialParameterTemplatesMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(templateSql);
  await client.query(templateSql);
  assert.equal(
    (
      await client.query(
        `SELECT parameter_template FROM "${publicSchema}".official_models WHERE id=$1`,
        [existingModel.rows[0].id],
      )
    ).rows[0].parameter_template,
    "auto",
  );
  for (const template of ["generic", "gpt-image", "nano-banana"]) {
    await client.query(
      `UPDATE "${publicSchema}".official_models SET parameter_template=$2 WHERE id=$1`,
      [existingModel.rows[0].id, template],
    );
  }
  await client.query("SAVEPOINT invalid_template");
  await assert.rejects(
    () =>
      client.query(
        `UPDATE "${publicSchema}".official_models SET parameter_template='unknown' WHERE id=$1`,
        [existingModel.rows[0].id],
      ),
    (error) => error.code === "23514",
  );
  await client.query("ROLLBACK TO SAVEPOINT invalid_template");
  const modelArchiveSql = isolatedBaselineSql(
    officialModelArchiveMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(modelArchiveSql);
  await client.query(modelArchiveSql);
  const modelParams = [existingModel.rows[0].id];
  const modelTable = `"${publicSchema}".official_models`;
  const protocolSql = isolatedBaselineSql(
    imageProtocolMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(protocolSql);
  const lifecycleSql = isolatedBaselineSql(
    providerLifecycleMigration.sql,
    publicSchema,
    adminSchema,
  );
  const providerTable = `"${publicSchema}".official_provider_revisions`;
  const providerParams = [provider.rows[0].id];
  await client.query(lifecycleSql);
  for (const status of ["active", "disabled", "retired"]) {
    if (status !== "active")
      await client.query(`UPDATE ${providerTable} SET status=$2 WHERE id=$1`, [
        ...providerParams,
        status,
      ]);
    await client.query(lifecycleSql);
    assert.equal(
      (
        await client.query(
          `SELECT status FROM ${providerTable} WHERE id=$1`,
          providerParams,
        )
      ).rows[0].status,
      status,
    );
  }
  await client.query("SAVEPOINT invalid_provider_status");
  await assert.rejects(
    () =>
      client.query(
        `UPDATE ${providerTable} SET status='invalid' WHERE id=$1`,
        providerParams,
      ),
    (error) => error.code === "23514",
  );
  await client.query("ROLLBACK TO SAVEPOINT invalid_provider_status");
  const readProtocol = async () =>
    (
      await client.query(
        `SELECT image_api_protocol FROM ${modelTable} WHERE id=$1`,
        modelParams,
      )
    ).rows[0].image_api_protocol;
  assert.equal(await readProtocol(), "auto");
  for (const protocol of [
    "openai-images",
    "openai-chat-completions",
    "gemini-generate-content",
  ]) {
    await client.query(
      `UPDATE ${modelTable} SET image_api_protocol=$2 WHERE id=$1`,
      [...modelParams, protocol],
    );
    await client.query(protocolSql);
    assert.equal(await readProtocol(), protocol);
  }
  await client.query("SAVEPOINT invalid_image_protocol");
  await assert.rejects(
    () =>
      client.query(
        `UPDATE ${modelTable} SET image_api_protocol='unknown' WHERE id=$1`,
        modelParams,
      ),
    (error) =>
      error.code === "23514" &&
      error.constraint === "official_model_image_api_protocol_check",
  );
  await client.query("ROLLBACK TO SAVEPOINT invalid_image_protocol");
  assert.deepEqual(
    (
      await client.query(
        `SELECT status, archived_at FROM ${modelTable} WHERE id=$1`,
        modelParams,
      )
    ).rows[0],
    { status: "active", archived_at: null },
  );
  await client.query(
    `UPDATE ${modelTable} SET status='disabled', archived_at=now() WHERE id=$1`,
    modelParams,
  );
  await client.query("SAVEPOINT archived_model_activation");
  await assert.rejects(
    () =>
      client.query(
        `UPDATE ${modelTable} SET status='active' WHERE id=$1`,
        modelParams,
      ),
    (error) =>
      error.code === "23514" &&
      error.constraint === "official_model_archive_status_check",
  );
  await client.query("ROLLBACK TO SAVEPOINT archived_model_activation");
  await client.query(
    isolatedBaselineSql(officialChatMigration.sql, publicSchema, adminSchema),
  );
  const chatTable = `"${publicSchema}".official_chat_models`;
  const existingChat = await client.query(
    `INSERT INTO ${chatTable} (provider_revision_id,public_name,upstream_model_id,price) VALUES($1,'Existing chat','test-chat',1) RETURNING id`,
    providerParams,
  );
  const deletionSql = isolatedBaselineSql(
    modelDeletionMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(deletionSql);
  for (const [table, id] of [
    [modelTable, existingModel.rows[0].id],
    [chatTable, existingChat.rows[0].id],
  ]) {
    const readDeletion = async () =>
      (await client.query(`SELECT deleted_at FROM ${table} WHERE id=$1`, [id]))
        .rows[0].deleted_at;
    assert.equal(await readDeletion(), null);
    await client.query(`UPDATE ${table} SET deleted_at=now() WHERE id=$1`, [
      id,
    ]);
    await client.query(deletionSql);
    assert.ok(await readDeletion());
    await client.query("SAVEPOINT deleted_model_activation");
    await assert.rejects(
      () =>
        client.query(`UPDATE ${table} SET status='active' WHERE id=$1`, [id]),
      (error) => error.code === "23514",
    );
    await client.query("ROLLBACK TO SAVEPOINT deleted_model_activation");
  }
  const channelSql = isolatedBaselineSql(
    imageChannelsMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(channelSql);
  await client.query(channelSql);
  const fingerprintSql = isolatedBaselineSql(
    imageFingerprintMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(fingerprintSql);
  await client.query(fingerprintSql);
  assert.ok(
    (await columnNames(client, publicSchema, "official_generation_tasks")).has(
      "request_fingerprint",
    ),
  );
  assert.equal(
    (
      await client.query(
        `SELECT primary_enabled FROM ${modelTable} WHERE id=$1`,
        [existingModel.rows[0].id],
      )
    ).rows[0].primary_enabled,
    true,
  );
  for (const table of ["official_model_fallbacks", "official_image_attempts"]) {
    assert.equal(
      (
        await client.query(
          `SELECT count(*)::int AS n FROM "${publicSchema}".${table}`,
        )
      ).rows[0].n,
      0,
    );
  }
  const healthSql = isolatedBaselineSql(
    modelHealthMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(healthSql);
  await client.query(healthSql);
  assert.equal(
    (
      await client.query(
        `SELECT indexname FROM pg_indexes WHERE schemaname=$1
       AND indexname IN ('official_tasks_health_idx','official_chat_health_idx')
       AND indexdef LIKE '%completed_at%INCLUDE%model_id%status%WHERE%'`,
        [publicSchema],
      )
    ).rowCount,
    2,
  );
  const librarySql = isolatedBaselineSql(
    assetLibraryMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(librarySql);
  await client.query(librarySql);
  for (const table of [
    "asset_library_items",
    "asset_library_folders",
    "asset_derivatives",
  ]) {
    assert.ok((await tableNames(client, publicSchema)).includes(table));
  }
  assert.ok(
    (await columnNames(client, publicSchema, "assets")).has("library_purpose"),
  );
  assert.equal(
    (
      await client.query(
        `SELECT count(*)::int AS count FROM "${publicSchema}".asset_library_items`,
      )
    ).rows[0].count,
    0,
  );
  await client.query("SET CONSTRAINTS ALL IMMEDIATE");
  const thumbnailSql = isolatedBaselineSql(
    thumbnailUploadMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(thumbnailSql);
  await client.query(thumbnailSql);
  assert.ok(
    (await columnNames(client, publicSchema, "asset_uploads")).has(
      "thumbnail_parent_asset_id",
    ),
  );
  const folderSql = isolatedBaselineSql(
    libraryFolderMigration.sql,
    publicSchema,
    adminSchema,
  );
  const upgradeWorkspace = randomUUID(),
    upgradeFolder = randomUUID();
  await client.query(
    `INSERT INTO "${publicSchema}"."user"(id,name,email,username,display_username) VALUES ('library-upgrade','Library','library-upgrade@example.invalid','library_upgrade','library_upgrade')`,
  );
  await client.query(
    `INSERT INTO "${publicSchema}".workspaces(id,name,owner_user_id) VALUES ($1,'Upgrade','library-upgrade')`,
    [upgradeWorkspace],
  );
  await client.query(
    `INSERT INTO "${publicSchema}".asset_library_folders(id,workspace_id,name) VALUES ($1,$2,'Existing folder')`,
    [upgradeFolder, upgradeWorkspace],
  );
  await client.query(folderSql);
  await client.query(folderSql);
  assert.deepEqual(
    (
      await client.query(
        `SELECT name,creation_key,creation_name,deleted_at FROM "${publicSchema}".asset_library_folders WHERE id=$1`,
        [upgradeFolder],
      )
    ).rows[0],
    {
      name: "Existing folder",
      creation_key: null,
      creation_name: null,
      deleted_at: null,
    },
  );
  await client.query(
    `UPDATE "${publicSchema}".asset_library_folders SET deleted_at=now() WHERE id=$1`,
    [upgradeFolder],
  );
  await client.query(
    `INSERT INTO "${publicSchema}".asset_library_folders(workspace_id,name,creation_key,creation_name) VALUES ($1,'Existing folder',$2,'Existing folder')`,
    [upgradeWorkspace, randomUUID()],
  );
  // Forward repair must preserve the ability to reuse deleted names.
  await client.query(folderSql);
  for (const column of ["creation_key", "creation_name", "deleted_at"]) {
    assert.ok(
      (await columnNames(client, publicSchema, "asset_library_folders")).has(
        column,
      ),
    );
  }
  assert.ok(
    (await columnNames(client, publicSchema, "asset_uploads")).has(
      "library_folder_id",
    ),
  );
  const existingAssetId = randomUUID();
  const existingObjectKey = `workspaces/${upgradeWorkspace}/uploads/${existingAssetId}.png`;
  await client.query(
    `INSERT INTO "${publicSchema}".assets(id,workspace_id,created_by_user_id,object_key,mime_type,byte_size,asset_kind)
     VALUES ($1,$2,'library-upgrade',$3,'image/png',4,'upload')`,
    [existingAssetId, upgradeWorkspace, existingObjectKey],
  );
  await client.query(
    `INSERT INTO "${publicSchema}".asset_uploads(workspace_id,asset_id,created_by_user_id,object_key,original_file_name,expected_mime_type,expected_byte_size,asset_kind,idempotency_key,expires_at)
     VALUES ($1,$2,'library-upgrade',$3,'existing.png','image/png',4,'upload','existing-upload',now()+interval '1 hour')`,
    [upgradeWorkspace, existingAssetId, existingObjectKey],
  );
  const deferredEnrollmentSql = isolatedBaselineSql(
    deferredAssetEnrollmentMigration.sql,
    publicSchema,
    adminSchema,
  );
  await client.query(deferredEnrollmentSql);
  await client.query(deferredEnrollmentSql);
  assert.deepEqual(
    (
      await client.query(
        `SELECT defer_library_enrollment FROM "${publicSchema}".asset_uploads WHERE asset_id=$1`,
        [existingAssetId],
      )
    ).rows,
    [{ defer_library_enrollment: false }],
  );
  await client.query("ROLLBACK");
  console.log(`Checked current database baseline ${baseline.fileName}.`);
} finally {
  if (client.readyForQuery) {
    await client.query("ROLLBACK").catch(() => undefined);
    await client
      .query(`DROP SCHEMA IF EXISTS "${publicSchema}" CASCADE`)
      .catch(() => undefined);
    await client
      .query(`DROP SCHEMA IF EXISTS "${adminSchema}" CASCADE`)
      .catch(() => undefined);
  }
  await client.end();
}
