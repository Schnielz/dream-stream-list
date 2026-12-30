"""CI-only real amd64 image checks on an isolated runner Docker daemon.

No host mounts, credentials, live target access or deployment operations.
"""
import http.client
import json
import re
import subprocess
import time
import urllib.error
import urllib.request
import uuid

prefix = "dsl-smoke-" + uuid.uuid4().hex[:12]
network, edge, volume = prefix + "-net", prefix + "-edge", prefix + "-data"
api, web, media = prefix + "-api", prefix + "-web", prefix + "-media"
media_secrets, media_cache = prefix + "-media-secrets", prefix + "-media-cache"
origin = "https://ci.invalid"

# ADR-31: synthetic, random secrets written into a throwaway volume (never a
# host mount, never printed); the cache volume is handed to UID 1000.
MEDIA_SETUP = """
const fs = require('node:fs');
const crypto = require('node:crypto');
for (const name of ['minio_access_key', 'minio_secret_key', 'media_internal_key']) {
  fs.writeFileSync('/s/' + name, crypto.randomBytes(32).toString('base64url') + '\\n', { mode: 0o400 });
  fs.chownSync('/s/' + name, 1000, 1000);
}
fs.chownSync('/cache', 1000, 1000);
"""

# ADR-31 Phase 0 open item: sharp inside the real image under the media
# memory limit. 24-MP inputs (16-bit PNG with alpha and 8-bit JPEG) decode to
# the same pixel buffers as photos; solid colour keeps them below 10 MiB.
MEDIA_ENCODE = """
const { encodeImage } = await import('/app/apps/api/dist/media/encoder.js');
const { default: sharp } = await import('sharp');
const results = [];
for (const format of ['png', 'jpeg']) {
  let image = sharp({ create: { width: 6000, height: 4000, channels: format === 'png' ? 4 : 3,
    background: { r: 30, g: 140, b: 200, alpha: 0.6 } } });
  image = format === 'png' ? image.toColourspace('rgb16').png({ compressionLevel: 9 }) : image.jpeg({ quality: 90 });
  const input = await image.toBuffer();
  const meta = await sharp(input).metadata();
  const started = Date.now();
  const output = await encodeImage(input, 'image/' + format);
  results.push({ format, depth: meta.depth, inputBytes: input.length, width: output.width, height: output.height,
    milliseconds: Date.now() - started, maxRssMegabytes: Math.round(process.resourceUsage().maxRSS / 1024) });
}
console.log(JSON.stringify(results));
"""


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def wait_healthy(container):
    # HEALTHCHECK runs every 30 s without a start period. A slow first probe on
    # a shared or slow CI runner must not exhaust the wait before the
    # second and third probes; unhealthy still fails immediately.
    for _ in range(100):
        status = docker("inspect", "-f", "{{.State.Health.Status}}", container)
        if status == "healthy":
            return
        if status == "unhealthy":
            raise RuntimeError("Container is unhealthy")
        time.sleep(1)
    raise RuntimeError("Healthcheck timed out")


def run_api():
    docker("run", "-d", "--name", api, "--platform", "linux/amd64",
           "--network", network, "--network-alias", "api", "--user", "1000:1000",
           "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
           "--pids-limit", "128", "--memory", "512m", "--cpus", "1",
           "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=32m,uid=1000,gid=1000",
           "--mount", f"type=volume,source={volume},target=/data",
           "-e", f"DREAM_STREAM_APPLICATION_ORIGIN={origin}", "dsl-api:test-amd64")
    wait_healthy(api)


