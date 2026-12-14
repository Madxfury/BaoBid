"""The auctioneer console with no terminal (--service): no hardware, no network.

  python tools/service_test.py

Under launchd the console has no terminal: its input is empty and closed at once.
A plain console takes that as "quit" (as when you close the input), so --service
must keep it running, waiting for the gateway and the website.
"""
import os, subprocess, sys, time

TOOLS = os.path.dirname(os.path.abspath(__file__))
HERE = [sys.executable, "-u", os.path.join(TOOLS, "auctioneer.py"), "console", "--no-pay", "--port", "auto"]


def run(extra, wait):
    """Start the console with its input closed; (still running after `wait` s, its output)."""
    p = subprocess.Popen(HERE + extra, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         text=True, env={**os.environ, "HOME": os.environ.get("BAOBID_TEST_HOME", "/nonexistent-home")})
    end = time.time() + wait
    while time.time() < end and p.poll() is None:
        time.sleep(0.1)
    alive = p.poll() is None
    if alive:
        p.terminate()
    out = p.communicate(timeout=10)[0]
    return alive, out


failures = 0


def check(name, ok, out=""):
    global failures
    print(("PASS  " if ok else "FAIL  ") + name)
    if not ok:
        failures += 1
        print("      " + out.strip().replace("\n", "\n      "))


alive, out = run([], 4)
check("a plain console starts, then quits when its input closes (unchanged)", not alive and "open <price>" in out, out)

alive, out = run(["--service"], 4)
check("--service keeps running with no terminal", alive, out)
check("--service says it runs as a service", "running as a background service" in out, out)

alive, out = run(["--service", "--site", "https://baobid.example"], 4)
check("--service with a public site and no key file keeps running", alive, out)
check("... and says the operator key is missing", "deployer.json" in out, out)

print(f"\n{'all passed' if not failures else f'{failures} failed'}")
sys.exit(1 if failures else 0)
