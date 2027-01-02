"""AgentMix universal Python SDK. Fail-closed SOCKS5 fetch; no direct path."""
import json, os, socket, ssl, time
from urllib.parse import urlparse

LLM_PRESETS = {
    "groq": {"base_url": "https://api.groq.com/openai/v1", "model": "llama-3.3-70b-versatile", "env_key": "GROQ_API_KEY"},
    "openrouter": {"base_url": "https://openrouter.ai/api/v1", "model": "meta-llama/llama-3.3-70b-instruct:free", "env_key": "OPENROUTER_API_KEY"},
    "gemini": {"base_url": "https://generativelanguage.googleapis.com/v1beta/openai", "model": "gemini-3-flash-preview", "env_key": "GEMINI_API_KEY"},
}

def proxy_env(socks_host="127.0.0.1", socks_port=1080, bridge_port=18080):
    return {"ALL_PROXY": f"socks5h://{socks_host}:{socks_port}", "all_proxy": f"socks5h://{socks_host}:{socks_port}",
            "HTTPS_PROXY": f"http://{socks_host}:{bridge_port}", "HTTP_PROXY": f"http://{socks_host}:{bridge_port}",
            "https_proxy": f"http://{socks_host}:{bridge_port}", "http_proxy": f"http://{socks_host}:{bridge_port}",
            "NO_PROXY": "localhost,127.0.0.1"}

def _recvn(s, n):
    buf = b""
    while len(buf) < n:
        d = s.recv(n - len(buf))
        if not d: raise ConnectionError("SOCKS5 closed early")
        buf += d
    return buf

class AgentMix:
    def __init__(self, socks_host="127.0.0.1", socks_port=1080, bridge_port=18080, timeout=120):
        self.socks_host, self.socks_port, self.bridge_port, self.timeout = socks_host, socks_port, bridge_port, timeout
    def _connect(self, host, port):
        s = socket.create_connection((self.socks_host, self.socks_port), timeout=self.timeout)
        s.sendall(b"\x05\x01\x00")
        if _recvn(s, 2) != b"\x05\x00": raise ConnectionError("SOCKS5 greeting rejected")
        h = host.encode()
        s.sendall(b"\x05\x01\x00\x03" + bytes([len(h)]) + h + port.to_bytes(2, "big"))
        head = _recvn(s, 4)
        if head[0] != 5 or head[1] != 0: raise ConnectionError(f"SOCKS5 CONNECT failed {head[1]}")
        atyp = head[3]
        if atyp == 1: _recvn(s, 6)
        elif atyp == 3: _recvn(s, _recvn(s, 1)[0] + 2)
        elif atyp == 4: _recvn(s, 18)
        else: raise ConnectionError("SOCKS5 bad atyp")
        return s
    def fetch(self, url, method="GET", headers=None, body=None):
        u = urlparse(url)
        if u.scheme not in ("http", "https"): raise ValueError("only http(s)")
        port = u.port or (443 if u.scheme == "https" else 80)
        t0 = time.time()
        s = self._connect(u.hostname, port)
        if u.scheme == "https":
            s = ssl.create_default_context().wrap_socket(s, server_hostname=u.hostname)
        body_b = body.encode() if isinstance(body, str) else (body or b"")
        lines = [f"{method} {(u.path or '/') + ('?' + u.query if u.query else '')} HTTP/1.1", f"Host: {u.netloc}",
                 "User-Agent: agentmix-universal-py/0.1.0", "Accept: */*", "Connection: close"]
        for k, v in (headers or {}).items(): lines.append(f"{k}: {v}")
        if body_b: lines.append(f"Content-Length: {len(body_b)}")
        s.sendall(("\r\n".join(lines) + "\r\n\r\n").encode() + body_b)
        raw = b""
        while True:
            d = s.recv(65536)
            if not d: break
            raw += d
        s.close()
        he = raw.index(b"\r\n\r\n")
        head = raw[:he].decode("latin1").split("\r\n")
        status = int(head[0].split(" ")[1])
        hdrs = {}
        for l in head[1:]:
            if ":" in l: k, v = l.split(":", 1); hdrs[k.strip().lower()] = v.strip()
        resp = raw[he+4:]
        if "chunked" in hdrs.get("transfer-encoding", ""):
            out, off = b"", 0
            while True:
                eol = resp.index(b"\r\n", off); size = int(resp[off:eol].strip() or b"0", 16)
                if not size: break
                out += resp[eol+2:eol+2+size]; off = eol + 2 + size + 2
            resp = out
        elif "content-length" in hdrs: resp = resp[:int(hdrs["content-length"])]
        return {"status": status, "headers": hdrs, "body": resp, "text": resp.decode("utf-8", "replace"),
                "total_ms": int((time.time() - t0) * 1000)}
    def check_ip(self, url="https://checkip.amazonaws.com"):
        r = self.fetch(url); return {"exit_ip": r["text"].strip(), "status": r["status"], "total_ms": r["total_ms"]}
    def llm(self, prompt, preset="groq", model=None, api_key=None):
        p = LLM_PRESETS[preset]
        key = api_key or os.environ.get(p["env_key"])
        if not key: raise ValueError(f"missing {p['env_key']} in env")
        r = self.fetch(p["base_url"] + "/chat/completions", method="POST",
                       headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                       body=json.dumps({"model": model or p["model"], "messages": [{"role": "user", "content": prompt}]}))
        return {"status": r["status"], "total_ms": r["total_ms"], "json": json.loads(r["text"])}
    def env(self): return proxy_env(self.socks_host, self.socks_port, self.bridge_port)
__all__ = ["AgentMix", "LLM_PRESETS", "proxy_env"]
