# Boots the NixOS modules in a virtual machine. The clone that the links point into
# is copied in after the boot, as on a new machine.
{
  lib,
  testers,
  homeManager,
}:
let
  # Another account and home folder than anyone uses, so nothing can depend on one.
  username = "someone";
  homeDirectory = "/srv/homes/someone";
  checkout = "${homeDirectory}/ghq/github.com/posaune0423/dotfiles";
  source = lib.fileset.toSource {
    root = ../..;
    fileset = lib.fileset.unions [
      (lib.fileset.fromSource (lib.sources.cleanSource ../../.config))
      ../../.gitconfig
      ../../.commit_template
      ../../.bash_profile
      ../../.zshenv
      ../../.zprofile
      ../../.zshrc
    ];
  };
  machine = {
    imports = [
      homeManager
      ../modules/nixos
    ];
    dotfiles = {
      inherit username homeDirectory;
      hostName = "from-the-file";
    };
    virtualisation = {
      memorySize = 2048;
      cores = 2;
    };
  };
in
testers.runNixOSTest {
  name = "dotfiles-nixos";
  # Without /dev/kvm (GitHub's arm64 runners) every step takes much longer.
  globalTimeout = 5400;
  nodes = {
    inherit machine;
    withssh = {
      imports = [ machine ];
      # The machines find each other by this name.
      dotfiles.hostName = lib.mkForce "withssh";
      services.openssh.enable = true;
    };
  };
  testScript = ''
    start_all()
    for node in (machine, withssh):
        node.wait_for_unit("multi-user.target", timeout=1800)
        node.wait_for_unit("home-manager-${username}.service", timeout=1800)

    with subtest("the machine and the user come from the parameters"):
        assert machine.succeed("hostname").strip() == "from-the-file"
        entry = machine.succeed("getent passwd ${username}").strip().split(":")
        assert entry[5] == "${homeDirectory}", entry
        assert entry[6].endswith("/bin/fish"), entry
        assert "wheel" in machine.succeed("id -nG ${username}").split()

    # The test driver empties root's password; the `nixos-accounts` check looks at
    # a configuration without the driver.
    with subtest("no other account has a password"):
        shadow = machine.succeed("cat /etc/shadow").strip().splitlines()
        usable = [line.split(":")[0] for line in shadow if line.split(":")[0] != "root" and line.split(":")[1][:1] not in ("!", "*")]
        assert usable == [], usable

    with subtest("the links lead into the clone"):
        machine.succeed("install -d -o ${username} -g users ${dirOf checkout}")
        machine.succeed("cp -R ${source} ${checkout} && chmod -R u+w ${checkout} && chown -R ${username}:users ${checkout}")
        for link in (".bash_profile", ".zshrc", ".gitconfig", ".config/fish", ".config/nvim", ".config/starship.toml"):
            target = machine.succeed(f"readlink -e ${homeDirectory}/{link}").strip()
            assert target == f"${checkout}/{link}", target
        for name in ("settings.json", "keybindings.json"):
            target = machine.succeed(f"readlink -e ${homeDirectory}/.config/Cursor/User/{name}").strip()
            assert target == f"${checkout}/.config/cursor/{name}", target
        # `.nix-*` are Nix's own links to a user profile that nothing has filled.
        broken = machine.succeed("find ${homeDirectory} -xtype l -not -path '*/ghq/*' -not -path '*/.nix-*'").split()
        assert broken == [], broken

    with subtest("a login shell finds the tools"):
        for tool in ("git", "nvim", "rg", "claude", "mise", "zsh"):
            path = machine.succeed(f"su - ${username} -c 'command -v {tool}'").strip()
            assert path == f"/run/current-system/sw/bin/{tool}", path
        # In front of the Nix version; the next subtest looks at which one it runs.
        path = machine.succeed("su - ${username} -c 'command -v node'").strip()
        assert path == "${homeDirectory}/.config/mise/guard/node", path
        assert "NVIM" in machine.succeed("su - ${username} -c 'nvim --version'")
        assert machine.succeed("su - ${username} -c 'zsh -lic \"command -v git\"' 2>/dev/null").strip().endswith("/run/current-system/sw/bin/git")

    # There is no network, so a small script stands in for the pinned version.
    with subtest("a project gets the version that it pins"):
        machine.succeed(
            "su - ${username} -c 'mkdir -p project .local/share/mise/installs/node/24.11.1/bin"
            " && echo 24.11.1 > project/.node-version'"
        )
        pinned = "${homeDirectory}/.local/share/mise/installs/node/24.11.1/bin/node"
        machine.succeed(f"printf '#!/bin/sh\necho pinned\n' > {pinned} && chmod +x {pinned}")
        from_nix = machine.succeed("/run/current-system/sw/bin/node --version").strip()
        for shell in ("fish", "zsh"):
            inside = machine.succeed(f"su - ${username} -c '{shell} -lc \"cd project; node --version\"'").strip()
            assert inside == "pinned", inside
            outside = machine.succeed(f"su - ${username} -c '{shell} -lc \"node --version\"'").strip()
            assert outside == from_nix, outside

    with subtest("the firewall drops what no service opened"):
        machine.wait_for_unit("firewall.service")
        machine.succeed(
            "systemd-run --unit=probe /run/current-system/sw/bin/bun --config=/dev/null --no-env-file --no-install "
            "--eval 'Bun.serve({ hostname: \"0.0.0.0\", port: 8080, fetch: () => new Response(\"ok\") })'"
        )
        machine.wait_for_open_port(8080, timeout=300)
        withssh.wait_until_succeeds("ping -c 1 from-the-file", timeout=120)
        # 28 is a timeout: the name was found, and the packets were dropped.
        status, _ = withssh.execute("curl --silent --max-time 10 http://from-the-file:8080/")
        assert status == 28, status

    with subtest("SSH is off, and takes only keys once a machine turns it on"):
        machine.fail("systemctl cat sshd.service")
        withssh.wait_for_open_port(22, timeout=300)
        machine.wait_until_succeeds("timeout 10 bash -c '</dev/tcp/withssh/22'", timeout=120)
        answer = machine.fail("ssh -o StrictHostKeyChecking=no -o PreferredAuthentications=none ${username}@withssh true 2>&1")
        assert "Permission denied (publickey)." in answer, answer
        # Newer versions of OpenSSH print the names in mixed case.
        settings = withssh.succeed("sshd -T -f /etc/ssh/sshd_config").lower()
        for line in ("passwordauthentication no", "kbdinteractiveauthentication no", "permitrootlogin no"):
            assert line in settings, line
  '';
}
