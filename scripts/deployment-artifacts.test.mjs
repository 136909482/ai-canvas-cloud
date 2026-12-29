import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const dockerfile = readFileSync("Dockerfile", "utf8");
const dockerignore = readFileSync(".dockerignore", "utf8");
const compose = readFileSync("infra/deploy/staging/docker-compose.yml", "utf8");
const template = readFileSync(
  "infra/deploy/staging/staging.env.example",
  "utf8",
);
const nginx = readFileSync("infra/deploy/staging/web.nginx.conf", "utf8");
const productionCompose = readFileSync(
  "infra/deploy/production/docker-compose.yml",
  "utf8",
);
const productionTemplate = readFileSync(
  "infra/deploy/production/production.env.example",
  "utf8",
);
const singleHostCompose = readFileSync(
  "infra/deploy/single-host/docker-compose.yml",
  "utf8",
);
const singleHostTemplate = readFileSync(
  "infra/deploy/single-host/release.env.example",
  "utf8",
);
const singleHostSetup = readFileSync(
  "infra/deploy/single-host/setup.sh",
  "utf8",
);
const singleHostDeploy = readFileSync(
  "infra/deploy/single-host/deploy.sh",
  "utf8",
);
const singleHostUpdateInstaller = readFileSync(
  "infra/deploy/single-host/install-update-service.sh",
  "utf8",
);
const singleHostUpdateWorker = readFileSync(
  "infra/deploy/single-host/update-worker.sh",
  "utf8",
);
const singleHostPrelaunchReset = readFileSync(
  "infra/deploy/single-host/reset-prelaunch.sh",
  "utf8",
);
const staticAssetPrewarm = readFileSync(
  "scripts/prewarm-static-assets.mjs",
  "utf8",
);
const singleHostStatus = readFileSync(
  "infra/deploy/single-host/status.sh",
  "utf8",
);
const singleHostWorkflow = readFileSync(
  ".github/workflows/single-host-image.yml",
  "utf8",
);
const publishWorkflow = readFileSync(
  ".github/workflows/publish-single-host.yml",
  "utf8",
);
const singleHostOfflineBuild = readFileSync(
  "scripts/build-single-host-offline-image.ps1",
  "utf8",
);
const adminNginx = readFileSync(
  "infra/deploy/production/admin.nginx.conf",
  "utf8",
);
const baotaLocationTemplates = [
  "infra/deploy/production/baota-web.location.conf.example",
  "infra/deploy/production/baota-admin.location.conf.example",
  "infra/deploy/single-host/baota-public.location.conf.example",
  "infra/deploy/single-host/baota-admin.location.conf.example",
].map((path) => [path, readFileSync(path, "utf8")]);
const prometheus = readFileSync("infra/deploy/staging/prometheus.yml", "utf8");
const alerts = readFileSync("infra/deploy/staging/alerts.yml", "utf8");
const applyMigrations = readFileSync("scripts/apply-migrations.mjs", "utf8");
const releaseManifest = JSON.parse(
  readFileSync("server/db/migrations/release-manifest.json", "utf8"),
);
const packageJson = JSON.parse(readFileSync("package.json", "utf8"));

