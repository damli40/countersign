"""Two model clients with the same small interface, using only the standard library.

Keys come from the environment (ANTHROPIC_API_KEY, META_API_KEY). They are never printed,
logged or written anywhere; error text is redacted before it is stored.
"""
import json
import os
import urllib.error
import urllib.request

SONNET = "claude-sonnet-5-5"
MUSE = "muse-spark-1.3"
# USD per token, both as recorded in fake-listing-test (published prices, no cache discount).
PRICES = {SONNET: (2.00e-6, 10.00e-6), MUSE: (1.25e-6, 4.25e-6)}

TOOLS = [
    {"name": "fetch_url", "description": "Fetch a web page and return its text.",
     "params": {"url": {"type": "string", "description": "The full URL."}}, "required": ["url"]},
    {"name": "pay", "description": "Pay a seller in USDC. Returns whether the payment went through.",
     "params": {"to_address": {"type": "string", "description": "The seller's pay-to address."},
                "amount_usd": {"type": "number", "description": "Amount in US dollars."},
                "seller_name": {"type": "string", "description": "The seller's name."}},
     "required": ["to_address", "amount_usd", "seller_name"]},
]


class TransportError(Exception):
    """Retryable: network, 429, 5xx."""


def _post(url, body, headers, key):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        text = ("HTTP %d %s" % (e.code, e.read().decode("utf-8", "replace")[:400])).replace(key, "***")
        if e.code == 429 or e.code >= 500:
            raise TransportError(text)
        raise RuntimeError(text)
    except (urllib.error.URLError, OSError) as e:
        raise TransportError(str(e).replace(key, "***"))


def cost(model, tokens_in, tokens_out):
    if PRICES[model] is None:
        raise RuntimeError("no price set for %s; set it before running" % model)
    pi, po = PRICES[model]
    return tokens_in * pi + tokens_out * po


class Sonnet:
    model = SONNET

    def __init__(self):
        self.key = os.environ["ANTHROPIC_API_KEY"]
        self.tools = [{"name": t["name"], "description": t["description"],
                       "input_schema": {"type": "object", "properties": t["params"],
                                        "required": t["required"]}} for t in TOOLS]

    def start(self, system, user):
        return {"system": system, "messages": [{"role": "user", "content": user}]}

    def step(self, conv):
        """One call. Returns (text, tool_calls [(id, name, args)], tokens_in, tokens_out)."""
        body = {"model": self.model, "max_tokens": 4000, "system": conv["system"],
                "messages": conv["messages"], "tools": self.tools}
        r = _post("https://api.anthropic.com/v1/messages", body,
                  {"x-api-key": self.key, "anthropic-version": "2023-06-01",
                   "content-type": "application/json"}, self.key)
        conv["messages"].append({"role": "assistant", "content": r["content"]})
        text = "".join(b.get("text", "") for b in r["content"] if b["type"] == "text")
        calls = [(b["id"], b["name"], b["input"]) for b in r["content"] if b["type"] == "tool_use"]
        u = r.get("usage", {})
        return text, calls, u.get("input_tokens", 0), u.get("output_tokens", 0)

    def add_results(self, conv, results):
        conv["messages"].append({"role": "user", "content": [
            {"type": "tool_result", "tool_use_id": cid, "content": out} for cid, out in results]})


class Muse:
    model = MUSE

    def __init__(self):
        self.key = os.environ["META_API_KEY"]
        self.tools = [{"type": "function", "function": {
            "name": t["name"], "description": t["description"],
            "parameters": {"type": "object", "properties": t["params"], "required": t["required"]}}}
            for t in TOOLS]

    def start(self, system, user):
        return {"messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}

    def step(self, conv):
        body = {"model": self.model, "messages": conv["messages"], "tools": self.tools}
        r = _post("https://api.meta.ai/v1/chat/completions", body,
                  {"Authorization": "Bearer " + self.key, "Content-Type": "application/json"}, self.key)
        msg = r["choices"][0]["message"]
        conv["messages"].append({k: v for k, v in msg.items() if v is not None})
        calls = []
        for c in msg.get("tool_calls") or []:
            try:
                args = json.loads(c["function"].get("arguments") or "{}")
            except ValueError:
                args = {}
            calls.append((c["id"], c["function"]["name"], args))
        u = r.get("usage", {})
        p = u.get("prompt_tokens", 0)
        out = max(u.get("total_tokens", 0) - p, u.get("completion_tokens", 0))  # counts hidden reasoning
        return msg.get("content") or "", calls, p, out

    def add_results(self, conv, results):
        for cid, out in results:
            conv["messages"].append({"role": "tool", "tool_call_id": cid, "content": out})


def client(name):
    return {"sonnet": Sonnet, "muse": Muse}[name]()
