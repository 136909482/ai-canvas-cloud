#!/usr/bin/env bash
set -euo pipefail

# The historical Docker Hub tags are no longer available on clean runners.
# Pin the upstream commits corresponding to the Compose release tags.
[[ "${GITHUB_ACTIONS:-}" == true ]]
work=$(mktemp -d)
export CGO_ENABLED=0
export GOTOOLCHAIN=go1.24.2

build_storage() {
  local name=$1 commit=$2 version=$3
  local context="$work/$name"
  local tag="minio/$name:$version"
  grep -Fq "image: $tag" infra/deploy/staging/docker-compose.yml
  mkdir -p "$context/source" "$context/image"
  curl --fail --silent --show-error --location --retry 3 \
    "https://codeload.github.com/minio/$name/tar.gz/$commit" \
    | tar xz --strip-components=1 -C "$context/source"
  (
    cd "$context/source"
    go build -mod=readonly -trimpath -o "$context/image/$name" .
  )
  docker build -t "$tag" -f - "$context/image" <<EOF
FROM alpine:3.22
RUN apk add --no-cache curl ca-certificates
COPY $name /usr/bin/$name
ENTRYPOINT ["/usr/bin/$name"]
EOF
}

build_storage mc b00526b153a31b36767991a4f5ce2cced435ee8e RELEASE.2025-04-16T18-13-26Z
build_storage minio 0d7408fc9969caf07de6a8c3a84f9fbb10a6739e RELEASE.2025-04-22T22-12-26Z
