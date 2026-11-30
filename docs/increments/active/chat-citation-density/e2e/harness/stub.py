"""Stub OpenAI-compatible model for the #1007 isolated-stack check: chat completions (streamed, tool calls) and
embeddings. Every request body is appended to a JSONL log so the test can show what reached the model."""
import hashlib
import json
import math
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOG = sys.argv[2]
DIMENSIONS = 16


def embed(text):
    vector = [0.0] * DIMENSIONS
    for word in re.findall(r"\w+", text.lower()):
        h = int(hashlib.sha1(word.encode()).hexdigest(), 16)
        vector[h % DIMENSIONS] += 1.0
    norm = math.sqrt(sum(v * v for v in vector)) or 1.0
    return [v / norm for v in vector]


def fill(schema, question):
    if not isinstance(schema, dict):
        return None
    if "anyOf" in schema:
        return fill(schema["anyOf"][0], question)
    kind = schema.get("type")
    if isinstance(kind, list):
        kind = [k for k in kind if k != "null"][0] if [k for k in kind if k != "null"] else "null"
    if "enum" in schema:
        return schema["enum"][0]
    if kind == "object":
        return {k: fill(v, question) for k, v in (schema.get("properties") or {}).items()}
    if kind == "array":
        return [fill(schema.get("items") or {"type": "string"}, question)]
    if kind == "string":
        return question
    if kind in ("integer", "number"):
        return 0
    if kind == "boolean":
        return False
    return None


def text_of(message):
    content = message.get("content")
    if isinstance(content, list):
        return "".join(part.get("text", "") for part in content if isinstance(part, dict))
    return content or ""


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        self.send_json({"object": "list", "data": [{"id": "stub-answer", "object": "model", "owned_by": "stub"}]})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("content-length", "0"))) or b"{}")
        with open(LOG, "a", encoding="utf-8") as log:
            log.write(json.dumps({"at": time.time(), "path": self.path, "body": body}, ensure_ascii=False) + "\n")
        if self.path.endswith("embeddings"):
            inputs = body.get("input")
            inputs = [inputs] if isinstance(inputs, str) else inputs
            self.send_json({"object": "list", "model": body.get("model"),
                            "data": [{"object": "embedding", "index": i, "embedding": embed(t)} for i, t in enumerate(inputs)],
                            "usage": {"prompt_tokens": 1, "total_tokens": 1}})
            return
        messages = body.get("messages", [])
        users = [text_of(m) for m in messages if m.get("role") == "user" and not text_of(m).startswith("<system-reminder>")]
        question = users[-1] if users else ""
        tools = [t["function"]["name"] for t in body.get("tools") or []]
        last = messages[-1] if messages else {}
        answered_tool = any(m.get("role") == "tool" for m in messages)
        schema = ((body.get("response_format") or {}).get("json_schema") or {}).get("schema")
        if schema is not None:
            self.reply(body, content=json.dumps(fill(schema, question.split("\n")[0][:200]), ensure_ascii=False))
        elif "search_knowledge" in tools and not answered_tool:
            self.reply(body, tool=("search_knowledge", {"queries": [question.split("\n")[0][:200]]}))
        elif not tools and not answered_tool:
            self.reply(body, content="Câu hỏi về nghỉ phép")
        elif "UNCITED" in question:
            self.reply(body, content="Theo tài liệu, nhân viên chính thức được nghỉ phép năm 14 ngày làm việc, nhưng câu này cố ý không có trích dẫn.")
        else:
            self.reply(body, content="Theo quy chế nhân sự, nhân viên chính thức được nghỉ phép năm **14 ngày làm việc** [1]. "
                                     "Cứ đủ 5 năm công tác, số ngày phép được cộng thêm 1 ngày [1].\n\n"
                                     "Như vậy người làm 10 năm được 16 ngày.")

    def reply(self, body, content=None, tool=None):
        usage = {"prompt_tokens": 100, "completion_tokens": 20, "total_tokens": 120}
        if not body.get("stream"):
            message = {"role": "assistant", "content": content}
            if tool:
                message = {"role": "assistant", "content": None, "tool_calls": [{"id": "call_1", "type": "function",
                           "function": {"name": tool[0], "arguments": json.dumps(tool[1], ensure_ascii=False)}}]}
            self.send_json({"id": "stub", "object": "chat.completion", "created": int(time.time()), "model": body.get("model"),
                            "choices": [{"index": 0, "message": message, "finish_reason": "tool_calls" if tool else "stop"}],
                            "usage": usage})
            return
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("transfer-encoding", "chunked")
        self.end_headers()

        def send(payload):
            data = ("data: " + (payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)) + "\n\n").encode()
            self.wfile.write(b"%x\r\n%s\r\n" % (len(data), data))
            self.wfile.flush()

        def chunk(delta, finish=None):
            return {"id": "stub", "object": "chat.completion.chunk", "created": int(time.time()), "model": body.get("model"),
                    "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}

        send(chunk({"role": "assistant", "content": ""}))
        if tool:
            send(chunk({"tool_calls": [{"index": 0, "id": "call_1", "type": "function",
                                        "function": {"name": tool[0], "arguments": json.dumps(tool[1], ensure_ascii=False)}}]}))
            send(chunk({}, "tool_calls"))
        else:
            for piece in re.findall(r".{1,12}", content, re.S):
                send(chunk({"content": piece}))
                time.sleep(0.15)
            send(chunk({}, "stop"))
        send({"id": "stub", "object": "chat.completion.chunk", "created": int(time.time()), "model": body.get("model"),
              "choices": [], "usage": usage})
        send("[DONE]")
        self.wfile.write(b"0\r\n\r\n")
        self.wfile.flush()

    def send_json(self, payload):
        data = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
