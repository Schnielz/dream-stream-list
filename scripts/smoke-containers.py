"""CI-only real ARM64 image checks on an isolated runner Docker daemon.

No host mounts, credentials, live target access or deployment operations.
"""
import json
import re
import subprocess
import time
import urllib.error
import urllib.request
import uuid

prefix = "dsl-smoke-" + uuid.uuid4().hex[:12]
network, edge, volume = prefix + "-net", prefix + "-edge", prefix + "-data"
api, web = prefix + "-api", prefix + "-web"
origin = "https://ci.invalid"


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def wait_healthy(container):
    # HEALTHCHECK runs every 30 s without a start period. A slow first probe on
    # the shared Pi runner (ADR-26) must not exhaust the wait before the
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
    docker("run", "-d", "--name", api, "--platform", "linux/arm64",
           "--network", network, "--network-alias", "api", "--user", "1000:1000",
           "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
           "--pids-limit", "128", "--memory", "512m", "--cpus", "1",
           "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=32m,uid=1000,gid=1000",
           "--mount", f"type=volume,source={volume},target=/data",
           "-e", f"DREAM_STREAM_APPLICATION_ORIGIN={origin}", "dsl-api:test-arm64")
    wait_healthy(api)


try:
    for image in ("dsl-api:test-arm64", "dsl-web:test-arm64"):
        assert docker("image", "inspect", "-f", "{{.Architecture}}", image) == "arm64"
    docker("network", "create", "--internal", network)
    docker("network", "create", edge)
    docker("volume", "create", volume)
    run_api()
    docker("run", "-d", "--name", web, "--platform", "linux/arm64",
           "--network", edge, "--user", "1000:1000",
           "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
           "--pids-limit", "64", "--memory", "128m", "--cpus", "0.5",
           "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m,uid=1000,gid=1000",
           "-p", "127.0.0.1::8080", "dsl-web:test-arm64")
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
    status, body, _ = request("/health")
    assert status == 200 and json.loads(body) == {"status": "ok"}
    assert request("/v1/streams")[0] == 401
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
    print("ARM64 hardened images: HTML/JS/404, API/Origin, native hashing/SQLite and persisted login passed")
finally:
    for container in (web, api):
        # Do not print application logs: future handlers may contain private data.
        subprocess.run(["docker", "rm", "-f", container], check=False, capture_output=True)
    subprocess.run(["docker", "volume", "rm", volume], check=False, capture_output=True)
    subprocess.run(["docker", "network", "rm", network], check=False, capture_output=True)
    subprocess.run(["docker", "network", "rm", edge], check=False, capture_output=True)
