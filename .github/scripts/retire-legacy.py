"""Retire only the authorized v1.8.3 release after verifying Rust v2.0.1.

Run by retire-legacy.yml on main. There are no configurable deletion targets.
The script is safe to import for offline tests; only main() uses credentials.
"""

import hashlib
import json
import os
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen


REPOSITORY = "alsharfa/Final-Fantasy-XV-Multiplayer-Comrades-PS4-Save-Editor"
CURRENT_TAG = "v2.0.1"
CURRENT_RELEASE_ID = 475018435
CURRENT_TAG_SHA = "7f693555f939a40d529f81072ba03a99dabb9e03"
LEGACY_TAG = "v1.8.3"
LEGACY_RELEASE_ID = 391734524
LEGACY_TAG_SHA = "be122654dd46445fb6978f392027f725d57a1987"
PREFIX = "FFXV_COMRADES_Rust_v2.0.1"
CHECKSUM_NAME = f"{PREFIX}_SHA256SUMS.txt"

# Reviewed, published artifacts. Check the bytes, not only API metadata.
EXPECTED_ASSETS = {
    f"{PREFIX}_Windows_x64.zip": (
        3801035,
        "2f7c5d67bac9b3db84dd72c436469be967d4d2138b7593e9f897962330758063",
    ),
    f"{PREFIX}_Source.zip": (
        462585,
        "d1b46d0c19b38453ebd91744366b4fc36d853f4f376404b1f5b1176aa5cb6977",
    ),
    f"{PREFIX}_Review.md": (
        11325,
        "4028bd9c21d76da1e1c4e6abd611d35fb67f1ce10aa4d870d745bd65ae27e0ae",
    ),
    CHECKSUM_NAME: (
        313,
        "d3d800ed9c7fbe77fde48f2bca9875455d11faabda6114ab9669cabf9b6f9c82",
    ),
}
DELETE_TARGETS = {
    f"releases/{LEGACY_RELEASE_ID}",
    f"git/refs/tags/{LEGACY_TAG}",
}


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        # Never forward the workflow token through an API redirect.
        return None


class GitHub:
    def __init__(self, token):
        self.token = token
        self.opener = build_opener(NoRedirect())

    def request(self, method, endpoint, optional=False):
        require(method in {"GET", "DELETE"}, "Unsupported API operation.")
        if method == "DELETE":
            require(endpoint in DELETE_TARGETS, "Deletion target is not authorized.")
        require(not endpoint.startswith("/") and ".." not in endpoint, "Invalid API path.")
        url = f"https://api.github.com/repos/{REPOSITORY}/{endpoint}"
        request = Request(
            url,
            method=method,
            headers={
                "Authorization": f"Bearer {self.token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "FFXV-Comrades-legacy-retirement",
            },
        )
        try:
            with self.opener.open(request, timeout=30) as response:
                if method == "DELETE":
                    require(response.status == 204, "Deletion did not return HTTP 204.")
                    return True
                require(response.status == 200, "GitHub did not return HTTP 200.")
                return json.load(response)
        except HTTPError as error:
            if error.code == 404 and optional:
                return None
            raise RuntimeError(
                f"GitHub {method} {endpoint} returned HTTP {error.code}; stopped. "
                "Repository rules and token permissions were not bypassed."
            ) from None

    def get(self, endpoint, optional=False):
        return self.request("GET", endpoint, optional)

    def delete(self, endpoint):
        return self.request("DELETE", endpoint, optional=True)


def release_by_identity(api, tag, release_id, optional=False):
    by_id = api.get(f"releases/{release_id}", optional=optional)
    by_tag = api.get(f"releases/tags/{tag}", optional=optional)
    if optional and by_id is None and by_tag is None:
        return None
    for value in (by_id, by_tag):
        require(
            isinstance(value, dict)
            and value.get("id") == release_id
            and value.get("tag_name") == tag,
            f"Release identity changed or its indexes disagree for {tag}; stopped.",
        )
    return by_id


def tag_by_identity(api, tag, sha, optional=False):
    value = api.get(f"git/ref/tags/{tag}", optional=optional)
    if value is None and optional:
        return None
    require(
        isinstance(value, dict)
        and value.get("ref") == f"refs/tags/{tag}"
        and value.get("object", {}).get("sha") == sha
        and value.get("object", {}).get("type") in {"commit", "tag"},
        f"Tag {tag} does not match its authorized object SHA; stopped.",
    )
    return value


def download_public_asset(name, expected_size):
    # All four assets belong to the published public release. Download without
    # authentication, so signed storage redirects never receive GH_TOKEN.
    url = (
        f"https://github.com/{REPOSITORY}/releases/download/"
        f"{CURRENT_TAG}/{quote(name)}"
    )
    request = Request(url, headers={"User-Agent": "FFXV-Comrades-legacy-retirement"})
    with urlopen(request, timeout=60) as response:
        require(response.status == 200, f"Download failed for {name}.")
        return response.read(expected_size + 1)


