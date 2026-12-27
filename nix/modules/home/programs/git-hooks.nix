# The git hooks of the dotfiles clone. They start lefthook, which reads
# lefthook.yml. All worktrees of the clone share them.
{
  host,
  lib,
  pkgs,
  ...
}:
{
  home.activation.dotfilesGitHooks = lib.hm.dag.entryAfter [ "writeBoundary" ] ''
    PATH="${lib.makeBinPath [ pkgs.git ]}:$PATH" run ${pkgs.runtimeShell} ${../../../../scripts/install-git-hooks.sh} ${lib.escapeShellArg host.checkout} ||
      warnEcho "The git hooks of the dotfiles were not written."
  '';
}
