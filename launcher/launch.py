"""One-click launcher for Trend: production build of the API + web app on localhost.

Started by `Start Trend.command` (macOS) or `Start Trend.bat` (Windows) through
`uv run --project backend`, so it runs on the backend's Python and its dependencies are installed.
Standard library only.

    python launcher/launch.py            build what's stale (app + Chrome extension), start API + web,
                                         open the browser
    python launcher/launch.py --rebuild  force a fresh frontend build
    python launcher/launch.py --no-sync  don't pull missing market data from Yahoo before starting
    python launcher/launch.py package    zip the project (+ market data) to share with friends

Logs are JSON Lines, one object per line, all written through `JsonlLog` below:
    backend/logs/api.jsonl     API (app + uvicorn + one record per request)
    backend/logs/setup.jsonl   data preparation
    frontend/logs/ui.jsonl     UI server + browser errors/navigations (via POST /api/log)
    frontend/logs/build.jsonl  npm install + next build
    extension/logs/build.jsonl npm install + build of the Chrome extension
Lines the apps already write as JSON pass through untouched; anything else (Next.js banner, a crash
traceback, npm output) is wrapped into a record, so every line of every file parses as JSON.
The previous run of each file is kept as *.prev.jsonl.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
import zipfile
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
STANDALONE = FRONTEND / ".next" / "standalone"
BUILD_STAMP = STANDALONE / ".trend-build-stamp"
EXTENSION = ROOT / "extension"
EXTENSION_DIST = EXTENSION / "dist"
EXTENSION_STAMP = EXTENSION_DIST / ".trend-build-stamp"
IS_WINDOWS = os.name == "nt"

# files whose change means the Chrome extension must be rebuilt
EXTENSION_INPUTS = ["src", "scripts", "manifest.json", "package.json", "package-lock.json", "tsconfig.json"]

# files whose change means the frontend must be rebuilt
BUILD_INPUTS = [
    "src",
    "public",
    "package.json",
    "package-lock.json",
    "next.config.ts",
    "tsconfig.json",
    "postcss.config.mjs",
    "components.json",
]

if IS_WINDOWS:
    os.system("")  # turn on ANSI colours in the Windows console


def bold(msg: str) -> None:
    print(f"\033[1m{msg}\033[0m", flush=True)


def info(msg: str) -> None:
    print(f"  {msg}", flush=True)


class LaunchError(Exception):
    pass


def tool(name: str) -> str:
    path = shutil.which(name)
    if not path:
        raise LaunchError(f"'{name}' was not found on PATH.")
    return path


# ---------------------------------------------------------------- logging


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _guess_level(line: str) -> str:
    low = line.lower()
    if "traceback" in low or "error" in low or "\u2a2f" in line or "failed" in low:
        return "error"
    if "warn" in low or "\u26a0" in line:  # Next.js error / warning markers
        return "warning"
    return "info"


class JsonlLog:
    """The one writer of every log file: JSON lines pass through, anything else gets wrapped."""

    def __init__(self, path: Path, service: str, fresh: bool = True) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        if fresh and path.exists():
            path.replace(path.with_name(path.stem + ".prev.jsonl"))
        self.path = path
        self.service = service
        self._lock = threading.Lock()
        self._file = path.open("a", encoding="utf-8")

    def write(self, level: str, logger: str, msg: str, **fields: object) -> dict[str, object]:
        record: dict[str, object] = {
            "ts": _now(),
            "level": level,
            "service": self.service,
            "logger": logger,
            "msg": msg,
            **{k: v for k, v in fields.items() if v is not None},
        }
        self._emit(json.dumps(record, ensure_ascii=False, default=str))
        return record

    def line(self, raw: str, logger: str) -> dict[str, object] | None:
        """Record one line of a child's output. Returns the record (None for blank lines)."""
        text = raw.rstrip("\r\n")
        if not text.strip():
            return None
        if text.startswith("{"):
            try:
                record = json.loads(text)
            except ValueError:
                pass
            else:
                if isinstance(record, dict):
                    self._emit(text)
                    return record
        return self.write(_guess_level(text), logger, text, source="stdout")

    def _emit(self, text: str) -> None:
        with self._lock:
            self._file.write(text + "\n")
            self._file.flush()

    def close(self) -> None:
        self._file.close()


