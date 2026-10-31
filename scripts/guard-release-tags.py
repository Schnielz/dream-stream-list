#!/usr/bin/env python3
"""Fail closed unless both commit tags are demonstrably absent in GHCR."""
import base64
import http.client
import json
import os
import re

ANCHOR = 'sha-dcdf1340f9b9533a11867b3e95f01944089f9ef8'
ACCEPT = ('application/vnd.oci.image.index.v1+json, '
          'application/vnd.docker.distribution.manifest.list.v2+json, '
          'application/vnd.oci.image.manifest.v1+json, '
          'application/vnd.docker.distribution.manifest.v2+json')


def get(path, headers):
    connection = http.client.HTTPSConnection('ghcr.io', timeout=15)
    try:
        connection.request('GET', path, headers=headers)
        response = connection.getresponse()
        body = response.read(65537)
        if len(body) > 65536:
            raise ValueError('response too large')
        return response.status, body
    finally:
        connection.close()


def main():
    os.environ.pop('SSLKEYLOGFILE', None)
    sha = os.environ.get('GITHUB_SHA', '')
    if not re.fullmatch(r'[0-9a-f]{40}', sha):
        raise ValueError('invalid sha')
    token = os.environ.pop('GITHUB_TOKEN')
    if not token or any(c in token for c in '\r\n'):
        raise ValueError('invalid token')
    basic = base64.b64encode(('x-access-token:' + token).encode()).decode()
    for name in ('dream-stream-list', 'dream-stream-list-api'):
        scope = 'repository:schnielz/' + name + ':pull'
        status, body = get('/token?service=ghcr.io&scope=' + scope,
                           {'Authorization': 'Basic ' + basic})
        if status != 200:
            raise ValueError('authentication')
        bearer = json.loads(body)['token']
        if not isinstance(bearer, str) or not bearer or any(c in bearer for c in '\r\n'):
            raise ValueError('invalid bearer')
        headers = {'Authorization': 'Bearer ' + bearer, 'Accept': ACCEPT}
        prefix = '/v2/schnielz/' + name + '/manifests/'
        status, _ = get(prefix + ANCHOR, headers)
        if status != 200:
            raise ValueError('anchor')
        status, body = get(prefix + 'sha-' + sha, headers)
        if status != 404:
            raise ValueError('tag exists or is unverifiable')
        errors = json.loads(body)['errors']
        if (not isinstance(errors, list) or len(errors) != 1
                or not isinstance(errors[0], dict)
                or errors[0].get('code') != 'MANIFEST_UNKNOWN'):
            raise ValueError('ambiguous absence')
    print('Both commit tags absent under authenticated GHCR probes.')


if __name__ == '__main__':
    try:
        main()
    except BaseException:
        print('GHCR tag guard failed or inconclusive; refusing publication.')
        raise SystemExit(1) from None
