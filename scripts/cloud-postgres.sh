#!/usr/bin/env bash
# Docker's vfs driver copies the entire parent filesystem for every image
# layer. Store one local layer on compact Linux amd64 cloud machines.
set -euo pipefail
[[ "$(docker info --format '{{.Driver}}')" == vfs ]] || exit 0
[[ "$(uname -m)" == x86_64 ]] || { echo "Expected Linux amd64" >&2; exit 1; }
image=ghcr.io/supabase/postgres:17.12.0.012
if docker image inspect "$image" >/dev/null 2>&1; then exit 0; fi
source_image=ghcr.io/supabase/postgres@sha256:407e2a430da86b95e9bd135dc2fab113265a6074d9c64b20e4f098829c98f626
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
curl -fsSL --retry 2 https://github.com/google/go-containerregistry/releases/download/v0.22.1/go-containerregistry_Linux_x86_64.tar.gz -o crane.tar.gz
echo '0ab7a1d6932a213aed964ce97666c3077fe691c8606413674a8b3e0b9ec4cda0  crane.tar.gz' | sha256sum -c -
tar xzf crane.tar.gz crane
./crane config --platform linux/amd64 "$source_image" > original.json
./crane export --platform linux/amd64 "$source_image" pg.tar
# Keep the original entrypoint, health check, environment and runtime metadata.
python3 - "$image" <<'PY'
import hashlib, json, pathlib, sys
config = json.loads(pathlib.Path("original.json").read_text())
with open("pg.tar", "rb") as layer:
    digest = hashlib.file_digest(layer, "sha256").hexdigest()
config["rootfs"]["diff_ids"] = ["sha256:" + digest]
config["history"] = [{"created_by": "SpendGuard cloud local layer consolidation"}]
pathlib.Path("config.json").write_text(json.dumps(config))
pathlib.Path("manifest.json").write_text(json.dumps([{
    "Config": "config.json", "RepoTags": [sys.argv[1]], "Layers": ["pg.tar"]
}]))
PY
tar cf - manifest.json config.json pg.tar | docker load
