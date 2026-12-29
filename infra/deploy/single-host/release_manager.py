"""Host-side release switcher. Only deploy.sh invokes this under the deployment lock."""
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parent
SITES = ("web", "admin-web")
PORTS = {"web": 8080, "admin-web": 8081}
STATE = ROOT / "secrets/update-state"
RELEASES = ROOT / "releases"
HASH = re.compile("[a-f0-9]{64}")


def read(path, default=None):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def save(path, data):
    temp = path.with_suffix(".tmp")
    with temp.open("w", encoding="utf-8") as output:
        json.dump(data, output, ensure_ascii=False)
        output.flush()
        os.fsync(output.fileno())
    temp.chmod(0o644)
    temp.replace(path)


def checked(value):
    if not HASH.fullmatch(value):
        raise ValueError("Invalid release hash")
    return value


def sha(data):
    return hashlib.sha256(data).hexdigest()


def site_hashes(path):
    actual = {}
    for item in path.rglob("*"):
        if item.is_symlink() or not (item.is_dir() or item.is_file()):
            raise ValueError("Unsupported file type")
        if item.is_file():
            actual[item.relative_to(path).as_posix()] = sha(item.read_bytes())
    return dict(sorted(actual.items()))


def verify_site(path, files):
    if "index.html" not in files or not any(key.startswith("assets/") for key in files):
        raise ValueError("Incomplete frontend")
    if site_hashes(path) != files:
        raise ValueError("Static content verification failed")


def publish_assets(site, version, files):
    # Immutable assets are hard-linked into every retained version.
    for key, digest in files.items():
        if not key.startswith("assets/"):
            continue
        target = site / key
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            if sha(target.read_bytes()) != digest:
                raise ValueError("Conflicting immutable asset")
        else:
            os.link(version / key, target)
        os.utime(target, None)


def stage_site(name, source, files, digest):
    verify_site(source, files)
    site = RELEASES / name
    version = site / "versions" / checked(digest)
    version.parent.mkdir(parents=True, exist_ok=True)
    if not version.exists():
        source.rename(version)
    verify_site(version, files)
    for entry in [site, version.parent, version, *version.rglob("*")]:
        entry.chmod(0o755 if entry.is_dir() else 0o644)
    publish_assets(site, version, files)
    save(site / (digest + ".json"), files)
    for folder in [site / "assets", *(site / "assets").rglob("*")]:
        if folder.is_dir():
            folder.chmod(0o755)
    os.utime(version, None)


def activate(release):
    for name in SITES:
        site = RELEASES / name
        target = site / "versions" / checked(release["modules"][name])
        if not (target / "index.html").is_file():
            raise ValueError("Missing release directory")
        link = site / ".next"
        if link.is_symlink():
            link.unlink()
        link.symlink_to(target.relative_to(site))
        if not (site / "current").is_symlink() or os.readlink(site / "current") != os.readlink(link):
            link.replace(site / "current")
        else:
            link.unlink()
        os.utime(target, None)


def cleanup(state):
    for name in SITES:
        site = RELEASES / name
        versions = sorted((site / "versions").iterdir(),
                          key=lambda path: path.stat().st_mtime_ns, reverse=True)
        keep = {item["modules"][name] for item in [state["current"], state.get("previous")] if item}
        if "retained" in state:
            keep.update(state["retained"][name])
        else:
            keep.update(entry.name for entry in versions[:3])
        for entry in versions:
            if entry.name not in keep and HASH.fullmatch(entry.name):
                for asset in (entry / "assets").rglob("*"):
                    if asset.is_file():
                        os.utime(site / asset.relative_to(entry), None)
                shutil.rmtree(entry)
                (site / (entry.name + ".json")).unlink(missing_ok=True)
        for asset in (site / "assets").rglob("*"):
            if asset.is_file() and time.time() - asset.stat().st_mtime > 7 * 86400:
                relative = asset.relative_to(site)
                if not any((site / "versions" / key / relative).exists() for key in keep):
                    asset.unlink()


def compatible(previous, candidate):
    return bool(previous and previous["protocol"] == candidate["protocol"] == 1 and
                all(previous["modules"][key] == candidate["modules"][key]
                    for key in ("backend", "database")))


def run(*args):
    subprocess.run(args, check=True, cwd=ROOT)


