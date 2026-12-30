#!/bin/sh
# Print the job selection for $GITHUB_OUTPUT. See ci-changed.ts for the policy.
set -eu
cd "$(dirname -- "$0")/.."
exec bun --no-env-file --no-install scripts/ci-changed.ts "$@"
