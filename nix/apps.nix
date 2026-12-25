# Mac apps, fonts, and vendor command line tools that need no fixed place on
# disk. They land in /Applications/Nix Apps, read-only, so flake.lock moves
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
    discord
    ghostty-bin
    slack
    vscode

    android-tools
    antigravity-cli
    ngrok
    ssm-session-manager-plugin
  ];

  fonts = with pkgs; [
    nerd-fonts.symbols-only
    udev-gothic-nf
  ];

  # The vendor's own build through brew-nix.
  brew = with pkgs.brewCasks; [
    activitywatch # nixpkgs: Linux only
    audacity # nixpkgs: ad-hoc signed, records audio
    blender # nixpkgs: not in the binary cache, hours to build
    comfy
    drawio # nixpkgs: rebuilt, older than the installed version
    figma
    loom
    monitorcontrol # nixpkgs: older, ad-hoc signed, needs accessibility access
    notion # nixpkgs: older than the version whose local data is on this Mac
    obsidian # nixpkgs: wrapping the app breaks its signature
    raspberry-pi-imager # nixpkgs: Linux only
    superwhisper
    telegram # nixpkgs has Telegram Desktop, a different app
    zoom # nixpkgs: wrapping the app breaks its signature
  ];

  # Homebrew's names for everything above; the Brewfile must not repeat them.
  casks = [
    "activitywatch"
    "android-platform-tools"
    "antigravity-cli"
    "appcleaner"
    "audacity"
    "beekeeper-studio"
    "blender"
    "comfy"
    "discord"
    "drawio"
    "figma"
    "font-symbols-only-nerd-font"
    "font-udev-gothic-nf"
    "ghostty"
    "loom"
    "monitorcontrol"
    "ngrok"
    "notion"
    "obsidian"
    "raspberry-pi-imager"
    "session-manager-plugin"
    "slack"
    "superwhisper"
    "telegram"
    "visual-studio-code"
    "zoom"
  ];
}