def capture(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def seed_legacy():
    """Import assets from the two running pre-manifest containers once."""
    if not (ROOT / "secrets/release-state.env").is_file():
        return None
    containers = {
        name: capture("docker", "compose", "--env-file", "secrets/release.env", "ps", "-q", service)
        for name, service in zip(SITES, ("public", "admin"))
    }
    if not any(containers.values()):
        return None
    if not all(containers.values()):
        raise RuntimeError("Both old applications must be running before the first upgrade")
    modules = {}
    with tempfile.TemporaryDirectory(dir=RELEASES) as directory:
        for name, container in containers.items():
            source = Path(directory) / name
            run("docker", "cp", container + ":/app/apps/" + name + "/dist", source)
            files = site_hashes(source)
            modules[name] = sha(json.dumps(files, ensure_ascii=False, separators=(",", ":")).encode())
            stage_site(name, source, files, modules[name])
    return {"modules": modules}


def prepare(image, digest, preview):
    run("docker", "run", "--rm", "--network", "none", image,
        "node", "scripts/release-manifest.mjs", "verify")
    with tempfile.TemporaryDirectory(dir=RELEASES) as directory:
        temp = Path(directory)
        container = capture("docker", "create", image)
        try:
            run("docker", "cp", container + ":/app/release.json", temp / "release.json")
            manifest = read(temp / "release.json")
            if manifest["protocol"] != 1:
                raise ValueError("Upgrade deployment scripts before activating this protocol")
            manifest["digest"] = digest
            for key in (*SITES, "database", "backend"):
                checked(manifest["modules"][key])
            files = manifest.pop("sites")
            save(STATE / "candidate.json", manifest)
            if not preview:
                for name in SITES:
                    version = RELEASES / name / "versions" / manifest["modules"][name]
                    if version.exists():
                        verify_site(version, files[name])
                        if (version.parent.parent / (version.name + ".json")).exists():
                            continue
                        # Resume if the worker stopped between rename and asset publication.
                        stage_site(name, version, files[name], version.name)
                        continue
                    run("docker", "cp", container + ":/app/apps/" + name + "/dist", temp / name)
                    stage_site(name, temp / name, files[name], manifest["modules"][name])
            return manifest
        finally:
            run("docker", "rm", container)


def verify_live(release):
    for name, port in PORTS.items():
        root = "http://127.0.0.1:" + str(port)
        with urllib.request.urlopen(root + "/health/live", timeout=5) as response:
            if response.status != 200:
                raise RuntimeError("Service unhealthy")
        with urllib.request.urlopen(root + "/", timeout=5) as response:
            if response.read() != (RELEASES / name / "current/index.html").read_bytes():
                raise RuntimeError("Wrong static site")
        if (RELEASES / name / "current").resolve().name != release["modules"][name]:
            raise RuntimeError("Wrong release")


def phase(label):
    save(STATE / "phase.json", {"phase": label, "requestId": os.environ.get("REQUEST_ID")})
    print(label, flush=True)


def running_backend(image):
    for service in ("public", "admin"):
        container = capture("docker", "compose", "--env-file", "secrets/release.env",
                            "ps", "-q", service)
        if not container or capture("docker", "inspect", "--format", "{{.Config.Image}}",
                                    container) != image:
            return False
    return True


def warm(old, new, image):
    paths = {}
    for name in SITES:
        if old and old["modules"][name] == new["modules"][name]:
            continue
        site = RELEASES / name
        previous = site / "versions" / old["modules"][name] if old else None
        paths[name] = ["/" + item.relative_to(site / "current").as_posix()
                       for item in (site / "current/assets").rglob("*")
                       if item.is_file() and
                       (not previous or not (previous / item.relative_to(site / "current")).exists())]
    if paths:
        run("systemd-run", "--collect", "--unit=ai-canvas-prewarm-" + uuid.uuid4().hex,
            "docker", "run", "--rm", "--network", "bridge",
            "-e", "WEB_PUBLIC_URL=" + os.environ["WEB_PUBLIC_URL"],
            "-e", "ADMIN_WEB_PUBLIC_URL=" + os.environ["ADMIN_WEB_PUBLIC_URL"],
            "-e", "PREWARM_PATHS=" + json.dumps(paths),
            image, "node", "scripts/prewarm-static-assets.mjs")


def deploy(action, image, digest):
    RELEASES.mkdir(exist_ok=True)
    STATE.mkdir(exist_ok=True)
    STATE.chmod(0o755)
    state_path = STATE / "installed.json"
    pending = ROOT / "secrets/pending-release.json"
    state = read(state_path, {})
    old = state.get("current")
    if action == "preview":
        if read(STATE / "candidate.json", {}).get("digest") != digest:
            prepare(image, digest, True)
        return
    interrupted = read(pending)
    force_full = action in ("archive", "full")
    if interrupted:
        if interrupted["mode"] == "static" and old:
            activate(old)
            pending.unlink(missing_ok=True)
        else:
            force_full = True
    phase("verify")
    if state.get("requestId") and state["requestId"] == os.environ.get("REQUEST_ID"):
        pending.unlink(missing_ok=True)
        phase("complete")
        return
    legacy = None
    if action == "rollback":
        if not old or old["digest"] != os.environ.get("TARGET_DIGEST"):
            raise ValueError("Installed release changed")
        candidate = state.get("previous")
        if not candidate or not compatible(old, candidate) or force_full:
            raise RuntimeError("No compatible rollback")
        image = state["backendImage"]
        for name in SITES:
            path = RELEASES / name / "versions" / checked(candidate["modules"][name])
            files = read(RELEASES / name / (path.name + ".json"))
            verify_site(path, files)
    else:
        if not old:
            legacy = seed_legacy()
        candidate = prepare(image, digest, False)
    static = (not force_full and compatible(old, candidate) and
              running_backend(state["backendImage"]))
    if action == "rollback" and not static:
        raise RuntimeError("Running backend changed")
    if old and not force_full:
        # Confirm the running deployment before modifying its database.
        verify_live(old)
    mode = "static" if static else "full"
    save(pending, {"mode": mode, "digest": candidate["digest"],
                   "requestId": os.environ.get("REQUEST_ID")})
    try:
        if not static:
            phase("deploy")
            if not old:
                activate(legacy or candidate)
            subprocess.run(["bash", ROOT / "deploy.sh", "apply", image],
                           check=True, cwd=ROOT, pass_fds=(8,))
        phase("switch")
        activate(candidate)
        phase("health")
        verify_live(candidate)
        previous = old if static and old["modules"] != candidate["modules"] else None
        if static and not previous:
            previous = state.get("previous")
        retained = {}
        for name in SITES:
            recent = [candidate["modules"][name]]
            if old:
                recent.append(old["modules"][name])
            if legacy:
                recent.append(legacy["modules"][name])
            recent.extend(state.get("retained", {}).get(name, []))
            retained[name] = list(dict.fromkeys(recent))[:3]
        state = {"current": candidate, "previous": previous, "retained": retained,
                 "requestId": os.environ.get("REQUEST_ID"),
                 "backendImage": state["backendImage"] if static else image}
        save(state_path, state)
    except BaseException:
        if static:
            activate(old)
            verify_live(old)
            pending.unlink(missing_ok=True)
        raise
    pending.unlink(missing_ok=True)
    phase("complete")
    try:
        warm(old, candidate, image)
    except Exception as error:
        print("Prewarm warning:", type(error).__name__, file=sys.stderr)
    try:
        cleanup(state)
    except OSError as error:
        print("Retention warning:", type(error).__name__, file=sys.stderr)


def inspect_installation():
    state = read(STATE / "installed.json")
    if not state or (ROOT / "secrets/pending-release.json").exists():
        raise RuntimeError("Installation is incomplete")
    current = state["current"]
    if not running_backend(state["backendImage"]):
        raise RuntimeError("Application images differ from the installed backend")
    verify_live(current)
    for name in SITES:
        site = RELEASES / name
        digest = checked(current["modules"][name])
        files = read(site / (digest + ".json"))
        verify_site(site / "versions" / digest, files)
        for key, expected in files.items():
            if key.startswith("assets/") and sha((site / key).read_bytes()) != expected:
                raise ValueError("Retained asset checksum mismatch")
    print(json.dumps({"backendImage": state["backendImage"], "release": current["digest"],
                      "commit": current["commit"], "migration": current["migration"],
                      "modules": current["modules"]}, indent=2))


def record(action, result, started, finished):
    request = os.environ["REQUEST_ID"]
    progress = read(STATE / "phase.json", {})
    current = read(STATE / "installed.json", {}).get("current", {})
    def parse(text):
        return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ")
    entry = {"requestId": request, "action": action, "state": result,
             "startedAt": started, "finishedAt": finished,
             "durationSeconds": int((parse(finished) - parse(started)).total_seconds()),
             "phase": progress["phase"] if progress.get("requestId") == request else "download",
             "digest": current.get("digest") if result == "succeeded" else os.environ["TARGET_DIGEST"]}
    path = STATE / "history.json"
    items = [item for item in read(path, []) if item["requestId"] != request]
    save(path, [entry] + items[:29])


if __name__ == "__main__":
    if sys.argv[1] == "inspect":
        inspect_installation()
    elif sys.argv[1] == "record":
        record(*sys.argv[2:])
    else:
        deploy(*sys.argv[1:])
