"""Render only the two approved image references; no Git/network operations."""
import re
import os
import secrets
import stat
import sys
from pathlib import Path

IMAGES = {
    "web": "ghcr.io/schnielz/dream-stream-list",
    "api": "ghcr.io/schnielz/dream-stream-list-api",
}


def replace_image_digests(compose, web_digest, api_digest):
    for digest in (web_digest, api_digest):
        if not isinstance(digest, str) or not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
            raise ValueError("Invalid image digest")
    updated = compose
    for service, digest in zip(IMAGES, (web_digest, api_digest)):
        # Anchored exact repository (dots escaped), digest or one source token.
        pattern = re.compile(
            # Optional YAML anchor: the preview service reuses the API image
            # by alias (ADR-25), so each repository still appears exactly once.
            r"^([ \t]+image:[ \t]+(?:&[a-z][a-z0-9-]*[ \t]+)?" + re.escape(IMAGES[service])
            + r"@)(?:sha256:[0-9a-f]{64}|__" + service.upper()
            + r"_IMAGE_DIGEST__)([ \t]*(?:#.*)?)$", re.MULTILINE
        )
        updated, count = pattern.subn(lambda m: m[1] + digest + m[2], updated)
        if count != 1:
            raise ValueError(f"Expected exactly one {service} image reference; found {count}")
    if re.search(r"__[A-Z_]*IMAGE_DIGEST__", updated):
        raise ValueError("Unresolved image placeholder")
    return updated


def update_file(source, destination, web_digest, api_digest):
    updated = replace_image_digests(Path(source).read_text(), web_digest, api_digest)
    Path(destination).write_text(updated)


def update_deployed_file(source, destination, web_digest, api_digest):
    template = Path(source).read_text()
    path = Path(os.path.abspath(destination))
    directory = os.open(path.anchor, os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in path.parts[1:-1]:
            next_directory = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
            os.close(directory)
            directory = next_directory
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        with os.fdopen(fd, "r") as manifest:
            info = os.fstat(manifest.fileno())
            if not stat.S_ISREG(info.st_mode):
                raise ValueError("Deployed manifest must be a regular file")
            deployed = manifest.read()
        if re.search(r"__[A-Z_]*IMAGE_DIGEST__", deployed):
            raise ValueError("Deployed manifest must contain pinned image digests")
        normalized_template = replace_image_digests(template, web_digest, api_digest)
        normalized_deployed = replace_image_digests(deployed, web_digest, api_digest)
        if normalized_template != normalized_deployed:
            raise ValueError("Deployed manifest differs from reviewed template; manual review required")
        temporary = ".compose-update-" + secrets.token_hex(16)
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
        try:
            with os.fdopen(fd, "w") as output:
                os.fchmod(output.fileno(), stat.S_IMODE(info.st_mode))
                output.write(normalized_deployed)
            os.replace(temporary, path.name, src_dir_fd=directory, dst_dir_fd=directory)
        finally:
            try:
                os.unlink(temporary, dir_fd=directory)
            except FileNotFoundError:
                pass
    finally:
        os.close(directory)


if __name__ == "__main__":
    deployed = len(sys.argv) > 1 and sys.argv[1] == "--deployed"
    args = sys.argv[2:] if deployed else sys.argv[1:]
    if len(args) != 4:
        sys.exit("Usage: update-deployment-compose.py [--deployed] SOURCE DEST WEB_DIGEST API_DIGEST")
    try:
        (update_deployed_file if deployed else update_file)(*args)
    except (ValueError, OSError) as error:
        sys.exit(str(error))
