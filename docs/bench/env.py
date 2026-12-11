"""記錄這次基準測試跑在什麼環境：commit、版本、機器、作業系統、執行環境版本。

比對工具（compare.py）用這份資料判斷兩次結果能不能放在一起比：機器不同，數字就沒有意義。

用法：python3 env.py [OUT.json]（不給檔名就印出來）
其他腳本：from env import collect; result["env"] = collect(server_pid=pid)
"""
import datetime
import json
import os
import platform
import subprocess
import sys

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


def _run(*cmd, cwd=REPO):
    try:
        out = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return out.stdout.strip() if out.returncode == 0 else None


def _git():
    commit = _run("git", "rev-parse", "HEAD")
    if commit is None:
        return None
    return {
        "commit": commit,
        "branch": _run("git", "rev-parse", "--abbrev-ref", "HEAD"),
        # 有沒提交的改動時，結果不完全對應這個 commit
        "dirty": bool(_run("git", "status", "--porcelain", "--untracked-files=no")),
    }


def _version():
    try:
        with open(os.path.join(REPO, "VERSION")) as f:
            return f.read().strip()
    except OSError:
        return None


def _cpu_model():
    if sys.platform == "darwin":
        return _run("sysctl", "-n", "machdep.cpu.brand_string", cwd=None)
    try:
        with open("/proc/cpuinfo") as f:
            for line in f:
                if line.startswith("model name"):
                    return line.split(":", 1)[1].strip()
    except OSError:
        pass
    return platform.processor() or None


def _memory_gib():
    if sys.platform == "darwin":
        b = _run("sysctl", "-n", "hw.memsize", cwd=None)
        return round(int(b) / 2**30, 1) if b else None
    try:
        with open("/proc/meminfo") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    return round(int(line.split()[1]) / 2**20, 1)
    except OSError:
        pass
    return None


def _machine_model():
    if sys.platform == "darwin":
        return _run("sysctl", "-n", "hw.model", cwd=None)
    for path in ("/sys/devices/virtual/dmi/id/product_name", "/proc/device-tree/model"):
        try:
            with open(path) as f:
                return f.read().strip("\x00\n ") or None
        except OSError:
            continue
    return None


def _affinity(pid):
    try:
        return sorted(os.sched_getaffinity(pid))
    except (AttributeError, OSError):
        return None


def _image_id(image):
    return _run("docker", "image", "inspect", "--format", "{{.Id}}", image, cwd=None)


def collect(server_pid=None, image=None, **extra):
    """server_pid：受測的 uvicorn，記下它綁在哪幾顆 CPU；image：受測的 Docker image，記下它的 ID。"""
    env = {
        "captured_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "version": _version(),
        "git": _git(),
        "host": {
            "model": _machine_model(),
            "cpu": _cpu_model(),
            "logical_cpus": os.cpu_count(),
            "memory_gib": _memory_gib(),
            "os": f"{platform.system()} {platform.release()}",
            "arch": platform.machine(),
        },
        "python": platform.python_version(),
    }
    if server_pid is not None:
        affinity = _affinity(server_pid)
        env["server"] = {"pid": server_pid, "cpu_affinity": affinity, "cpu_count": len(affinity) if affinity else None}
    if image is not None:
        env["image"] = {"name": image, "id": _image_id(image)}
    env.update({k: v for k, v in extra.items() if v is not None})
    return env


if __name__ == "__main__":
    data = json.dumps(collect(), ensure_ascii=False, indent=1)
    if len(sys.argv) > 1:
        with open(sys.argv[1], "w") as f:
            f.write(data + "\n")
    else:
        print(data)