test("deployment artifacts keep runtime targets non-root and migration explicit", () => {
  assert.equal(packageJson.packageManager, "npm@11.16.0");
  assert.match(singleHostWorkflow, /actions\/checkout@v5/);
  assert.match(singleHostWorkflow, /actions\/setup-node@v5/);
  assert.match(
    singleHostWorkflow,
    /npm install --global npm@11\.16\.0[\s\S]*npm ci/,
  );
  assert.match(dockerfile, /ARG CONTAINER_REGISTRY=docker\.io/);
  assert.match(
    dockerfile,
    /FROM \$\{CONTAINER_REGISTRY\}\/library\/node:24\.13\.0-alpine3\.22 AS api/,
  );
  assert.match(
    dockerfile,
    /ARG NPM_CONFIG_REGISTRY=https:\/\/registry\.npmjs\.org/,
  );
  assert.doesNotMatch(dockerfile, / AS worker/);
  assert.match(
    dockerfile,
    /FROM \$\{CONTAINER_REGISTRY\}\/nginxinc\/nginx-unprivileged:1\.29\.1-alpine AS web/,
  );
  assert.match(
    dockerfile,
    /FROM \$\{CONTAINER_REGISTRY\}\/library\/node:24\.13\.0-alpine3\.22 AS admin-api/,
  );
  assert.match(
    dockerfile,
    /FROM \$\{CONTAINER_REGISTRY\}\/nginxinc\/nginx-unprivileged:1\.29\.1-alpine AS admin-web/,
  );
  assert.match(dockerfile, /FROM workspace AS release/);
  assert.match(
    dockerfile,
    /FROM \$\{CONTAINER_REGISTRY\}\/library\/node:24\.13\.0-alpine3\.22 AS single-host-app/,
  );
  assert.equal(
    (
      dockerfile.match(
        /COPY --from=production-dependencies --chown=node:node \/app\/server\/node_modules \.\/server\/node_modules/g,
      ) ?? []
    ).length,
    5,
  );
  assert.match(
    dockerfile,
    /RUN node -e "import\('\.\/server\/dist\/modules\/admin\/postgresAdminService\.js'\)"/,
  );
  assert.equal((dockerfile.match(/USER node/g) ?? []).length, 6);
  assert.equal(
    packageJson.dependencies?.["@rolldown/binding-win32-x64-msvc"],
    undefined,
  );
  assert.match(dockerignore, /infra\/deploy\/staging\/staging\.env/);
  assert.match(dockerignore, /infra\/deploy\/production\/production\.env/);
  assert.match(dockerignore, /infra\/deploy\/single-host\/secrets/);
  assert.match(dockerignore, /\*\*\/\*\.tsbuildinfo/);
  assert.match(compose, /profiles: \["release"\]/);
  assert.match(compose, /staging-postgres-data/);
  assert.match(compose, /staging-redis-data/);
  assert.match(compose, /staging-object-storage-data/);
  assert.doesNotMatch(compose, /npm run db:migrate|apply-migrations\.mjs.*api/);
});

test("staging environment template contains placeholders and no local defaults", () => {
  assert.match(template, /replace-with-staging-random-secret/);
  assert.doesNotMatch(
    template,
    /WORKER_DATABASE_URL|PROVIDER_CREDENTIAL_KEYS|OFFICIAL_PROVIDER_CREDENTIAL_KEYS/,
  );
  assert.doesNotMatch(compose, /\n  worker:/);
  assert.doesNotMatch(
    template,
    /minioadmin|localhost:|127\.0\.0\.1|DEV_SEED_ADMIN=/,
  );
});

test("staging web and object storage boundaries allow controlled HTTPS providers", () => {
  assert.match(nginx, /Content-Security-Policy/);
  assert.match(nginx, /frame-ancestors 'none'/);
  assert.match(nginx, /connect-src 'self' https:/);
  assert.doesNotMatch(nginx, /unsafe-eval/);
  assert.match(nginx, /client_max_body_size 8m/);
  assert.match(nginx, /expires 1y/);
  assert.match(compose, /mc cors set/);
  assert.match(compose, /ExposeHeader.*ETag/);
  assert.match(compose, /mc anonymous set none/);
  assert.match(
    template,
    /S3_PUBLIC_ENDPOINT=https:\/\/staging-storage\.replace-with-real-domain/,
  );
  assert.match(
    template,
    /S3_PUBLIC_ORIGIN=https:\/\/staging-storage\.replace-with-real-domain/,
  );
});

test("production deployment stays lightweight and loopback-only", () => {
  assert.doesNotMatch(
    productionCompose,
    /\n  (postgres|redis|object-storage|minio|prometheus):/,
  );
  assert.match(productionCompose, /127\.0\.0\.1:\$\{WEB_PORT:-8080\}:8080/);
  assert.match(
    productionCompose,
    /127\.0\.0\.1:\$\{ADMIN_WEB_PORT:-8081\}:8080/,
  );
  assert.match(productionCompose, /API_IMAGE/);
  assert.match(productionCompose, /ADMIN_API_IMAGE/);
  assert.match(productionCompose, /RELEASE_IMAGE/);
  assert.match(productionCompose, /database-roles:/);
  assert.match(productionCompose, /admin-bootstrap:/);
  assert.match(productionCompose, /mem_limit: 448m/);
  assert.match(adminNginx, /proxy_pass http:\/\/admin-api:8788/);
  assert.match(productionTemplate, /S3_FORCE_PATH_STYLE=false/);
  assert.match(
    productionTemplate,
    /S3_PUBLIC_ORIGIN=https:\/\/ai-canvas-cloud-production-assets\.oss-cn-hangzhou\.aliyuncs\.com/,
  );
  assert.doesNotMatch(
    productionTemplate,
    /\n(POSTGRES_PASSWORD|REDIS_PASSWORD)=/,
  );
});

