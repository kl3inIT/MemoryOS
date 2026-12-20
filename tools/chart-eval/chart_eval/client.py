import base64
import json
import time
import urllib.error
import urllib.request

# A reply that must end the whole run: auth or quota trouble, and a model that declines.
STOP_STATUSES = frozenset({401, 403, 429})


def ask(base_url: str, api_key: str, model: str, prompt: str, png: bytes, timeout: float = 180) -> dict:
    """One chat call with one image. Never retries. Returns a record without the key or the request."""
    image = base64.b64encode(png).decode()
    body = {
        "model": model,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": "data:image/png;base64," + image}},
                ],
            }
        ],
    }
    request = urllib.request.Request(  # noqa: S310 - the endpoint is the operator's own
        base_url.rstrip("/") + "/chat/completions",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + api_key},
        method="POST",
    )
    started = time.monotonic()
    record: dict = {"model": model, "status": None, "answer": None, "finish_reason": None, "refusal": None}
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310
            record["status"] = response.status
            payload = json.loads(response.read())
    except urllib.error.HTTPError as error:
        record["status"] = error.code
        record["error"] = error.read(300).decode("utf-8", "replace")
        payload = None
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as error:
        record["error"] = type(error).__name__
        payload = None
    record["seconds"] = round(time.monotonic() - started, 1)
    if payload is not None:
        choice = (payload.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        record["answer"] = message.get("content")
        record["finish_reason"] = choice.get("finish_reason")
        record["refusal"] = message.get("refusal") or (
            "content_filter" if choice.get("finish_reason") == "content_filter" else None
        )
        record["usage"] = payload.get("usage")
    return record