_setup_logs: dict[Path, JsonlLog] = {}


def setup_log(path: Path, service: str) -> JsonlLog:
    """Setup/build logs: one file per launch, shared by every step that writes to it."""
    if path not in _setup_logs:
        _setup_logs[path] = JsonlLog(path, service)
    return _setup_logs[path]


def run(cmd: list[str], cwd: Path, env: dict[str, str] | None = None, log: JsonlLog | None = None) -> None:
    """Run a setup step; on failure show the tail of its output."""
    started = time.monotonic()
    res = subprocess.run(
        cmd, cwd=cwd, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    out = res.stdout + res.stderr
    if log:
        name = Path(cmd[0]).stem
        for raw in out.splitlines():
            log.line(raw, name)
        log.write(
            "info" if res.returncode == 0 else "error",
            "launcher",
            f"{name} {' '.join(cmd[1:])} exited {res.returncode}",
            command=[name, *cmd[1:]],
            exit_code=res.returncode,
            duration_ms=round((time.monotonic() - started) * 1000),
        )
    if res.returncode != 0:
        tail = "\n".join(out.strip().splitlines()[-25:])
        raise LaunchError(f"'{Path(cmd[0]).name} {' '.join(cmd[1:])}' failed:\n{tail}")


# ---------------------------------------------------------------- setup


def check_node() -> None:
    node = tool("node")
    version = subprocess.run([node, "-v"], capture_output=True, text=True).stdout.strip().lstrip("v")
    major, minor = (int(x) for x in version.split(".")[:2])
    if (major, minor) < (20, 9):
        raise LaunchError(f"Node.js {version} is too old; install 20.9 or newer from https://nodejs.org")
    info(f"node {version}")


def env_files() -> None:
    env = BACKEND / ".env"
    if not env.exists():
        shutil.copy(BACKEND / ".env.example", env)
        info("created backend/.env")


def auto_sync_enabled() -> bool:
    """APP_AUTO_SYNC from the environment or backend/.env (on unless set to false/0/no/off)."""
    value = os.environ.get("APP_AUTO_SYNC")
    env = BACKEND / ".env"
    if value is None and env.exists():
        for line in env.read_text(encoding="utf-8", errors="replace").splitlines():
            key, _, val = line.strip().partition("=")
            if key.strip().upper() == "APP_AUTO_SYNC":
                value = val.strip().strip("\"'")
    return (value or "true").lower() not in ("false", "0", "no", "off")


def sync_data() -> None:
    """Append the bars the source CSV is missing (Yahoo keeps ~30 days). Never blocks the start."""
    info("pulling missing market data from Yahoo (--no-sync to skip)")
    log = setup_log(BACKEND / "logs" / "setup.jsonl", "api")
    started = time.monotonic()
    try:
        res = subprocess.run(
            [sys.executable, "-m", "scripts.sync_data"],
            cwd=BACKEND,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
        )
    except subprocess.TimeoutExpired:
        info("data update timed out; starting with the data you have")
        log.write("warning", "launcher", "sync_data timed out", duration_ms=180_000)
        return
    lines = (res.stdout + res.stderr).splitlines()
    for raw in lines:
        log.line(raw, "sync_data")
    log.write(
        "info" if res.returncode == 0 else "warning",
        "launcher",
        f"sync_data exited {res.returncode}",
        exit_code=res.returncode,
        duration_ms=round((time.monotonic() - started) * 1000),
    )
    summary = res.stdout.strip().splitlines()[:1] if res.returncode == 0 else lines[-1:]
    note = summary[0] if summary else "no output"
    info(note if res.returncode == 0 else f"data update skipped, starting with the data you have ({note})")


def prepare_data() -> None:
    raw = BACKEND / "data" / "raw"
    if any(p.suffix.lower() == ".csv" and ".example." not in p.name for p in raw.glob("*.csv")):
        info("converting CSVs in backend/data/raw/ (skips unchanged files)")
        run(
            [sys.executable, "-m", "scripts.prepare_data"],
            cwd=BACKEND,
            log=setup_log(BACKEND / "logs" / "setup.jsonl", "api"),
        )
    if not list((BACKEND / "data").glob("nifty_1m_*.parquet")):
        info("No market data yet: put a CSV in backend/data/raw/ (see its README). Starting anyway.")


def npm_install() -> None:
    marker = FRONTEND / "node_modules" / ".package-lock.json"
    lock = FRONTEND / "package-lock.json"
    if marker.exists() and marker.stat().st_mtime >= lock.stat().st_mtime:
        info("frontend dependencies up to date")
        return
    info("installing frontend dependencies (first run takes a minute)")
    run(
        [tool("npm"), "ci", "--no-audit", "--no-fund", "--loglevel=error"],
        cwd=FRONTEND,
        log=setup_log(FRONTEND / "logs" / "build.jsonl", "ui"),
    )


def source_hash(base: Path = FRONTEND, inputs: list[str] = BUILD_INPUTS) -> str:
    h = hashlib.sha256()
    for name in inputs:
        p = base / name
        files = sorted(f for f in p.rglob("*") if f.is_file()) if p.is_dir() else [p] if p.exists() else []
        for f in files:
            st = f.stat()
            h.update(f"{f.relative_to(base).as_posix()}:{st.st_size}:{st.st_mtime_ns}\n".encode())
    return h.hexdigest()


def build_frontend(api_url: str, force: bool) -> None:
    digest = source_hash()
    server = STANDALONE / "server.js"
    if not force and server.exists() and BUILD_STAMP.exists() and BUILD_STAMP.read_text() == digest:
        info("frontend build up to date")
        return
    info("building the frontend (a minute or two; only when the code changed)")
    env = {**os.environ, "API_URL": api_url, "NEXT_TELEMETRY_DISABLED": "1"}
    run(
        [tool("npm"), "run", "build"],
        cwd=FRONTEND,
        env=env,
        log=setup_log(FRONTEND / "logs" / "build.jsonl", "ui"),
    )
    # the standalone server does not include static assets; copy them next to it
    shutil.copytree(FRONTEND / ".next" / "static", STANDALONE / ".next" / "static", dirs_exist_ok=True)
    if (FRONTEND / "public").is_dir():
        shutil.copytree(FRONTEND / "public", STANDALONE / "public", dirs_exist_ok=True)
    BUILD_STAMP.write_text(digest)


def build_extension(force: bool, reveal: bool) -> None:
    """Build the Chrome extension into extension/dist (only when its code changed).

    Chrome can't be told to install it from here: it is loaded once by hand ("Load unpacked"),
    after which Chrome keeps reading extension/dist. A failure here never stops the app.
    """
    if not (EXTENSION / "package.json").exists():
        return
    log = setup_log(EXTENSION / "logs" / "build.jsonl", "extension")
    first_time = not (EXTENSION_DIST / "manifest.json").exists()
    try:
        marker = EXTENSION / "node_modules" / ".package-lock.json"
        lock = EXTENSION / "package-lock.json"
        if not marker.exists() or marker.stat().st_mtime < lock.stat().st_mtime:
            info("installing Chrome extension dependencies")
            run([tool("npm"), "ci", "--no-audit", "--no-fund", "--loglevel=error"], cwd=EXTENSION, log=log)
        # the extension also bundles the strategy core shared with the web app
        digest = source_hash(EXTENSION, EXTENSION_INPUTS) + source_hash(FRONTEND, ["src/lib/trend-core"])
        if not force and EXTENSION_STAMP.exists() and EXTENSION_STAMP.read_text() == digest:
            info("Chrome extension up to date  (extension/dist)")
            return
        info("building the Chrome extension")
        run([tool("npm"), "run", "build"], cwd=EXTENSION, log=log)
        EXTENSION_STAMP.write_text(digest)
    except LaunchError as e:
        info(f"\033[33mChrome extension not built\033[0m (the app still starts): {e}")
        info("details: extension/logs/build.jsonl")
        return

    dist = EXTENSION_DIST.resolve()
    if first_time:
        bold("Chrome extension: one-time setup")
        info("1. In Chrome open  chrome://extensions  and switch on 'Developer mode' (top right)")
        info("2. Click 'Load unpacked' and choose this folder:")
        info(f"     {dist}")
        info("3. Open your TradingView chart (1 minute, NIFTY) and click the Trend icon to pick v1/v2/v3")
        if reveal:
            reveal_folder(dist)
    else:
        info("Chrome extension updated: in chrome://extensions click the reload icon on 'Trend for")
        info("TradingView', then refresh your TradingView tab.")


def reveal_folder(path: Path) -> None:
    """Show the folder in Finder / Explorer, ready for Chrome's 'Load unpacked' dialog."""
    try:
        if IS_WINDOWS:
            subprocess.Popen(["explorer", str(path)])
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(path)])
    except OSError:
        pass


