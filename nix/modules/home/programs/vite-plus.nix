{ lib, ... }:
{
  home.activation.vitePlusSystemFirst = lib.hm.dag.entryAfter [ "writeBoundary" ] ''
    if [ -x "$HOME/.vite-plus/bin/vp" ]; then
      run "$HOME/.vite-plus/bin/vp" env off
    fi
  '';
}
