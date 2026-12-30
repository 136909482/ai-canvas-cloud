"""Integration drill on a disposable GitHub-hosted VM. Only generated data is used."""

from http.client import HTTPConnection
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
import urllib.request

import pexpect


ROOT = Path("/opt/canvas-rehearsal")
REPOSITORY = "hao136909482/ai-canvas-cloud"
COMPOSE = ["docker", "compose", "--env-file", "secrets/release.env"]
ADMIN = "admin.canvas.test"
PUBLIC = "web.canvas.test"
USERNAME = "drilladmin"
PASSWORD = secrets.token_hex(22) + "Aa1!"
STATE = Path("secrets/update-state")
FIXTURE = "127.0.0.1:5000/canvas/rehearsal"
ASSET = "assets/drill-B4zvTR72.js"


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def current():
    return json.loads((STATE / "installed.json").read_text())["current"]


def install():
    # Exercise the same interactive entry point an operator uses. Never log the TTY.
    prompts = [
        ("Public domain: ", PUBLIC),
        ("Admin domain: ", ADMIN),
        ("首个 super_admin 账号: ", USERNAME),
        ("密码（至少 12 位）: ", PASSWORD),
        ("再次输入密码: ", PASSWORD),
    ]
    child = pexpect.spawn("bash", ["setup.sh"], encoding="utf-8", timeout=240)
    child.setecho(False)
    try:
        for step, (prompt, value) in enumerate(prompts, 1):
            if child.expect_exact([prompt, pexpect.EOF, pexpect.TIMEOUT]) != 0:
                # Restrict diagnostics to non-sensitive stage labels.
                for line in child.before.splitlines():
                    if line in ("verify", "deploy", "switch", "health", "complete"):
                        print("Setup stage:", line)
                raise RuntimeError(f"Setup stopped before prompt {step}")
            child.sendline(value)
        child.expect_exact(pexpect.EOF)
    finally:
        child.close()
    assert child.exitstatus == 0, "Administrator bootstrap failed"
    run("systemctl", "is-active", "ai-canvas-cloud-update.path", "ai-canvas-cloud-preview.timer")
    run("python3", "release_manager.py", "inspect")


class Admin:
    def __init__(self):
        self.cookies = {}
        self.csrf = self.request("auth/csrf")["token"]
        result = self.request("auth/login", "POST", {"username": USERNAME, "password": PASSWORD})
        assert result["state"] == "authenticated"
        self.csrf = self.request("auth/csrf")["token"]

    def request(self, path, method="GET", payload=None):
        headers = {"Host": ADMIN, "Origin": "https://" + ADMIN, "X-Forwarded-Proto": "https"}
        headers["Cookie"] = "; ".join(self.cookies.values())
        if method == "POST":
            headers["X-CSRF-Token"] = self.csrf
        if payload is not None:
            headers["Content-Type"] = "application/json"
        connection = HTTPConnection("127.0.0.1", 8081, timeout=20)
        try:
            body = json.dumps(payload) if payload is not None else None
            connection.request(method, "/admin/v1/" + path, body=body, headers=headers)
            response = connection.getresponse()
            for key, value in response.getheaders():
                if key.lower() == "set-cookie":
                    for name, field in SimpleCookie(value).items():
                        self.cookies[name] = name + "=" + field.coded_value
            expected = 202 if method == "POST" and path.startswith("system-update") else 200
            if response.status != expected:
                raise RuntimeError(f"{method} {path} failed: HTTP {response.status}")
            return json.load(response)
        finally:
            connection.close()

    def perform(self, action, expected):
        start = time.monotonic()
        path = "system-update" if action == "update" else "system-update/rollback"
        request_id = self.request(path, "POST")["requestId"]
        while time.monotonic() - start < 150:
            if not Path("secrets/update/request").exists():
                history = self.request("system-update/history")["items"]
                if history and history[0]["requestId"] == request_id:
                    entry = history[0]
                    assert entry["action"] == action
                    assert entry["state"] == "succeeded", entry["phase"]
                    assert self.request("system-update")["currentDigest"] == expected
                    print(f"Admin {action} verified in {time.monotonic() - start:.2f}s")
                    return
            time.sleep(0.5)
        raise TimeoutError(f"No completed systemd request for {action}")


