#!/bin/sh
# Judge the Mac jobs of ci.yml. Reads the `needs` context of GitHub Actions as
# JSON from standard input. GitHub skips a job when the job before it failed, and
# counts a skipped job as passed, so this looks at why a job was skipped.
#
# The job `nix` says for each Mac job, by its ID, whether it is needed. It passes
# only when `nix` passed, every needed job passed, and no other job ran.
set -eu

jq -r '
  .nix as $nix
  | if $nix.result != "success" then "[fail] nix: \($nix.result), so nobody knows what had to run"
    else
      del(.nix) | to_entries
      | if length == 0 then "[fail] no Mac job to judge" else .[] end
      | $nix.outputs[.key] as $needed
      | if $needed == "true" and .value.result == "success" then "[ok] \(.key): passed"
        elif $needed == "false" and .value.result == "skipped" then "[ok] \(.key): not needed"
        else "[fail] \(.key): \(.value.result), needed: \($needed // "unknown")"
        end
    end
' | awk '{ print } /^\[fail\]/ { bad = 1 } END { exit bad || NR == 0 }'
