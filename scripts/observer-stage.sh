#!/bin/sh
# Prepare an isolated Observer release without modifying the active route.
set -eu
: "${OBSERVER_ANCHOR:?set the stable container name}"
: "${OBSERVER_ENV_FILE:?set the server-only env file path}"
name=${1:?release name}
port=${2:?port}
image=${3:?local image}
case "$name" in ''|[-.]*|*[!a-zA-Z0-9_.-]*) exit 2;; esac
case "$port" in 3101|3102) ;; *) exit 2;; esac
here=$(CDPATH='' cd "$(dirname "$0")" && pwd)
active=$(sh "$here/observer-rollout.sh" status)
test "$active" != "New connections: $port" || { echo 'Port is active' >&2; exit 1; }
# Never replace a running release, including the previous rollback slot.
anchor=$(docker inspect --type container -f '{{.Id}}' "$OBSERVER_ANCHOR")
ref=$(docker image inspect -f '{{.Id}}' "$image")
id=$(docker run -d --pull never --name "$name" --network "container:$anchor" \
  --restart unless-stopped --user node --init --cap-drop ALL --security-opt no-new-privileges \
  --read-only --pids-limit 200 --cpus 1 --memory 1g \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m,mode=1777 \
  --tmpfs /home/node/.config:rw,nosuid,nodev,size=32m,uid=1000,gid=1000 \
  --tmpfs /app/.wrangler/state:rw,nosuid,nodev,size=32m,uid=1000,gid=1000 \
  --tmpfs /app/.next/cache:rw,nosuid,nodev,size=64m,uid=1000,gid=1000 \
  --env-file "$OBSERVER_ENV_FILE" -e "PORT=$port" --label "observer.port=$port" \
  --health-cmd="node -e \"fetch('http://127.0.0.1:$port/about').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\"" \
  --health-interval 30s --health-start-period 30s --health-timeout 8s \
  "$ref" node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$port")
for i in $(seq 1 45); do
  case "$(docker inspect -f '{{.State.Status}}:{{.State.Health.Status}}' "$id")" in
    running:healthy)
      docker exec -i "$id" node --input-type=module - "$port" < "$here/observer-ready.mjs"
      exit 0 ;;
    running:starting) sleep 1 ;;
    *) break ;;
  esac
done
echo 'Candidate failed readiness. Active routing is unchanged.' >&2
exit 1
