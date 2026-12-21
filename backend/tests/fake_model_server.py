"""A stand-in for an OpenAI-compatible model server (llama-server, Ollama).

Streams a scripted answer from POST /v1/chat/completions and records what it
was sent, so tests check the exact messages JustWiki builds without a model.
Also runs on its own for the browser tests and for trying the Ask page:

    python backend/tests/fake_model_server.py --port 8089
"""
import argparse
import json
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REFUSAL_TRIGGER = "機車"


def cite_every_passage(body: dict) -> str:
    """Default script: one sentence per passage it was given, each cited.
    A question mentioning 機車 gets the refusal sentence the prompt asks for."""
    system = body["messages"][0]["content"]
    question = body["messages"][-1]["content"]
    if REFUSAL_TRIGGER in question:
        return re.search(r"「(.+?)」", system).group(1)
    numbers = re.findall(r'<passage id="(\d+)"', system)
    return "".join(f"第 {n} 段的做法要照原文進行 [{n}]。\n\n" for n in numbers) or "沒有資料。"


class FakeModelServer:
    def __init__(self, reply=cite_every_passage, *, port: int = 0, chunk_delay: float = 0.0,
                 status: int = 200, chunk_chars: int = 3):
        # A string, or a function of the request body returning one.
        self.reply = reply
        self.chunk_delay = chunk_delay
        self.status = status
        self.chunk_chars = chunk_chars
        # While set, every request gets 503, as from a server still loading.
        self.down = False
        self.requests: list[dict] = []
        self.auth_headers: list[str | None] = []
        # Set once a client went away before the answer ended.
        self.client_left = threading.Event()
        self._httpd = ThreadingHTTPServer(("127.0.0.1", port), self._handler())
        self._thread = threading.Thread(
            target=self._httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True
        )

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self._httpd.server_address[1]}/v1"

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        # shutdown() waits for a serve loop; one that never started never answers.
        if self._thread.is_alive():
            self._httpd.shutdown()
        self._httpd.server_close()

    def _handler(self):
        server = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                if server.down:
                    self.send_error(503)
                    return
                if self.path != "/v1/models":
                    self.send_error(404)
                    return
                payload = json.dumps({"object": "list", "data": [{"id": "fake"}]}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def do_POST(self):
                if self.path == "/_fake":
                    # Browser tests switch the stand-in between up and down.
                    length = int(self.headers.get("Content-Length") or 0)
                    server.down = bool(json.loads(self.rfile.read(length))["down"])
                    self.send_response(204)
                    self.end_headers()
                    return
                if server.down:
                    self.send_error(503)
                    return
                if self.path != "/v1/chat/completions":
                    self.send_error(404)
                    return
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
                server.requests.append(body)
                server.auth_headers.append(self.headers.get("Authorization"))
                if server.status != 200:
                    payload = json.dumps({"error": {"message": "secret upstream detail"}}).encode()
                    self.send_response(server.status)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return
                text = server.reply(body) if callable(server.reply) else server.reply
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                deltas = [{"role": "assistant", "content": None}, {"reasoning_content": "thinking"}]
                deltas += [
                    {"content": text[i : i + server.chunk_chars]}
                    for i in range(0, len(text), server.chunk_chars)
                ]
                try:
                    for delta in deltas:
                        self._event({"choices": [{"index": 0, "delta": delta, "finish_reason": None}]})
                        time.sleep(server.chunk_delay)
                    self._event({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
                    self.wfile.write(b"data: [DONE]\n\n")
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError):
                    server.client_left.set()

            def _event(self, payload: dict) -> None:
                self.wfile.write(f"data: {json.dumps(payload, ensure_ascii=False)}\n\n".encode())
                self.wfile.flush()

        return Handler


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--port", type=int, default=8089)
    parser.add_argument("--chunk-delay", type=float, default=0.03)
    args = parser.parse_args()
    fake = FakeModelServer(port=args.port, chunk_delay=args.chunk_delay)
    print(f"Fake model server on {fake.base_url}", flush=True)
    fake._httpd.serve_forever()