def verify_restore():
    # A second full deploy takes a backup containing the account created by setup.
    dumps = set(Path("backups").glob("*.dump"))
    run("bash", "deploy.sh", "full")
    backup, = set(Path("backups").glob("*.dump")) - dumps
    image = output("docker", "inspect", "-f", "{{.Config.Image}}", output(*COMPOSE, "ps", "-q", "postgres"))
    target = "canvas-restore"
    run("docker", "run", "--network", "none", "-d", "--name", target, "-e", "POSTGRES_PASSWORD",
        image, env={**os.environ, "POSTGRES_PASSWORD": secrets.token_hex(24)})
    try:
        remote = ["docker", "exec", "-i", target]
        for _ in range(60):
            if subprocess.call([*remote, "pg_isready", "-q", "-h", "127.0.0.1", "-U", "postgres"]) == 0:
                break
            time.sleep(1)
        else:
            raise TimeoutError("Restore database unavailable")
        with backup.open("rb") as stream:
            run(*remote, "pg_restore", "--exit-on-error", "--no-owner", "--no-privileges",
                "-U", "postgres", "-d", "postgres", stdin=stream)
        query = """SELECT (SELECT max(version) FROM public.schema_migrations),
                   (SELECT count(*) FROM admin."user"), (SELECT count(*) FROM admin.audit_events),
                   (SELECT count(*) FROM pg_tables WHERE schemaname IN ('public','admin'))"""
        source = output(*COMPOSE, "exec", "-T", "postgres", "psql", "-U", "ai_canvas_cloud_owner",
                        "-d", "ai_canvas_cloud_production", "-XAtc", query)
        restored = output(*remote, "psql", "-U", "postgres", "-XAtc", query)
        assert source == restored and source.split("|")[1] == "1"
        print("Restored migration, admin, audit and table counts:", restored)
    finally:
        run("docker", "rm", "-fv", target)


def frontend_fixture(base, site):
    # Publish a disposable variation only to the VM's loopback registry.
    recipe = f"""FROM {base}
USER root
RUN echo '<!-- rehearsal -->' >> apps/{site}/dist/index.html && \
    echo '/* retained */' > apps/{site}/dist/{ASSET} && \
    node scripts/release-manifest.mjs write
USER node
"""
    run("docker", "build", "-t", FIXTURE + ":stable", "-", input=recipe.encode())
    run("docker", "push", FIXTURE + ":stable", stdout=subprocess.DEVNULL)
    env_file = Path("secrets/release.env")
    original = env_file.read_text()
    source = "APP_REPOSITORY=" + REPOSITORY + "\n"
    assert original.count(source) == 1
    try:
        env_file.write_text(original.replace(source, "APP_REPOSITORY=" + FIXTURE + "\n"))
        run("bash", "deploy.sh", "update")
    finally:
        env_file.write_text(original)


def invariants():
    ids = output(*COMPOSE, "ps", "-q").splitlines()
    assert len(ids) == 4
    return sorted(ids), sorted(Path("backups").iterdir()), Path("secrets/release-state.env").read_bytes()


def main():
    os.chdir(ROOT)
    if Path("secrets").exists() or output("docker", "volume", "ls", "-q", "--filter",
                                         "name=ai-canvas-cloud-single-host"):
        raise RuntimeError("A clean disposable runner is required")
    install()
    release = current()
    print("Candidate", release["digest"], release["commit"])
    os.environ["TARGET_DIGEST"] = release["digest"]
    verify_restore()
    del os.environ["TARGET_DIGEST"]
    before = invariants()
    admin = Admin()
    run("docker", "run", "-d", "--name", "canvas-registry", "-p", "127.0.0.1:5000:5000", "registry:2")
    for site, port in [("web", 8080), ("admin-web", 8081)]:
        print("Testing", site)
        frontend_fixture(REPOSITORY + "@" + release["digest"], site)
        previous = current()
        changed = [key for key in release["modules"] if previous["modules"][key] != release["modules"][key]]
        assert changed == [site] and invariants() == before
        run("systemctl", "start", "ai-canvas-cloud-preview.service")
        status = admin.request("system-update")
        assert status["updateAvailable"] and status["candidate"]["digest"] == release["digest"]
        for action, expected in [("update", release), ("rollback", previous), ("update", release)]:
            admin.perform(action, expected["digest"])
            assert current()["modules"] == expected["modules"] and invariants() == before
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/" + ASSET, timeout=5) as response:
                assert response.read().strip() == b"/* retained */"
    assert len(admin.request("system-update/history")["items"]) == 6
    run("python3", "release_manager.py", "inspect")
    print("Both sites passed with the same four container IDs, full deployment state and backup list.")


if __name__ == "__main__":
    main()
