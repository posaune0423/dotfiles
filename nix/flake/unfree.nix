# Unfree packages are named one by one so a new one is a visible decision.
lib: {
  allowUnfreePredicate =
    pkg:
    builtins.elem (lib.getName pkg) [
      "1password-cli"
      "antigravity-cli"
      "appcleaner"
      "chromedriver"
      "claude-code"
      "discord"
      "ngrok"
      "obsidian"
      "slack"
      "terraform"
      "vscode"
      "zoom"
    ];
}
