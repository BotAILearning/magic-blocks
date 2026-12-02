#!/bin/sh
set -eu
# Run at the project root on Linux with Node.js, npm, musl cross-compilers and ugcli.
root=$(pwd)
number=${1:-10}
case "$number" in ''|*[!0-9]*|0*) echo 'Use an integer from 1 to 9999.' >&2; exit 2 ;; esac
if [ "${#number}" -gt 4 ]; then echo 'Use an integer from 1 to 9999.' >&2; exit 2; fi
suffix=$(printf '%04d' "$number")
mkdir -p build release
export npm_config_cache="$root/build/npm-cache"
npm --prefix inner ci
npm --prefix inner run build -- "$number"
stage=$(mktemp -d "$root/build/magic-$suffix.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
mkdir -p "$stage/generated"
node package/service/embed.cjs "$stage/generated/assets.h"
for arch in amd64 arm64; do
    case "$arch" in
        amd64) compiler=${CC_AMD64:-x86_64-linux-musl-gcc} ;;
        arm64) compiler=${CC_ARM64:-aarch64-linux-musl-gcc} ;;
    esac
    out="$stage/rootfs_$arch/bin/nightfall"
    mkdir -p "$(dirname "$out")"
    "$compiler" -static -Os -s -Wall -I"$stage/generated" -o "$out" package/service/main.c
done
cp package/project.yaml "$stage/"
cp -R package/rootfs_common "$stage/"
mkdir "$stage/rootfs_common/www"
cp -R inner/dist/. "$stage/rootfs_common/www/"
cd "$stage"
find rootfs_* -type d -exec chmod 0755 {} +
find rootfs_common -type f -exec chmod 0644 {} +
chmod 0755 rootfs_amd64/bin/nightfall rootfs_arm64/bin/nightfall
ugcli check
ugcli pack --arch all --product-series nasync --build "$number"
cp build_dir/pkgs/upk/*_nasync_com.personal.nightfall.blocks_1.0.0."$suffix".upk "$root/release/"
