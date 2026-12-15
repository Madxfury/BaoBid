"""The website relay keeps one connection open: no hardware, no network.

  python tools/relay_keepalive_test.py

Every bid goes from the console to <site>/api/live. Opening a new HTTPS
connection for each one costs a TCP and a TLS handshake before the first byte,
so Relay.call keeps one connection per thread. A stand-in site on localhost
counts the connections it is given and checks that:

  - many requests from one thread share one connection;
  - a connection the site closes after an answer is replaced, and nothing is lost;
  - a connection the site drops while idle is replaced, and the request is sent once;
  - an error answer still raises HTTPError with its status, as before;
  - each thread gets its own connection.
"""
import json, os, socket, sys, threading, time, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import auctioneer as A  # noqa: E402

seen = {"conns": 0, "posts": []}
mode = {"close_after": False, "status": 200}


class Site(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"  # keep-alive, as Vercel's edge does

    def setup(self):
        super().setup()
        seen["conns"] += 1
        seen["sock"] = self.connection

    def _answer(self, body):
        out = json.dumps(body).encode()
        self.send_response(mode["status"])
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        if mode["close_after"]:
            self.send_header("Connection", "close")
            self.close_connection = True
        self.end_headers()
        self.wfile.write(out)

    def do_GET(self):
        self._answer({"pending": [], "open": None})

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        seen["posts"].append(json.loads(self.rfile.read(n)))
        self._answer({"seq": len(seen["posts"])})

    def log_message(self, *a):
        pass


srv = ThreadingHTTPServer(("127.0.0.1", 0), Site)
threading.Thread(target=srv.serve_forever, daemon=True).start()
relay = A.Relay(f"http://127.0.0.1:{srv.server_address[1]}", poll=False)

failures = 0


def check(name, ok, detail=""):
    global failures
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f": {detail}"))
    failures += 0 if ok else 1


# 1. one thread, many requests, one connection
for i in range(10):
    relay.call("POST", {"sentMs": i, "lines": []}, path="/api/live")
check("10 posts share one connection", seen["conns"] == 1, f"{seen['conns']} connections")
check("every post arrived once, in order", [p["sentMs"] for p in seen["posts"]] == list(range(10)), seen["posts"])

# 2. the site closes the connection after answering: the next call opens a new one
mode["close_after"] = True
relay.call("POST", {"sentMs": 10, "lines": []}, path="/api/live")
mode["close_after"] = False
relay.call("POST", {"sentMs": 11, "lines": []}, path="/api/live")
check("a connection closed by the site is replaced", seen["conns"] == 2, f"{seen['conns']} connections")

# 3. the site drops an idle connection: the request goes out once, on a new connection
seen["sock"].shutdown(socket.SHUT_RDWR)  # the site drops the idle connection, as an edge does
time.sleep(0.2)
before = len(seen["posts"])
relay.call("POST", {"sentMs": 12, "lines": []}, path="/api/live")
check("a dropped idle connection is replaced", seen["conns"] == 3, f"{seen['conns']} connections")
check("the request after it is sent once", len(seen["posts"]) - before == 1 and seen["posts"][-1]["sentMs"] == 12,
      seen["posts"][before:])

# 4. error answers still raise HTTPError
mode["status"] = 401
try:
    relay.call("GET")
    check("a 401 raises HTTPError", False, "no exception")
except urllib.error.HTTPError as e:
    check("a 401 raises HTTPError", e.code == 401, e)
mode["status"] = 200
check("the connection is kept after an error answer", relay.call("GET")["open"] is None and seen["conns"] == 3,
      f"{seen['conns']} connections")

# 5. threads do not share a connection
t = threading.Thread(target=lambda: relay.call("GET"))
t.start()
t.join()
check("another thread opens its own connection", seen["conns"] == 4, f"{seen['conns']} connections")

srv.shutdown()
print(f"\n{'all passed' if not failures else f'{failures} failed'}")
sys.exit(1 if failures else 0)