# ---------------------------------------------------------------- servers


def port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex(("127.0.0.1", port)) != 0


def pick_port(preferred: int) -> int:
    for port in range(preferred, preferred + 50):
        if port_free(port):
            return port
    raise LaunchError(f"no free port near {preferred}")


class Server:
    """A child process whose output goes to its JSONL log (and errors to the console)."""

    def __init__(
        self, name: str, cmd: list[str], cwd: Path, env: dict[str, str], log: Path, port: int
    ) -> None:
        self.name = name
        self.jsonl = JsonlLog(log, service=name)
        self.log = log
        self.proc = subprocess.Popen(
            cmd,
            cwd=cwd,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        self.jsonl.write("info", "launcher", f"started {name}", pid=self.proc.pid, port=port)
        self._pump_thread = threading.Thread(target=self._pump, daemon=True)
        self._pump_thread.start()

    def _pump(self) -> None:
        assert self.proc.stdout
        for raw in self.proc.stdout:
            record = self.jsonl.line(raw, logger="stdout")
            if record and str(record.get("level", "")).lower() in ("error", "critical", "fatal"):
                print(f"  [{self.name}] {record.get('msg', '')}", flush=True)

    def alive(self) -> bool:
        return self.proc.poll() is None

    def stop(self) -> None:
        if not self.alive():
            self._pump_thread.join(timeout=2)
            self.jsonl.write("error", "launcher", f"{self.name} exited", exit_code=self.proc.returncode)
            return
        if IS_WINDOWS:
            subprocess.run(["taskkill", "/PID", str(self.proc.pid), "/T", "/F"], capture_output=True)
        else:
            self.proc.terminate()
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self._pump_thread.join(timeout=2)
        self.jsonl.write("info", "launcher", f"stopped {self.name}", exit_code=self.proc.returncode)


def wait_http(url: str, server: Server, seconds: float) -> None:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if not server.alive():
            raise LaunchError(f"the {server.name} server exited; see {server.log.relative_to(ROOT)}")
        try:
            with urllib.request.urlopen(url, timeout=2):
                return
        except OSError:
            time.sleep(0.5)
    raise LaunchError(f"the {server.name} server did not answer at {url}; see {server.log.relative_to(ROOT)}")


def start(args: argparse.Namespace) -> None:
    servers: list[Server] = []

    stopping = threading.Event()

    def shutdown(*_: object) -> None:
        # closing the window delivers the signal more than once (directly and via uv):
        # only the first one interrupts, so repeats cannot break the cleanup and orphan a server
        if not stopping.is_set():
            stopping.set()
            raise KeyboardInterrupt

    for name in ("SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"):  # SIGHUP: macOS window closed
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), shutdown)

    try:
        bold("Setup")
        check_node()
        env_files()
        if not args.no_sync and auto_sync_enabled():
            sync_data()
        prepare_data()
        npm_install()
        if not args.no_extension:
            build_extension(args.rebuild, reveal=not args.no_browser)

        api_port = pick_port(args.api_port)
        web_port = pick_port(args.web_port if args.web_port != api_port else api_port + 1)
        api_url = f"http://127.0.0.1:{api_port}"
        web_url = f"http://localhost:{web_port}"

        bold("Starting")
        info(f"API on port {api_port}  (log: backend/logs/api.jsonl)")
        api_env = {
            **os.environ,
            "APP_ENV": "local",
            "APP_LOG_FORMAT": "json",
            "APP_CORS_ORIGINS": f'["{web_url}", "http://127.0.0.1:{web_port}"]',
            "PYTHONUNBUFFERED": "1",
        }
        api = Server(
            "api",
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(api_port)],
            BACKEND,
            api_env,
            BACKEND / "logs" / "api.jsonl",
            api_port,
        )
        servers.append(api)
        wait_http(f"{api_url}/api/v1/health", api, 90)

        # built after the API is up: pages prerendered at build time read from it
        build_frontend(api_url, args.rebuild)

        info(f"UI on port {web_port}  (log: frontend/logs/ui.jsonl)")
        web_env = {
            **os.environ,
            "API_URL": api_url,
            "PORT": str(web_port),
            "HOSTNAME": "127.0.0.1",
            "NODE_ENV": "production",
            "LOG_FORMAT": "json",
            "NEXT_TELEMETRY_DISABLED": "1",
        }
        web = Server(
            "ui", [tool("node"), "server.js"], STANDALONE, web_env, FRONTEND / "logs" / "ui.jsonl", web_port
        )
        servers.append(web)
        wait_http(f"http://127.0.0.1:{web_port}/", web, 60)

        bold("Trend is running")
        info(f"App:      {web_url}/strategy")
        info(f"Rules:    {web_url}/rules")
        info(f"API docs: {api_url}/docs")
        if (EXTENSION_DIST / "manifest.json").exists():
            info(f"Chrome extension: {EXTENSION_DIST.resolve()}  (alerts on your TradingView chart)")
        info("Close this window or press Ctrl-C to stop.")
        if not args.no_browser:
            webbrowser.open(f"{web_url}/strategy")

        while all(s.alive() for s in servers):
            time.sleep(1)
        dead = next(s for s in servers if not s.alive())
        raise LaunchError(f"the {dead.name} server stopped; see {dead.log.relative_to(ROOT)}")
    except KeyboardInterrupt:
        print()
        bold("Stopping")
    finally:
        stopping.set()
        for s in reversed(servers):
            s.stop()