def current_snapshot(api, download=None):
    release = release_by_identity(api, CURRENT_TAG, CURRENT_RELEASE_ID)
    require(
        release.get("draft") is False
        and release.get("prerelease") is False
        and bool(release.get("published_at")),
        "The replacement Rust release is not a published stable release.",
    )
    tag_by_identity(api, CURRENT_TAG, CURRENT_TAG_SHA)
    assets = api.get(f"releases/{CURRENT_RELEASE_ID}/assets?per_page=100")
    require(isinstance(assets, list) and len(assets) == 4, "Rust release must have exactly four assets.")
    by_name = {asset.get("name"): asset for asset in assets if isinstance(asset, dict)}
    require(set(by_name) == set(EXPECTED_ASSETS), "Rust release asset names do not match the reviewed package.")
    snapshot = []
    downloaded = {}
    for name, (size, digest) in sorted(EXPECTED_ASSETS.items()):
        asset = by_name[name]
        require(type(asset.get("id")) is int and asset["id"] > 0, f"Invalid asset identity: {name}.")
        require(asset.get("state") == "uploaded", f"Asset is not uploaded: {name}.")
        require(asset.get("size") == size, f"Asset size mismatch: {name}.")
        remote_digest = asset.get("digest")
        require(remote_digest in {None, f"sha256:{digest}"}, f"API checksum mismatch: {name}.")
        snapshot.append((name, asset["id"], size, remote_digest, asset["state"]))
        if download is not None:
            data = download(name, size)
            require(len(data) == size, f"Downloaded size mismatch: {name}.")
            require(hashlib.sha256(data).hexdigest() == digest, f"Downloaded checksum mismatch: {name}.")
            downloaded[name] = data
            print(f"Verified {name}: sha256:{digest}", flush=True)
    if download is not None:
        checksums = {}
        for line in downloaded[CHECKSUM_NAME].decode("utf-8").splitlines():
            digest, name = line.split("  ", 1)
            require(name not in checksums, "Duplicate entry in published checksum manifest.")
            checksums[name] = digest
        expected = {name: value[1] for name, value in EXPECTED_ASSETS.items() if name != CHECKSUM_NAME}
        require(checksums == expected, "Published checksum manifest does not cover the three reviewed artifacts.")
        print(f"Verified published {CURRENT_TAG}, release {CURRENT_RELEASE_ID}, tag {CURRENT_TAG_SHA}.", flush=True)
    return tuple(snapshot)


def retire_legacy(api, download):
    verified = current_snapshot(api, download)
    legacy = release_by_identity(api, LEGACY_TAG, LEGACY_RELEASE_ID, optional=True)
    legacy_ref = tag_by_identity(api, LEGACY_TAG, LEGACY_TAG_SHA, optional=True)
    outcomes = []

    if legacy is not None:
        require(current_snapshot(api) == verified, "Rust release assets changed after verification; stopped.")
        # Recheck exact identities immediately before each destructive request.
        legacy = release_by_identity(api, LEGACY_TAG, LEGACY_RELEASE_ID, optional=True)
        tag_by_identity(api, LEGACY_TAG, LEGACY_TAG_SHA, optional=True)
        if legacy is not None:
            print(f"Deleting only legacy release {LEGACY_RELEASE_ID} ({LEGACY_TAG}).", flush=True)
            api.delete(f"releases/{LEGACY_RELEASE_ID}")
        require(
            release_by_identity(api, LEGACY_TAG, LEGACY_RELEASE_ID, optional=True) is None,
            "The legacy release still exists; its tag was left unchanged.",
        )
        outcomes.append(f"Removed legacy release {LEGACY_TAG} (ID {LEGACY_RELEASE_ID}).")
    else:
        outcomes.append(f"Legacy release {LEGACY_TAG} was already absent.")

    require(current_snapshot(api) == verified, "Rust release assets changed after verification; stopped.")
    require(
        release_by_identity(api, LEGACY_TAG, LEGACY_RELEASE_ID, optional=True) is None,
        "A release now occupies the legacy tag; stopped before deleting the tag.",
    )
    legacy_ref = tag_by_identity(api, LEGACY_TAG, LEGACY_TAG_SHA, optional=True)
    if legacy_ref is not None:
        print(f"Deleting only refs/tags/{LEGACY_TAG} at {LEGACY_TAG_SHA}.", flush=True)
        api.delete(f"git/refs/tags/{LEGACY_TAG}")
        require(
            api.get(f"git/ref/tags/{LEGACY_TAG}", optional=True) is None,
            "The legacy tag still exists; manual inspection is required.",
        )
        outcomes.append(f"Removed tag {LEGACY_TAG} at {LEGACY_TAG_SHA}.")
    else:
        outcomes.append(f"Legacy tag {LEGACY_TAG} was already absent.")

    require(current_snapshot(api) == verified, "Rust release changed during cleanup; inspect it before proceeding.")
    outcomes.append(f"Preserved Rust {CURRENT_TAG}, its exact tag, and all four verified assets.")
    outcomes.append("No branch, commit history, or other release/tag was modified.")
    for outcome in outcomes:
        print(outcome, flush=True)
    return outcomes


def main():
    require(os.environ.get("GITHUB_ACTIONS") == "true", "Run this only through retire-legacy.yml.")
    require(os.environ.get("GITHUB_REPOSITORY") == REPOSITORY, "Unexpected repository; stopped.")
    require(os.environ.get("GITHUB_REF") == "refs/heads/main", "Only the main branch may run retirement.")
    require(os.environ.get("GITHUB_EVENT_NAME") in {"push", "workflow_dispatch"}, "Unexpected workflow event.")
    token = os.environ.get("GH_TOKEN")
    require(bool(token), "The repository workflow token is unavailable.")
    outcomes = retire_legacy(GitHub(token), download_public_asset)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with Path(summary).open("a", encoding="utf-8") as stream:
            stream.write("## Legacy release retirement\n\n")
            stream.writelines(f"- {outcome}\n" for outcome in outcomes)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        message = str(error).replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
        print(f"::error::{message}", file=sys.stderr, flush=True)
        sys.exit(1)
