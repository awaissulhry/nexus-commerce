#!/usr/bin/env bash
# The forced command of GitHub's deploy key (authorized_keys: restrict,command="/opt/commerce-server/deploy/deploy-entry.sh").
# It accepts ONE request, "deploy <40-character sha>", starts the deploy as a systemd unit (a dropped SSH connection
# never stops a deploy mid-way), streams its log, and exits with the unit's result. Anything else is refused.
set -euo pipefail
req=${SSH_ORIGINAL_COMMAND:-}
[[ "$req" =~ ^deploy\ ([0-9a-f]{40})$ ]] || { echo "✗ refused: only 'deploy <sha>' is accepted"; exit 2; }
sha=${BASH_REMATCH[1]}
unit="commerce-deploy@$sha.service"
since=$(date '+%Y-%m-%d %H:%M:%S')
sudo -n systemctl reset-failed "$unit" 2>/dev/null || true
sudo -n systemctl start --no-block "$unit"
sudo -n journalctl -u "$unit" -o cat -f --since "$since" &
follow=$!
trap 'kill $follow 2>/dev/null || true' EXIT
sleep 2
while state=$(systemctl show -p ActiveState --value "$unit"); [ "$state" = activating ] || [ "$state" = active ]; do sleep 2; done
sleep 1
result=$(systemctl show -p Result --value "$unit")
[ "$result" = success ] || { echo "✗ deploy ended: $result"; exit 1; }
