# Mac apps, fonts, and vendor command line tools that need no fixed place on
# disk. They land in /Applications/Nix Apps, read-only, so only a commit moves
# them and their own updaters cannot. What must stay in Homebrew, and why, is
# in .config/homebrew/Brewfile.
#
# From nixpkgs: only builds that keep the vendor's code signature, which
# scripts/verify_nix_build.sh checks. A rebuilt app gets a new ad-hoc signature
# with each update, and macOS then asks for its permissions again.
pkgs: {
  nixpkgs = with pkgs; [
    appcleaner
    beekeeper-studio
    ghostty-bin

    android-tools
    antigravity-cli
    ngrok
    ssm-session-manager-plugin
  ];

  fonts = with pkgs; [
    nerd-fonts.symbols-only
    udev-gothic-nf
  ];

  # The vendor's own build, pinned in nix/packages/apps.json.
  vendor = with pkgs.dotfilesApps; [
    activitywatch # nixpkgs: Linux only
    audacity # nixpkgs: ad-hoc signed, records audio
    blender # nixpkgs: not in the binary cache, hours to build
    drawio # nixpkgs: rebuilt, older than the installed version
    monitorcontrol # nixpkgs: older, ad-hoc signed, needs accessibility access
    obsidian # nixpkgs: wrapping the app breaks its signature
    raspberry-pi-imager # nixpkgs: Linux only
    superwhisper
  ];

  # Names in apps.json that `dotfiles-apps` puts into ~/Applications/Nix Apps and
  # keeps current without sudo (docs/app-updates.md). The other names in apps.json
  # that are in no list here are recipes for apps the Brewfile still installs.
  user = [ ];

  # Homebrew's names for everything above; the Brewfile must not repeat them.
  casks = [
    "activitywatch"
    "android-platform-tools"
    "antigravity-cli"
    "appcleaner"
    "audacity"
    "beekeeper-studio"
    "blender"
    "drawio"
    "font-symbols-only-nerd-font"
    "font-udev-gothic-nf"
    "ghostty"
    "monitorcontrol"
    "ngrok"
    "obsidian"
    "raspberry-pi-imager"
    "session-manager-plugin"
    "superwhisper"
  ];
}