try:
    for image in ("dsl-api:test-amd64", "dsl-web:test-amd64"):
        assert docker("image", "inspect", "-f", "{{.Architecture}}", image) == "amd64"
    docker("network", "create", "--internal", network)
    docker("network", "create", edge)
    docker("volume", "create", volume)
    run_api()
    docker("run", "-d", "--name", web, "--platform", "linux/amd64",
           "--network", edge, "--user", "1000:1000",
           "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
           "--pids-limit", "64", "--memory", "128m", "--cpus", "0.5",
           "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m,uid=1000,gid=1000",
           "-p", "127.0.0.1::8080", "dsl-web:test-amd64")
    docker("network", "connect", network, web)
    wait_healthy(web)
    assert set(json.loads(docker("inspect", "-f", "{{json .NetworkSettings.Networks}}", web))) == {network, edge}
    assert set(json.loads(docker("inspect", "-f", "{{json .NetworkSettings.Networks}}", api))) == {network}
    assert not json.loads(docker("inspect", "-f", "{{json .HostConfig.PortBindings}}", api))
    address = docker("port", web, "8080/tcp").splitlines()[0]

    def request(path, payload=None, request_origin=origin):
        data = None if payload is None else json.dumps(payload).encode()
        req = urllib.request.Request("http://" + address + path, data=data,
                                     headers={"Host": "ci.invalid", "Origin": request_origin,
                                              "Content-Type": "application/json",
                                              "X-Forwarded-For": "203.0.113.1"})
        try:
            response = urllib.request.urlopen(req, timeout=5)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            return response.status, response.read().decode(), response.headers

    status, page, _ = request("/")
    assert status == 200 and "<app-root>" in page
    asset = re.search(r'src="([^"]+\.js)"', page)[1]
    assert request("/" + asset.lstrip("/"))[0] == 200
    assert request("/missing.js")[0] == 404
    assert request("/missing.json")[0] == 404
    status, body, health_headers = request("/health")
    assert status == 200 and json.loads(body) == {"status": "ok"}
    status, _, api_headers = request("/v1/streams")
    assert status == 401

    # #412: every app and asset answer carries the headers of
    # docker/security-headers.conf exactly once; API answers never the app CSP.
    with open("docker/security-headers.conf", encoding="utf-8") as conf:
        expected = dict(re.findall(r'^add_header ([A-Za-z-]+) "([^"]*)" always;$', conf.read(), re.MULTILINE))
    assert len(expected) == 4, expected
    for path, code in (("/", 200), ("/" + asset.lstrip("/"), 200), ("/sw.js", 200),
                       ("/manifest.webmanifest", 200), ("/share", 200), ("/missing.js", 404)):
        status, _, headers = request(path)
        assert status == code, (path, status)
        for name, value in expected.items():
            assert headers.get_all(name) == [value], (path, name, headers.get_all(name))
    for headers in (health_headers, api_headers):
        assert expected["Content-Security-Policy"] not in headers.get_all("Content-Security-Policy", [])
        for name in expected:
            assert len(headers.get_all(name, [])) <= 1, (name, headers.get_all(name))

    credentials = {"username": "CI-Smoke", "password": "synthetic-ci-only"}
    assert request("/v1/auth/register", credentials, "https://wrong.invalid")[0] == 403
    assert request("/v1/auth/register", credentials)[0] == 201
    # Recreate, not merely restart: proves named-volume persistence and DNS refresh.
    docker("stop", "--time", "30", api)
    docker("rm", api)
    run_api()
    time.sleep(11)  # nginx's Docker DNS cache is valid for ten seconds.
    status, _, headers = request("/v1/auth/login", credentials)
    assert status == 200
    cookies = headers.get_all("Set-Cookie")
    assert cookies and any("Secure" in cookie and "HttpOnly" in cookie for cookie in cookies)
    print("amd64 hardened images: HTML/JS/404, API/Origin, native hashing/SQLite and persisted login passed")

    # ADR-31: the image route accepts bodies above the global 16k (the API
    # answers, here 403 without session/CSRF) and nginx refuses > 11 MiB.
    def send_body(path, method, length, body=None):
        connection = http.client.HTTPConnection(address, timeout=30)
        connection.putrequest(method, path, skip_host=True)
        for name, value in (("Host", "ci.invalid"), ("Origin", origin), ("Content-Type", "image/jpeg"),
                            ("Content-Length", str(length))):
            connection.putheader(name, value)
        connection.endheaders()
        if body is not None:
            connection.send(body)
        response = connection.getresponse()
        result = response.status, response.read().decode(errors="replace"), response.getheader("Cache-Control")
        connection.close()
        return result

    def send_share(path, method, body):
        # http.client does not follow the 303 fallback redirect.
        connection = http.client.HTTPConnection(address, timeout=30)
        connection.putrequest(method, path, skip_host=True)
        for name, value in (("Host", "ci.invalid"), ("Origin", origin),
                            ("Content-Type", "multipart/form-data; boundary=ci"),
                            ("Content-Length", str(len(body)))):
            connection.putheader(name, value)
        connection.endheaders()
        connection.send(body)
        response = connection.getresponse()
        result = (response.status, response.read().decode(errors="replace"),
                  response.getheader("Location"), response.getheader("Cache-Control"))
        connection.close()
        return result

    image_path = "/v1/streams/stream-" + str(uuid.uuid4()) + "/images/" + str(uuid.uuid4())
    status, body, cache_control = send_body(image_path, "PUT", 64 * 1024, b"\xff\xd8\xff" + b"\0" * (64 * 1024 - 3))
    assert status == 403 and json.loads(body)["error"]["code"] == "FORBIDDEN" and "no-store" in cache_control
    assert send_body(image_path, "PUT", 12 * 1024 * 1024)[0] == 413
    assert send_body("/v1/auth/login", "POST", 20 * 1024)[0] == 413

    # ADR-31 phase 3a: without an active SW, POST /share is a friendly 303,
    # not the global 16k 413; control files and the GET fallback stay usable.
    multipart = (b"--ci\r\nContent-Disposition: form-data; name=\"text\"\r\n\r\n" +
                 b"x" * (1024 * 1024) + b"\r\n--ci--\r\n")
    status, _, location, _ = send_share("/share", "POST", multipart)
    assert status == 303 and location == "/share?failed=1", location
    status, _, headers = request("/sw.js")
    assert status == 200 and "no-cache" in headers.get("Cache-Control", "")
    status, page, headers = request("/share")
    assert status == 200 and "<app-root>" in page
    assert "no-cache" in headers.get("Cache-Control", "")

    # ADR-31: the media entry point starts in the same image with file
    # secrets and an own cache volume, answers health and refuses keyless calls.
    docker("volume", "create", media_secrets)
    docker("volume", "create", media_cache)
    docker("run", "--rm", "--platform", "linux/amd64", "--user", "0:0", "--network", "none",
           "--mount", f"type=volume,source={media_secrets},target=/s",
           "--mount", f"type=volume,source={media_cache},target=/cache",
           "--entrypoint", "node", "dsl-api:test-amd64", "-e", MEDIA_SETUP)
    docker("run", "-d", "--name", media, "--platform", "linux/amd64",
           "--network", network, "--user", "1000:1000",
           "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
           "--pids-limit", "64", "--memory", "640m", "--memory-swap", "640m", "--cpus", "1",
           "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m,uid=1000,gid=1000",
           "--mount", f"type=volume,source={media_secrets},target=/run/secrets,readonly",
           "--mount", f"type=volume,source={media_cache},target=/cache",
           # TEST-NET address on an internal network: never reachable.
           "-e", "DREAM_STREAM_MEDIA_S3_ENDPOINT=http://192.0.2.1:9090",
           "-e", "DREAM_STREAM_MEDIA_S3_ACCESS_KEY_FILE=/run/secrets/minio_access_key",
           "-e", "DREAM_STREAM_MEDIA_S3_SECRET_KEY_FILE=/run/secrets/minio_secret_key",
           "-e", "DREAM_STREAM_MEDIA_INTERNAL_KEY_FILE=/run/secrets/media_internal_key",
           "--health-cmd", "node -e \"fetch('http://127.0.0.1:3002/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))\"",
           "--health-interval", "5s",
           "dsl-api:test-amd64", "node", "apps/api/dist/media-server.js")
    wait_healthy(media)
    assert docker("exec", media, "node", "-e",
                  "fetch('http://127.0.0.1:3002/internal/objects').then(r=>console.log(r.status))") == "401"
    assert set(json.loads(docker("inspect", "-f", "{{json .NetworkSettings.Networks}}", media))) == {network}

    encoded = docker("run", "--rm", "--platform", "linux/amd64", "--user", "1000:1000",
                     "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                     "--pids-limit", "64", "--memory", "640m", "--memory-swap", "640m", "--cpus", "1",
                     "--network", "none", "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m,uid=1000,gid=1000",
                     "--entrypoint", "node", "dsl-api:test-amd64", "--input-type=module", "-e", MEDIA_ENCODE)
    results = json.loads(encoded.splitlines()[-1])
    assert [r["format"] for r in results] == ["png", "jpeg"] and results[0]["depth"] == "ushort"
    for result in results:
        assert result["inputBytes"] <= 10 * 1024 * 1024
        assert (result["width"], result["height"]) == (2048, 1365)
    print("ADR-31 media in the amd64 image under 640m:", json.dumps(results))
finally:
    for container in (web, api, media):
        # Do not print application logs: future handlers may contain private data.
        subprocess.run(["docker", "rm", "-f", container], check=False, capture_output=True)
    for name in (volume, media_secrets, media_cache):
        subprocess.run(["docker", "volume", "rm", name], check=False, capture_output=True)
    subprocess.run(["docker", "network", "rm", network], check=False, capture_output=True)
    subprocess.run(["docker", "network", "rm", edge], check=False, capture_output=True)