# ---------------------------------------------------------------- package


def package(_: argparse.Namespace) -> None:
    """Zip the committed files plus the prepared market data, ready to send."""
    bold("Package")
    files = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    paths = [ROOT / p for p in files.stdout.split("\0") if p]
    data = sorted((BACKEND / "data").glob("nifty_1m_*.parquet"))
    paths += data
    out_dir = ROOT / "dist"
    out_dir.mkdir(exist_ok=True)
    out = out_dir / f"Trend-{datetime.now():%Y-%m-%d}.zip"
    executables = {"Start Trend.command", "dev.sh"}
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for p in paths:
            if not p.is_file():
                continue
            arc = Path("Trend") / p.relative_to(ROOT)
            zi = zipfile.ZipInfo.from_file(p, arc.as_posix())
            zi.compress_type = zipfile.ZIP_DEFLATED
            if p.name in executables:
                zi.external_attr = 0o100755 << 16
            z.writestr(zi, p.read_bytes())
    size = out.stat().st_size / 1_048_576
    info(f"{len(paths)} files ({len(data)} data files) -> {out.relative_to(ROOT)} ({size:.1f} MB)")
    info("Friends unzip it and double-click 'Start Trend' (.command on Mac, .bat on Windows).")


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("command", nargs="?", default="start", choices=["start", "package"])
    parser.add_argument("--rebuild", action="store_true", help="force a fresh frontend + extension build")
    parser.add_argument("--no-extension", action="store_true", help="don't build the Chrome extension")
    parser.add_argument("--no-browser", action="store_true", help="don't open the browser")
    parser.add_argument("--no-sync", action="store_true", help="don't pull missing market data first")
    parser.add_argument("--api-port", type=int, default=int(os.environ.get("API_PORT", 8000)))
    parser.add_argument("--web-port", type=int, default=int(os.environ.get("WEB_PORT", 3000)))
    args = parser.parse_args()
    try:
        (package if args.command == "package" else start)(args)
    except LaunchError as e:
        print(f"\n\033[31merror:\033[0m {e}", file=sys.stderr, flush=True)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
