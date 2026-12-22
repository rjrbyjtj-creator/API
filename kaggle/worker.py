import os, re, time, glob, shutil, subprocess, urllib.request
from pathlib import Path

import requests
import torch
from huggingface_hub import hf_hub_download
from kaggle_secrets import UserSecretsClient

# Secrets must be configured in Kaggle -> Add-ons -> Secrets.
secrets = UserSecretsClient()
RENDER_CALLBACK_URL = secrets.get_secret("RENDER_CALLBACK_URL").rstrip("/")
WORKER_SHARED_SECRET = secrets.get_secret("WORKER_SHARED_SECRET")
if not RENDER_CALLBACK_URL.startswith("https://") or not WORKER_SHARED_SECRET:
    raise RuntimeError("Missing RENDER_CALLBACK_URL or WORKER_SHARED_SECRET Kaggle Secret")

HEADERS = {"Authorization": f"Bearer {WORKER_SHARED_SECRET}"}
STARTED = time.time()
MAX_RUNTIME = 11 * 3600 + 40 * 60
WORK = Path("/kaggle/working")

def run(args, cwd=None, env=None):
    print("$", " ".join(map(str, args)), flush=True)
    subprocess.run(args, cwd=cwd, env=env, check=True)

def callback(route, payload):
    response = requests.post(RENDER_CALLBACK_URL + route, json=payload, headers=HEADERS, timeout=25)
    response.raise_for_status()
    return response

# Confirm the requested Kaggle GPU is actually available.
if not torch.cuda.is_available():
    raise RuntimeError("CUDA unavailable. Enable GPU for this Kaggle Kernel.")
print("CUDA:", torch.version.cuda, "GPU count:", torch.cuda.device_count(), flush=True)
for i in range(torch.cuda.device_count()):
    print("GPU", i, torch.cuda.get_device_name(i), flush=True)

# Apply the CUDA driver library path fix used by the tested Notebook.
candidates = glob.glob("/usr/local/nvidia/lib64/libcuda.so.*")
fix_dir = WORK / "cuda-fix"
fix_dir.mkdir(exist_ok=True)
if candidates:
    link = fix_dir / "libcuda.so"
    if link.exists() or link.is_symlink():
        link.unlink()
    link.symlink_to(candidates[0])
    os.environ["LIBRARY_PATH"] = f"{fix_dir}:/usr/local/nvidia/lib64:" + os.environ.get("LIBRARY_PATH", "")
    os.environ["LD_LIBRARY_PATH"] = f"{fix_dir}:/usr/local/nvidia/lib64:" + os.environ.get("LD_LIBRARY_PATH", "")

# Build llama.cpp for the Kaggle T4 (compute capability 7.5).
repo = WORK / "llama.cpp"
if repo.exists():
    shutil.rmtree(repo)
run(["git", "clone", "--depth", "1", "https://github.com/ggerganov/llama.cpp.git", str(repo)])
run(["cmake", "-S", str(repo), "-B", str(repo / "build"),
     "-DGGML_CUDA=ON", "-DCMAKE_CUDA_ARCHITECTURES=75",
     "-DCMAKE_BUILD_TYPE=Release", f"-DCMAKE_LIBRARY_PATH={fix_dir}"])
run(["cmake", "--build", str(repo / "build"), "--config", "Release", "-j", "2", "--target", "llama-server"])
server = repo / "build" / "bin" / "llama-server"
if not server.exists():
    raise RuntimeError("llama-server binary missing after build")

# These are the exact GGUF filenames tested in the uploaded Notebook.
model = hf_hub_download("mradermacher/UI-TARS-1.5-7B-GGUF", filename="UI-TARS-1.5-7B.Q4_K_M.gguf")
mmproj = hf_hub_download("mradermacher/UI-TARS-1.5-7B-GGUF", filename="UI-TARS-1.5-7B.mmproj-Q8_0.gguf")

server_log = open(WORK / "llama-server.log", "w")
server_proc = subprocess.Popen(
    [str(server), "-m", model, "--mmproj", mmproj, "--mmproj-offload",
     "-ngl", "99", "--host", "0.0.0.0", "--port", "8000", "-c", "4096"],
    stdout=server_log, stderr=subprocess.STDOUT, env=os.environ.copy()
)

health_url = "http://127.0.0.1:8000/health"
deadline = time.time() + 15 * 60
while time.time() < deadline:
    if server_proc.poll() is not None:
        raise RuntimeError("llama-server exited; inspect /kaggle/working/llama-server.log")
    try:
        if requests.get(health_url, timeout=5).ok:
            break
    except requests.RequestException:
        pass
    time.sleep(5)
else:
    raise TimeoutError("llama-server did not become healthy within 15 minutes")
print("llama-server healthy", flush=True)

# Open a Cloudflare Quick Tunnel to the local llama-server.
cloudflared = WORK / "cloudflared"
urllib.request.urlretrieve(
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64",
    cloudflared
)
cloudflared.chmod(0o755)
tunnel_log = open(WORK / "cloudflared.log", "w")
tunnel_proc = subprocess.Popen(
    [str(cloudflared), "tunnel", "--url", "http://127.0.0.1:8000", "--no-autoupdate"],
    stdout=tunnel_log, stderr=subprocess.STDOUT
)

worker_url = None
deadline = time.time() + 180
while time.time() < deadline:
    if tunnel_proc.poll() is not None:
        raise RuntimeError("Cloudflare tunnel stopped; inspect /kaggle/working/cloudflared.log")
    tunnel_log.flush()
    text = Path(WORK / "cloudflared.log").read_text(errors="ignore")
    match = re.search(r"https://[a-zA-Z0-9-]+\\.trycloudflare\\.com", text)
    if match:
        worker_url = match.group(0)
        break
    time.sleep(2)
if not worker_url:
    raise TimeoutError("Cloudflare Quick Tunnel URL not found")

callback("/internal/worker/ready", {
    "workerUrl": worker_url,
    "model": "UI-TARS-1.5-7B",
    "startedAt": int(STARTED),
    "sessionMaxSeconds": MAX_RUNTIME
})
print("Render notified: Worker ready", flush=True)

try:
    while time.time() - STARTED < MAX_RUNTIME:
        if server_proc.poll() is not None or tunnel_proc.poll() is not None:
            raise RuntimeError("llama-server or Cloudflare tunnel stopped")
        try:
            healthy = requests.get(health_url, timeout=8).ok
        except requests.RequestException:
            healthy = False
        if not healthy:
            raise RuntimeError("llama-server health check failed")
        callback("/internal/worker/heartbeat", {
            "workerUrl": worker_url,
            "timestamp": int(time.time()),
            "serverHealthy": healthy
        })
        time.sleep(45)
finally:
    for proc in (tunnel_proc, server_proc):
        if proc.poll() is None:
            proc.terminate()
    time.sleep(3)
    for proc in (tunnel_proc, server_proc):
        if proc.poll() is None:
            proc.kill()
    server_log.close()
    tunnel_log.close()
