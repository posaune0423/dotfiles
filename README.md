# dotfiles

Development tools, apps, shells, and OS settings for Mac, Linux, and Windows 11.

<a name="quick-start"></a>

## Setup

Open your OS below and run its command once. It verifies the downloads and shows the planned changes before applying them.

<!-- BEGIN GENERATED SETUP -->

<details>
<summary>Mac (Apple silicon)</summary>

Open the App Store, sign in, and install macOS updates. [Mac setup](docs/new-mac.md)

If you already have a checkout from an earlier setup, run `sh start/unix.sh` inside it without `--revision` to resume.

```sh
sh -c '
  set -eu
  work=$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-setup.XXXXXX")
  cleanup() { rm -rf -- "$work"; }
  trap cleanup 0
  trap "exit 1" HUP INT TERM
  revision=3514590a95d7b37b6005c05effb0753c6762884d
  curl -q -fsSL --proto "=https" --proto-redir "=https" \
    "https://raw.githubusercontent.com/posaune0423/dotfiles/$revision/start/unix.sh" -o "$work/unix.sh"
  printf "%s  %s\n" "d6d9959ed261f247c230bc0622c3ae1f8d0ff1d5ccc70036adbf29a62cd6c624" "$work/unix.sh" | shasum -a 256 -c -
  sh "$work/unix.sh" --revision "$revision"
'
```

</details>

<details>
<summary>Linux (x86_64 and aarch64)</summary>

Requires `curl` and `sha256sum`. Installing packages and Nix uses sudo. [Linux and NixOS setup](docs/new-linux.md)

If you already have a checkout from an earlier setup, run `sh start/unix.sh` inside it without `--revision` to resume.

```sh
sh -c '
  set -eu
  work=$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-setup.XXXXXX")
  cleanup() { rm -rf -- "$work"; }
  trap cleanup 0
  trap "exit 1" HUP INT TERM
  revision=3514590a95d7b37b6005c05effb0753c6762884d
  curl -q -fsSL --proto "=https" --proto-redir "=https" \
    "https://raw.githubusercontent.com/posaune0423/dotfiles/$revision/start/unix.sh" -o "$work/unix.sh"
  printf "%s  %s\n" "d6d9959ed261f247c230bc0622c3ae1f8d0ff1d5ccc70036adbf29a62cd6c624" "$work/unix.sh" | sha256sum -c -
  sh "$work/unix.sh" --revision "$revision"
'
```

</details>

<details>
<summary>Windows 11</summary>

Run Windows Update, open the Microsoft Store once, and make sure you have at least 35 GB free. Run this in PowerShell as a regular user. [Windows and WSL setup](docs/new-windows.md)

If you already have a checkout in WSL, open the WSL `dotfiles` distribution and run `sh start/unix.sh` inside that checkout without `--revision` to resume WSL setup.

```powershell
& {
    $revision = '3514590a95d7b37b6005c05effb0753c6762884d'
    $files = @{
        'windows.ps1' = 'd4ac2d3136d3e4caa9eacf72950f494109a947bea2d6f1914be879c6568a4c85'
        'unix.sh' = 'd6d9959ed261f247c230bc0622c3ae1f8d0ff1d5ccc70036adbf29a62cd6c624'
        'windows.winget' = 'c3e82ffbed8f51c56340bf04248867b3f652c641a06fd23757534f702624bb39'
    }
    $work = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work -ErrorAction Stop | Out-Null
    try {
        foreach ($name in $files.Keys) {
            $path = Join-Path $work $name
            curl.exe -q -fsSL --proto '=https' --proto-redir '=https' "https://raw.githubusercontent.com/posaune0423/dotfiles/$revision/start/$name" -o $path
            if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $path -ErrorAction Stop).Hash -ne $files[$name]) {
                throw "Download or SHA-256 check failed: $name"
            }
        }
        powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $work 'windows.ps1') -Revision $revision
        if ($LASTEXITCODE -notin 0, 3010) { throw "Setup stopped ($LASTEXITCODE)." }
    } finally {
        Remove-Item -LiteralPath $work -Recurse -Force
    }
}
```

</details>

