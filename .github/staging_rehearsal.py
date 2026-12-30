"""Run the repository's staging gates with disposable databases and object stores."""

import base64
import json
import os
from pathlib import Path
import re
import secrets
import subprocess

STAGING = Path("infra/deploy/staging")
ENV_FILE = STAGING / "staging.env"
COMPOSE = ["docker", "compose", "--env-file", str(ENV_FILE), "-f", str(STAGING / "docker-compose.yml")]


def write_config():
    # Preserve repeated credentials in the template's connection strings.
    replacements = {"replace-with-real-domain": "canvas.test",
                    "replace-with-backup-id-from-manifest": "pending"}
    lines = []
    for line in (STAGING / "staging.env.example").read_text().splitlines():
        if not line or line.startswith("#"):
            continue
        for marker in re.findall(r"replace-with-[a-z0-9-]+", line):
            if marker not in replacements:
                if "base64" in marker:
                    replacements[marker] = base64.b64encode(secrets.token_bytes(32)).decode()
                elif "access-key" in marker:
                    replacements[marker] = secrets.token_hex(6)
                else:
                    replacements[marker] = secrets.token_hex(32)
            line = line.replace(marker, replacements[marker])
        lines.append(line)
    # MinIO gets CORS from its service environment. External browser CORS is tested separately.
    lines.append("SKIP_OBJECT_CORS=true")
    with ENV_FILE.open("x") as config:
        config.write("\n".join(lines) + "\n")


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def main():
    if os.environ.get("GITHUB_ACTIONS") != "true" or Path(".env").exists() or ENV_FILE.exists():
        raise RuntimeError("Run only on a clean GitHub-hosted runner")
    mask = os.umask(0o077)
    write_config()
    run("npm", "run", "deploy:staging:check")
    # check-migrations reads .env. Keep its disposable database separate from the recovery source.
    password = secrets.token_hex(32)
    run("docker", "run", "-d", "--name", "migration-gate", "-p", "127.0.0.1:15432:5432",
        "-e", "POSTGRES_PASSWORD", "postgres:17.6-alpine3.22",
        env={**os.environ, "POSTGRES_PASSWORD": password})
    with Path(".env").open("x") as config:
        config.write(f"MIGRATION_DATABASE_URL=postgres://postgres:{password}@127.0.0.1:15432/postgres\n")
    os.umask(mask)
    try:
        run("npm", "run", "deploy:staging:gate")
    finally:
        Path(".env").unlink()
        run("docker", "rm", "-fv", "migration-gate")

    run(*COMPOSE, "up", "-d", "--wait", "postgres", "redis", "object-storage", "backup-storage", "pushgateway")
    run(*COMPOSE, "run", "--rm", "migrate")
    run(*COMPOSE, "run", "--rm", "backup-scheduler", "node", "scripts/seed-local-recovery-drill.mjs")
    result = run("npm", "run", "deploy:staging:backup", text=True, stdout=subprocess.PIPE)
    events = [json.loads(line) for line in result.stdout.splitlines() if line.startswith("{")]
    backup, = [item for item in events if item.get("event") == "staging_backup_completed"]
    backup_id = backup["backupId"]
    assert re.fullmatch(r"[0-9TZ-]+", backup_id)
    print("Completed encrypted backup", backup_id)
    run("npm", "run", "deploy:staging:restore:drill", env={**os.environ, "RESTORE_BACKUP_ID": backup_id})


if __name__ == "__main__":
    main()
