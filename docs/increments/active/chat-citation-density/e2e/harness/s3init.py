"""Create the bucket and the readiness object in the local MinIO with a SigV4-signed request (stdlib only)."""
import datetime
import hashlib
import hmac
import sys
import urllib.request

ENDPOINT, ACCESS, SECRET, BUCKET, KEY = sys.argv[1:6]
REGION = "us-east-1"


def sign(key, msg):
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()


def request(method, path, body=b""):
    now = datetime.datetime.now(datetime.UTC)
    amz, day = now.strftime("%Y%m%dT%H%M%SZ"), now.strftime("%Y%m%d")
    host = ENDPOINT.split("://")[1]
    payload = hashlib.sha256(body).hexdigest()
    headers = {"host": host, "x-amz-content-sha256": payload, "x-amz-date": amz}
    signed = ";".join(sorted(headers))
    canonical = "\n".join([method, path, "", "".join(f"{k}:{headers[k]}\n" for k in sorted(headers)), signed, payload])
    scope = f"{day}/{REGION}/s3/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amz, scope, hashlib.sha256(canonical.encode()).hexdigest()])
    k = sign(sign(sign(sign(("AWS4" + SECRET).encode(), day), REGION), "s3"), "aws4_request")
    signature = hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()
    headers["Authorization"] = f"AWS4-HMAC-SHA256 Credential={ACCESS}/{scope}, SignedHeaders={signed}, Signature={signature}"
    req = urllib.request.Request(ENDPOINT + path, data=body if method == "PUT" else None, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as response:
            return response.status
    except urllib.error.HTTPError as error:
        return f"{error.code} {error.read()[:200]!r}"


print("bucket", request("PUT", f"/{BUCKET}"))
print("readiness", request("PUT", f"/{BUCKET}/{KEY}", b"ready"))