Verified System runs: [Mac / Linux / Windows and WSL](https://github.com/posaune0423/dotfiles/actions/runs/52279732895)

<!-- END GENERATED SETUP -->

[Manual steps after setup](docs/manual-steps.md)

## Development environment

<!-- BEGIN GENERATED INVENTORY -->

<details>
<summary>Apps and optional startup</summary>

**Mac via Nix**

| Name | Purpose |
| --- | --- |
| AppCleaner | Remove apps and leftovers |
| Ghostty | Terminal emulator |
| `android-tools` | Debug Android devices |
| `antigravity-cli` | Google AI coding agent |
| `ngrok` | Expose local services |
| `ssm-session-manager-plugin` | Open AWS Systems Manager sessions |
| ActivityWatch | Time tracking |
| Blender | 3D modeling and animation |
| draw.io | Diagrams |
| MonitorControl | Set display brightness |
| Obsidian | Markdown notes |

**Mac via Homebrew**

| Name | Purpose |
| --- | --- |
| 1Password | Password manager |
| Firefox | Web browser |
| Google Chrome | Web browser |
| NordVPN | VPN |
| Dia | Web browser |
| Discord | Voice and text chat |
| Figma | Interface design |
| Notion | Notes and projects |
| Slack | Team messaging |
| Telegram | Messaging and calls |
| Zoom | Video meetings |
| ChatGPT | AI assistant |
| Claude | AI assistant |
| Cursor | AI code editor |
| Orca | Manage agent workspaces |
| azooKey | Japanese input |
| BlackHole 2ch | Route system audio |
| Karabiner-Elements | Remap keys |
| Logi Options+ | Configure Logitech devices |
| Granola | Meeting notes |
| OBS Studio | Record and stream video |
| Raycast | App and command launcher |
| Signal | Private messaging |
| Spark Desktop | Email client |
| Tailscale | Private networking |

**Mac App Store**

| Name | Purpose |
| --- | --- |
| Bitwarden | Password manager |
| Keynote | Presentations |
| LINE | Messaging and calls |
| Numbers | Spreadsheets |
| Numbers Creator Studio | Spreadsheet templates |
| Pages | Word processing |
| Xcode | Build Apple apps |

**Windows via `winget`**

| Name and package ID | Purpose |
| --- | --- |
| ActivityWatch<br><sub>`ActivityWatch.ActivityWatch`</sub> | Time tracking |
| 1Password<br><sub>`AgileBits.1Password`</sub> | Password manager |
| 1Password CLI<br><sub>`AgileBits.1Password.CLI`</sub> | Read and manage vaults |
| Claude<br><sub>`Anthropic.Claude`</sub> | AI assistant |
| Cursor<br><sub>`Anysphere.Cursor`</sub> | AI code editor |
| Bitwarden<br><sub>`Bitwarden.Bitwarden`</sub> | Password manager |
| Blender<br><sub>`BlenderFoundation.Blender`</sub> | 3D modeling and animation |
| Discord<br><sub>`Discord.Discord`</sub> | Voice and text chat |
| Figma<br><sub>`Figma.Figma`</sub> | Interface design |
| Git<br><sub>`Git.Git`</sub> | Version control |
| Google Chrome<br><sub>`Google.Chrome`</sub> | Web browser |
| draw.io<br><sub>`JGraph.Draw`</sub> | Diagrams |
| Windows Terminal<br><sub>`Microsoft.WindowsTerminal`</sub> | Terminal emulator |
| Firefox<br><sub>`Mozilla.Firefox`</sub> | Web browser |
| NordVPN<br><sub>`NordSecurity.NordVPN`</sub> | VPN |
| Notion<br><sub>`Notion.Notion`</sub> | Notes and projects |
| Obsidian<br><sub>`Obsidian.Obsidian`</sub> | Markdown notes |
| OBS Studio<br><sub>`OBSProject.OBSStudio`</sub> | Record and stream video |
| ChatGPT<br><sub>`OpenAI.ChatGPT`</sub> | AI assistant |
| Signal<br><sub>`OpenWhisperSystems.Signal`</sub> | Private messaging |
| Spark Desktop<br><sub>`Readdle.Spark`</sub> | Email client |
| Slack<br><sub>`SlackTechnologies.Slack`</sub> | Team messaging |
| Tailscale<br><sub>`Tailscale.Tailscale`</sub> | Private networking |
| Telegram<br><sub>`Telegram.TelegramDesktop`</sub> | Messaging and calls |
| Zoom<br><sub>`Zoom.Zoom`</sub> | Video meetings |

**Mac opt-ins**

| App | Action |
| --- | --- |
| 1Password | Seed on first install, Start at login |
| ChatGPT | Seed on first install |
| Claude | Seed on first install |
| Discord | Seed on first install |
| Figma | Seed on first install |
| Firefox | Seed on first install |
| Google Chrome | Seed on first install |
| Granola | Seed on first install, Start at login |
| Cursor | Seed on first install |
| Notion | Seed on first install |
| OBS Studio | Seed on first install |
| Orca | Seed on first install, Start at login |
| Raycast | Seed on first install, Start at login |
| Spark Desktop | Seed on first install |
| Signal | Seed on first install |
| Slack | Seed on first install |
| Telegram | Seed on first install |
| Dia | Seed on first install, Start at login |
| ActivityWatch | Start at login |
| OpenDive | Start at login |

See [first-time app placement](docs/seed-apps.md), [automatic app updates](docs/app-updates.md), and [login apps](docs/login-apps.md).

No apps use automatic Nix updates.

</details>

<details>
<summary>CLI tools, languages, and mise</summary>

Nix installs these tools on Mac, Linux, and WSL. Platform exceptions are marked.

| Tool | Purpose |
| --- | --- |
| **Files** |  |
| `bat` | Read files with highlighting |
| `eza` | List files and directories |
| `fd` | Find files |
| `ripgrep` | Search file contents |
| `yazi` | Terminal file manager |
| `zoxide` | Jump to frequently used directories |
| `viu` | View images in a terminal |
| `tree` | Show directory trees |
| **Text and data** |  |
| `jq` | Query and transform JSON |
| `sd` | Find and replace text |
| `choose` | Select fields from text |
| `cmark-gfm` | Render GitHub Markdown |
| `duckdb` | Query local data with SQL |
| **Git** |  |
| `git` | Version control |
| `gh` | Work with GitHub |
| `hub` | Open and manage GitHub repos |
| `delta` | Highlight Git diffs |
| `difftastic` | Compare code by syntax |
| `lazygit` | Terminal Git interface |
| `ghq` | Organize Git clones |
| `tig` | Browse Git history |
| `git-filter-repo` | Rewrite Git history |
| `git-lfs` | Store large files in Git |
| `gitleaks` | Scan for leaked secrets |
| **System** |  |
| `bottom` | Monitor system resources |
| `procs` | List processes |
| `dust` | Inspect disk usage |
| `gping` | Plot network latency |
| `tokei` | Count lines of code |
| `hyperfine` | Benchmark commands |
| `screenresolution` (Mac) | Sets the resolution through a macOS interface |
| `mas` (Mac) | Installs from the Mac App Store |
| `uutils-coreutils` | Core file and text commands |
| **Search and history** |  |
| `fzf` | Pick text with fuzzy search |
| `peco` | Filter and pick text |
| `atuin` | Search shell history |
| **Shell and editor** |  |
| `bash` | Shell and scripting |
| `fish` | Interactive shell |
| `starship` | Shell prompt |
| `sheldon` | Manage shell plugins |
| `direnv` | Load per-directory environment variables |
| `neovim` | Terminal text editor |
| `tmux` | Manage terminal sessions |
| `zellij` | Manage terminal workspaces |
| `tealdeer` | Show command examples |
| `comma` | Run a Nix tool on demand |
| **Development** |  |
| `just` | Run project recipes |
| `watchexec` | Run commands when files change |
| `dotenvx` | Load environment files |
| `cmake` | Configure native builds |
| `lefthook` | Manage Git hooks |
| `usage` | Describe command interfaces |
| `protobuf` | Compile Protocol Buffers |
| `pkgconf` | Find native library build flags |
| `buf` | Lint and build Protobuf schemas |
| `biome` | Format and lint web code |
| `shfmt` | Format shell scripts |
| `shellcheck` | Lint shell scripts |
| `stylua` | Format Lua code |
| `taplo` | Format and lint TOML |
| `act` | Run GitHub Actions locally |
| `mise` | Select project tool versions |
| **Languages** |  |
| `nodejs_26` | Node.js runtime |
| `pnpm_10` | JavaScript package manager |
| `bun` | JavaScript runtime and package manager |
| `deno` | JavaScript and TypeScript runtime |
| `tsx` | Run TypeScript |
| `turbo` | Run monorepo tasks |
| `python3 + pip` | Python runtime and installer |
| `python315` | Python 3.15 runtime |
| `uv` | Manage Python projects and packages |
| `rustup` | Install Rust toolchains |
| `ruby_4_0` | Ruby runtime |
| `go` | Go compiler and tools |
| `jdk27` | Java compiler and runtime |
| `kotlin` | Kotlin compiler |
| **Agents** |  |
| `aiand-cli` | Access AI & web services |
| `apm` | Manage agent packages |
| `opencli` | Access web apps from the terminal |
| `playwright-cli` | Automate browsers |
| `higgsfield-cli` | Generate images and video |
| `ctx7` | Look up library documentation |
| **Cloud and infrastructure** |  |
| `google-cloud-sdk` | Manage Google Cloud |
| `awscli2` | Manage AWS resources |
| `terraform` | Provision infrastructure |
| `railway` | Deploy to Railway |
| `pscale` | Manage PlanetScale databases |
| `cf` | Manage Cloudflare resources |
| `wrangler` | Build and deploy Cloudflare Workers |
| `cloudflared` | Run Cloudflare tunnels |
| `colima` | Run container engines |
| `docker-client` | Control Docker engines |
| `1password-cli` | Read and manage vaults |
| `ntn` | Work with Notion |
| `portless` | Name and proxy local dev servers |
| **Databases** |  |
| `postgresql_17` | PostgreSQL server |
| `postgresql-client` | Connect to and back up databases |
| **Chains** |  |
| `substreams` | Stream blockchain data |
| `dune-cli` | Query blockchain data |
| `quicknode-cli` | Manage blockchain RPC endpoints |
| **Media and documents** |  |
| `ffmpeg` | Convert audio and video |
| `imagemagick` | Convert and edit images |
| `resvg` | Render SVG images |
| `poppler-utils` | Inspect and convert PDFs |
| `tesseract` | Recognize text in images |
| `7zz` | Create and extract archives |
| `chromedriver` | Automate Chrome with WebDriver |
| **Network** |  |
| `curl` | Transfer data over HTTP |
| `tor` | Route traffic over Tor |
| **Apple apps** |  |
| `memo` (Mac) | Reads Apple Notes |
| `remindctl` (Mac) | Reads Apple Reminders |
| **Apple silicon only** |  |
| `krunkit` | Run lightweight Linux VMs |
| `colima-local` | [Run Colima with local configuration](docs/colima.md) |
| **Linux and WSL only** |  |
| `zsh` | Shell and scripting |
| `less` | Page through text |

| Setting | Value |
| --- | --- |
| WSL | 3.0.5 with Ubuntu 24.04.5 |
| mise project version files | `ruby`, `node`, `python`, `pnpm`, `bun`, `yarn` |
| mise automatic install | On |
| mise disabled backends | `vfox` |

[JavaScript and Python version policy](docs/js-python-toolchain.md)

</details>

<details>
<summary>Editors, shells, and terminals</summary>

| Setting | Value |
| --- | --- |
| Neovim indent | 2 |
| Neovim tab width | 2 |
| Cursor editor font size | 11 |
| Cursor terminal font size | 12 |
| Cursor terminal profile (Mac) | `fish` |
| Ghostty theme | `Cursor Dark` |
| Ghostty font size | 13 |
| WezTerm config link source | `.config/wezterm` |
| NixOS login shell | `fish` |

</details>

<details>
<summary>OS settings</summary>

**Mac**

| Setting | Value |
| --- | --- |
| Appearance | `Dark` |
| Icon style | `RegularDark` |
| Key repeat delay | 150 ms |
| Key repeat interval | 15 ms |
| Dock position | `right` |
| Dock auto-hide | On |
| Firewall | On |
| Touch ID for sudo | On |
| Display sleep | 30 min |
| Screen saver | 20 min |
| Finder hidden files | On |
| Finder path bar | On |
| Finder status bar | On |
| Finder new window | `Home` |
| Screenshot format | `jpg` |
| Trackpad speed | `8.5` |
| Mouse speed | `1.5` |
| Nix store cleanup | On |
| Nix cleanup schedule | Sun 3:15 |
| Nix cleanup options | `--delete-older-than 14d` |
| `appUpdates` | Opt-in |
| `loginApps` | Opt-in |
| `seedApps` | Opt-in |
| `tailscaled` | Opt-in |
| `networkProfile` | Opt-in |
| Network profile | `balanced-ethernet` |

**Windows**

| Setting | Value |
| --- | --- |
| Explorer hidden files | On |
| Explorer file extensions | On |
| App dark mode | On |
| System dark mode | On |
| Key repeat delay | Shortest |
| Key repeat rate | Fastest |
| Firewall (all networks) | On |
| Caps Lock | Left Control |
| Taskbar auto-hide | On |
| Display sleep | Up to 30 min |
| Screen saver lock | Up to 20 min |

**NixOS**

| Setting | Value |
| --- | --- |
| Locale | `en_US.UTF-8` |
| Firewall | On |
| SSH server | Off |

</details>

<details>
<summary>Shortcuts, fonts, and Chrome extensions</summary>

| Mac setting | Value |
| --- | --- |
| Raycast shortcut | Control+Space |
| Caps Lock | `left_control` |
| Karabiner | Tap CMD to toggle Kana/Eisuu |
| Karabiner | Exchange semicolon and colon |
| Karabiner | Window management via Raycast (Spectacle key layout) |
| Nix font | `nerd-fonts.symbols-only` |
| Nix font | `udev-gothic-nf` |
| Ghostty font | Monaco Nerd Font CodingAgent |
| Ghostty font | PlemolJP Console NF |
| Chrome extensions | None |

[Optional app shortcuts](docs/orca-shortcuts.md) use ⌃⌥⇧⌘ plus the listed key.

| App | Key |
| --- | --- |
| Dia | `D` |
| Ghostty | `G` |
| Spark Desktop | `S` |
| ChatGPT | `C` |
| Claude | `L` |
| Orca | `O` |
| Calendar | `A` |
| Telegram | `T` |
| Slack | `K` |
| Figma | `F` |
| Notion | `N` |
| Obsidian | `B` |
| Finder | `I` |
| Google Chrome | `E` |
| System Settings | `Y` |

[Chrome extension settings](docs/chrome-extensions.md)

</details>

<details>
<summary>AI tools and optional integrations</summary>

| Tool | Purpose |
| --- | --- |
| Claude Code | AI coding agent |
| Codex | AI coding agent |
| `aiand-cli` | Access AI & web services |
| `apm` | Manage agent packages |
| `opencli` | Access web apps from the terminal |
| `playwright-cli` | Automate browsers |
| `higgsfield-cli` | Generate images and video |
| `ctx7` | Look up library documentation |
| [Blender MCP](docs/blender-mcp.md) | Control Blender from an agent (optional) |
| [1Password SSH and Git](docs/secrets.md#sshとgitのスイッチ) | Sign in with 1Password (optional) |

</details>

<!-- END GENERATED INVENTORY -->

[Mac build output, cleanup, and Chrome Memory Saver](docs/mac-resource-controls.md)

## Common commands

Run these in the checkout. On Windows, use WSL.

If Cursor was already managed by Nix, see [how to update and roll back across the settings move](docs/nix-migration.md#cursor).

| Command | What it does |
| --- | --- |
| `just build` | Build and test the configuration, then show changes |
| `just apply` | Activate the tested build |
| `just rollback` | Return to the previous generation |
| `just update` | Update flake inputs and pinned packages |
| `just check` | Run lint, flake checks, and tests |
| `just check-drift` | Compare the current machine with the declarations |

[Migration guide](docs/nix-migration.md) · [Machine-specific Git settings and keys](docs/secrets.md)
