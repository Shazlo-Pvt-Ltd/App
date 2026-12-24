#!/usr/bin/env bash
# Install a pinned Maestro CLI from its GitHub release, checked against the release's SHA-256
# (instead of piping get.maestro.mobile.dev into bash, which installs whatever is latest).
# To update: pick a release at least two weeks old and take the digest from
#   gh api repos/mobile-dev-inc/maestro/releases/tags/cli-<version> --jq '.assets[] | .name + " " + .digest'
set -euo pipefail

MAESTRO_VERSION="2.12.1"
MAESTRO_SHA256="54dbb0716425626604973cbb374c585ca30272375d9ce15177a1152765ddd9d7"

dest="$HOME/.maestro"
zip="${RUNNER_TEMP:-/tmp}/maestro.zip"
curl --fail --silent --show-error --location --retry 3 \
  "https://github.com/mobile-dev-inc/maestro/releases/download/cli-${MAESTRO_VERSION}/maestro.zip" -o "$zip"
if command -v sha256sum >/dev/null; then
  actual=$(sha256sum "$zip" | cut -d ' ' -f 1)
else
  actual=$(shasum -a 256 "$zip" | cut -d ' ' -f 1)
fi
if [ "$actual" != "$MAESTRO_SHA256" ]; then
  echo "::error::maestro.zip ${MAESTRO_VERSION} has SHA-256 $actual, expected $MAESTRO_SHA256."
  exit 1
fi
rm -rf "$dest" && mkdir -p "$dest"
unzip -q "$zip" -d "$dest"
# The zip holds maestro/bin/maestro.
echo "$dest/maestro/bin" >> "$GITHUB_PATH"
"$dest/maestro/bin/maestro" --version
