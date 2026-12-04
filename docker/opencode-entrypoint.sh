#!/bin/sh
set -eu

# Without a password the server would accept anyone who can reach it.
: "${OPENCODE_SERVER_PASSWORD:?OPENCODE_SERVER_PASSWORD must be set}"
: "${MCP_TOKEN:?MCP_TOKEN must be set}"
export API_INTERNAL_URL="${API_INTERNAL_URL:-http://api:8080}"

# The API seeds the shared volume before this service starts.
export OPENCODE_CONFIG="${OPENCODE_CONFIG:-/seed/vault/opencode.json}"
cd /vault
exec opencode serve --hostname 0.0.0.0 --port 4096