test("baota public proxies hide application metrics", () => {
  for (const [path, config] of baotaLocationTemplates) {
    const metricsLocation = config.indexOf("location = /metrics {");
    const fallbackLocation = config.indexOf("location / {");

    assert.ok(
      metricsLocation >= 0,
      `${path} must define an exact /metrics location`,
    );
    assert.ok(fallbackLocation >= 0, `${path} must define a fallback proxy`);
    assert.match(
      config.slice(metricsLocation, fallbackLocation),
      /location = \/metrics \{\s*return 404;\s*\}/,
      `${path} must return 404 for /metrics`,
    );
    assert.ok(
      metricsLocation < fallbackLocation,
      `${path} must block /metrics before the fallback proxy`,
    );
  }
});

test("single-host production uses one image, two application containers, and private state", () => {
  for (const [name, script] of [
    ["setup.sh", singleHostSetup],
    ["deploy.sh", singleHostDeploy],
    ["reset-prelaunch.sh", singleHostPrelaunchReset],
    ["status.sh", singleHostStatus],
    ["install-update-service.sh", singleHostUpdateInstaller],
    ["update-worker.sh", singleHostUpdateWorker],
  ]) {
    assert.doesNotMatch(script, /\r/, `${name} must use LF line endings`);
  }
  assert.match(singleHostCompose, /postgres:17\.6-alpine3\.22/);
  assert.match(singleHostCompose, /redis:8\.2\.1-alpine3\.22/);
  assert.match(singleHostCompose, /ai-canvas-cloud-single-host-postgres/);
  assert.match(singleHostCompose, /ai-canvas-cloud-single-host-redis/);
  assert.doesNotMatch(singleHostCompose, /- ["']?(5432|6379):/);
  assert.match(
    singleHostCompose,
    /image: \$\{APP_IMAGE:\?run deploy\.sh first\}/,
  );
  assert.match(singleHostCompose, /127\.0\.0\.1:8080:8080/);
  assert.match(singleHostCompose, /127\.0\.0\.1:8081:8081/);
  assert.match(singleHostCompose, /\n  public:/);
  assert.match(singleHostCompose, /\n  admin:/);
  assert.doesNotMatch(singleHostCompose, /\n  (web|admin-web):/);
  assert.match(singleHostCompose, /secrets\/runtime\/public\.env/);
  assert.match(singleHostCompose, /secrets\/runtime\/admin\.env/);
  assert.match(singleHostCompose, /--maxmemory 64mb/);
  assert.match(singleHostCompose, /--maxmemory-policy noeviction/);
  assert.match(singleHostCompose, /profiles: \["release"\]/);
  assert.match(singleHostCompose, /health\/live/);
  assert.match(singleHostTemplate, /APP_IMAGE_SOURCE=registry/);
  assert.match(
    singleHostTemplate,
    /APP_REPOSITORY=hao136909482\/ai-canvas-cloud/,
  );
  assert.match(
    singleHostTemplate,
    /SYSTEM_UPDATE_REPOSITORY=hao136909482\/ai-canvas-cloud/,
  );
  assert.match(
    singleHostTemplate,
    /APP_IMAGE_ARCHIVE=ai-canvas-cloud-single-host-image\.tar/,
  );
  assert.match(
    singleHostTemplate,
    /APP_LOCAL_IMAGE=ai-canvas-cloud-single-host:offline/,
  );
  assert.doesNotMatch(singleHostSetup, /docker login/);
  assert.match(singleHostSetup, /PUBLIC_DOMAIN=.*read_required/);
  assert.match(singleHostSetup, /ADMIN_DOMAIN=.*read_required/);
  assert.doesNotMatch(
    singleHostSetup,
    /OSS endpoint|S3_ENDPOINT=.*read_required/,
  );
  assert.match(singleHostSetup, /OBJECT_STORAGE_ENVIRONMENT_FALLBACK=false/);
  assert.match(
    singleHostSetup,
    /ADMIN_BETTER_AUTH_SECRET="\$\(random_hex 32\)"/,
  );
  // Only the running admin service has the complete system update configuration.
  const bootstrapAdmin =
    /^compose exec admin node scripts\/bootstrap-admin\.mjs$/m;
  assert.match(singleHostSetup, bootstrapAdmin);
  assert.match(singleHostSetup, /Missing local image archive/);
  assert.match(singleHostSetup, /APP_IMAGE_SOURCE.*registry/);
  assert.match(singleHostSetup, /APP_REPOSITORY=\$\{APP_REPOSITORY\}/);
  assert.match(
    singleHostSetup,
    /SYSTEM_UPDATE_REPOSITORY=\$\{SYSTEM_UPDATE_REPOSITORY\}/,
  );
  assert.match(singleHostDeploy, /docker load --input/);
  assert.match(singleHostDeploy, /linux\/amd64/);
  assert.match(
    singleHostDeploy,
    /APP_IMAGE_SOURCE="\$\{APP_IMAGE_SOURCE:-registry\}"/,
  );
  assert.match(singleHostDeploy, /APP_REPOSITORY.*stable/);
  assert.match(
    singleHostDeploy,
    /compose up -d --wait --wait-timeout 180 postgres redis/,
  );
  assert.ok(
    singleHostDeploy.indexOf("--wait --wait-timeout 180 postgres redis") <
      singleHostDeploy.indexOf("pg_dump"),
  );
  assert.match(singleHostDeploy, /apply-migrations\.mjs/);
  assert.match(singleHostDeploy, /check-admin-role-isolation\.mjs/);
  assert.match(singleHostDeploy, /install-update-service\.sh/);
  assert.match(singleHostCompose, /\.\/secrets\/update:\/app\/update-control/);
  assert.doesNotMatch(singleHostCompose, /docker\.sock/);
  assert.match(singleHostUpdateInstaller, /ai-canvas-cloud-update\.path/);
  assert.match(singleHostUpdateInstaller, /PathExists=.*\/request/);
  assert.match(singleHostUpdateWorker, /bash "\$SCRIPT_DIR\/deploy\.sh"/);
  assert.doesNotMatch(singleHostUpdateWorker, /eval|sh -c/);
  assert.match(singleHostDeploy, /wait_for_live public 8080/);
  assert.match(singleHostDeploy, /wait_for_live admin 8081/);
  const manager = readFileSync(
    "infra/deploy/single-host/release_manager.py",
    "utf8",
  );
  assert.match(
    manager,
    /verify_live\(candidate\)[\s\S]*warm\(old, candidate, image\)/,
  );
  assert.match(manager, /prewarm-static-assets\.mjs/);
  assert.match(singleHostCompose, /releases\/web:\/site:ro/);
  assert.match(singleHostCompose, /releases\/admin-web:\/site:ro/);
  assert.match(singleHostPrelaunchReset, /--confirm-empty-database/);
  assert.match(
    singleHostPrelaunchReset,
    /POSTGRES_VOLUME="ai-canvas-cloud-single-host-postgres"/,
  );
  assert.match(singleHostPrelaunchReset, /pg_dump/);
  assert.match(singleHostPrelaunchReset, /pg_restore --list/);
  assert.ok(
    singleHostPrelaunchReset.indexOf("pg_dump") <
      singleHostPrelaunchReset.indexOf('docker volume rm "$POSTGRES_VOLUME"'),
  );
  assert.ok(
    singleHostPrelaunchReset.indexOf("pg_restore --list") <
      singleHostPrelaunchReset.indexOf('docker volume rm "$POSTGRES_VOLUME"'),
  );
  assert.ok(
    singleHostPrelaunchReset.indexOf('docker volume rm "$POSTGRES_VOLUME"') <
      singleHostPrelaunchReset.indexOf('bash "$SCRIPT_DIR/deploy.sh"'),
  );
  assert.match(singleHostPrelaunchReset, bootstrapAdmin);
  assert.doesNotMatch(
    singleHostPrelaunchReset,
    /docker volume prune|compose down -v|single-host-redis.*volume rm/,
  );
  assert.match(staticAssetPrewarm, /PREWARM_CONCURRENCY = 4/);
  assert.match(staticAssetPrewarm, /PREWARM_TIMEOUT_MS = 15_000/);
  assert.match(staticAssetPrewarm, /PREWARM_RETRIES = 2/);
  assert.match(staticAssetPrewarm, /\/app\/apps\/web\/dist/);
  assert.match(staticAssetPrewarm, /\/app\/apps\/admin-web\/dist/);
  assert.match(singleHostStatus, /single-host status/);
  assert.doesNotMatch(
    singleHostWorkflow,
    /docker\/login-action|build-push-action/,
  );
  const [quality, release] = singleHostWorkflow.split("\n  release:");
  assert.doesNotMatch(quality, /secrets\.|vars\.|push: true/);
  assert.doesNotMatch(release, /secrets: inherit/);
  assert.match(release, /github.ref == 'refs\/heads\/main'/);
  for (const key of ["DOCKERHUB_USERNAME", "DOCKERHUB_TOKEN"]) {
    assert.ok(release.includes(key + ": ${{ secrets." + key + " }}"));
    assert.match(publishWorkflow, new RegExp(key + ":\\s+required: true"));
  }
  assert.match(singleHostWorkflow, /needs: quality/);
  assert.match(publishWorkflow, /environment: dockerhub/);
  assert.match(publishWorkflow, /github.ref == 'refs\/heads\/main'/);
  assert.match(publishWorkflow, /cache-to: type=gha,mode=max/);
  assert.match(
    publishWorkflow,
    /release-manifest\.mjs verify[\s\S]+docker push "\$IMAGE:\$COMMIT"[\s\S]+git diff --quiet[\s\S]+docker push "\$IMAGE:stable"/,
  );
  assert.match(singleHostOfflineBuild, /"--target", "single-host-app"/);
  assert.match(
    singleHostOfflineBuild,
    /"--build-arg", "CONTAINER_REGISTRY=\$ContainerRegistry"/,
  );
  assert.match(singleHostOfflineBuild, /"run", "--rm"/);
  assert.match(singleHostOfflineBuild, /"save"/);
});

test("staging monitoring scrapes API and keeps alerts low-cardinality", () => {
  assert.match(compose, /prom\/prometheus:v3\.5\.0/);
  assert.match(compose, /staging-prometheus-data/);
  assert.match(prometheus, /targets: \[api:8787\]/);
  assert.doesNotMatch(prometheus, /job_name: worker|worker:8790/);
  assert.match(alerts, /AiCanvasDependencyDown/);
  assert.doesNotMatch(
    alerts,
    /AiCanvasTaskBacklogHigh|AiCanvasProviderFailures|AiCanvasWorkerFailures/,
  );
  assert.doesNotMatch(
    alerts,
    /workspace_id|user_id|project_id|task_id|request_id|email|url=/i,
  );
});

test("staging recovery keeps encrypted backups and restore resources isolated", () => {
  assert.match(
    dockerfile,
    /FROM \$\{CONTAINER_REGISTRY\}\/library\/node:24\.13\.0-alpine3\.22 AS operations/,
  );
  assert.match(dockerfile, /USER node[\s\S]*VOLUME \["\/backups"\]/);
  assert.match(compose, /backup-scheduler:/);
  assert.match(compose, /restore-postgres:/);
  assert.match(compose, /restore-redis:/);
  assert.match(compose, /restore-object-storage:/);
  assert.match(compose, /profiles: \["restore"\]/);
  assert.match(compose, /staging-restore-postgres-data/);
  assert.match(compose, /staging-restore-redis-data/);
  assert.match(compose, /staging-restore-object-data/);
  assert.match(prometheus, /targets: \[pushgateway:9091\]/);
  assert.match(alerts, /AiCanvasBackupMissing/);
  assert.match(alerts, /93600/);
  assert.match(template, /BACKUP_ENCRYPTION_KEY=replace-with-/);
  assert.match(template, /RESTORE_RESET_CONFIRMED=true/);
  assert.doesNotMatch(template, /BACKUP_ENCRYPTION_KEY=[A-Za-z0-9+/]{43}=/);
  assert.match(compose, /STAGING_COMPOSE_PROJECT:-ai-canvas-cloud-staging/);
  assert.match(compose, /STAGING_RESOURCE_PREFIX:-ai-canvas-cloud-staging/);
  assert.match(compose, /STAGING_RUNTIME_ENV_FILE:-\.\/staging\.env/);
  assert.equal(
    packageJson.scripts["deploy:local:restore:drill"],
    "node scripts/run-local-recovery-drill.mjs",
  );
});

test("migration release metadata is enforced by the one-shot migration command", () => {
  assert.deepEqual(releaseManifest.releaseOrder, [
    "expand",
    "migrate",
    "contract",
  ]);
  assert.deepEqual(
    releaseManifest.migrations.map((migration) => migration.version),
    [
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
    ],
  );
  assert.match(applyMigrations, /SET LOCAL lock_timeout/);
  assert.match(applyMigrations, /SET LOCAL statement_timeout/);
  assert.match(applyMigrations, /validateSchemaReleaseManifest/);
});
