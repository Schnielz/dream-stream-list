"""Render only the two approved image references; no Git/network operations."""
import re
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
            r"^([ \t]+image:[ \t]+" + re.escape(IMAGES[service])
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


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit("Usage: update-deployment-compose.py SOURCE DEST WEB_DIGEST API_DIGEST")
    try:
        update_file(*sys.argv[1:])
    except (ValueError, OSError) as error:
        sys.exit(str(error))
