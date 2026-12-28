# dotfiles

Mac(Apple Silicon)、Linux、Windows 11で、開発ツール、アプリ、シェルとOSの設定を揃えます。

<a name="quick-start"></a>

## セットアップ

OSを選び、表示されたコマンドを1回コピーして実行します。SHA-256の検証後に変更予定が表示されるので、確認して進めてください。

<!-- BEGIN GENERATED SETUP -->

<details>
<summary>Mac(Apple Silicon)</summary>

App Storeにサインインして一度開き、ソフトウェアアップデートを済ませます。[Macの詳細](docs/new-mac.md)

```sh
sh -c '
  set -eu
  work=$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-setup.XXXXXX")
  cleanup() { rm -rf -- "$work"; }
  trap cleanup 0
  trap "exit 1" HUP INT TERM
  revision=97358338471071e8c251562f726fc3494e8639a0
  curl -q -fsSL --proto "=https" --proto-redir "=https" \
    "https://raw.githubusercontent.com/posaune0423/dotfiles/$revision/start/unix.sh" -o "$work/unix.sh"
  printf "%s  %s\n" "d6d9959ed261f247c230bc0622c3ae1f8d0ff1d5ccc70036adbf29a62cd6c624" "$work/unix.sh" | shasum -a 256 -c -
  sh "$work/unix.sh" --revision "$revision"
'
```

</details>

<details>
<summary>Linux(x86_64・aarch64)</summary>

`curl`と`sha256sum`を用意します。パッケージやNixの導入にsudoを使います。[Linux・NixOSの詳細](docs/new-linux.md)

```sh
sh -c '
  set -eu
  work=$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-setup.XXXXXX")
  cleanup() { rm -rf -- "$work"; }
  trap cleanup 0
  trap "exit 1" HUP INT TERM
  revision=97358338471071e8c251562f726fc3494e8639a0
  curl -q -fsSL --proto "=https" --proto-redir "=https" \
    "https://raw.githubusercontent.com/posaune0423/dotfiles/$revision/start/unix.sh" -o "$work/unix.sh"
  printf "%s  %s\n" "d6d9959ed261f247c230bc0622c3ae1f8d0ff1d5ccc70036adbf29a62cd6c624" "$work/unix.sh" | sha256sum -c -
  sh "$work/unix.sh" --revision "$revision"
'
```

</details>

<details>
<summary>Windows 11</summary>

Windows Updateを済ませ、Microsoft Storeを一度開き、空き容量を35GB以上にします。管理者ではないPowerShellで実行します。[Windows・WSLの詳細](docs/new-windows.md)

```powershell
& {
    $revision = '97358338471071e8c251562f726fc3494e8639a0'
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

検証済みのSystem実行 · [Mac / Linux / Windows・WSL](https://github.com/posaune0423/dotfiles/actions/runs/52133044942)

<!-- END GENERATED SETUP -->

[セットアップ後の手動設定](docs/manual-steps.md)

## 開発環境

[Apple Silicon MacでColimaとDocker CLIを使う](docs/colima.md)

<!-- BEGIN GENERATED INVENTORY -->

| 項目 | 既定の構成・同梱設定 |
| --- | --- |
| アプリ | Macは`Ghostty`、`Obsidian`、`Raycast`、Windowsは`Chrome`、`Windows Terminal` |
| CLI・言語 | Mac・Linux・WSLに`ripgrep`、`git`、`mise`、`nodejs_26`、`python3 + pip` |
| エディタ・シェル | `fish`、`neovim`、`Code`、`Cursor`の共通設定 |
| OS設定 | Macは`Dark`とキーリピート15ms、Windowsは隠しファイルと拡張子を表示 |
| キー | MacのRaycastはControl+Space、Caps Lockは`left_control` |
| フォント | Macに`nerd-fonts.symbols-only`、`udev-gothic-nf` |
| Chrome拡張 | 共有一覧は空(0件) |
| AI連携 | Claude Code、Codex、`apm`、`playwright-cli` |

Macはnix-darwinとHome Manager、Linux・WSLはHome Manager、Windows側はwingetで構成します。任意の機能と設定値は以下で確認できます。

<details>
<summary>アプリの一覧と任意の配置・起動</summary>

- Nix · `AppCleaner`、`Ghostty`、`ActivityWatch`、`Blender`、`draw.io`、`MonitorControl`、`Obsidian`、`superwhisper`。配置先は`/Applications/Nix Apps`。
- Homebrew · `1Password`、`Firefox`、`Google Chrome`、`NordVPN`、`Dia`、`discord`、`figma`、`notion`、`slack`、`telegram`、`zoom`、`ChatGPT`、`Claude`、`Cursor`、`Orca`、`azooKey`、`BlackHole 2ch`、`Karabiner-Elements`、`Logi Options+`、`granola`、`OBS Studio`、`Raycast`、`signal`、`Spark Desktop`
- App Store · `Bitwarden`、`Keynote`、`LINE`、`Numbers`、`Numbers Creator Studio`、`Pages`、`Xcode`
- その他のMac向けパッケージ · `android-tools`、`antigravity-cli`、`ngrok`、`ssm-session-manager-plugin`、`tailscale`
- WindowsのwingetパッケージID · `ActivityWatch.ActivityWatch`、`AgileBits.1Password`、`AgileBits.1Password.CLI`、`Anthropic.Claude`、`Anysphere.Cursor`、`Bitwarden.Bitwarden`、`BlenderFoundation.Blender`、`Discord.Discord`、`Figma.Figma`、`Git.Git`、`Google.Chrome`、`JGraph.Draw`、`Microsoft.WindowsTerminal`、`Mozilla.Firefox`、`NordSecurity.NordVPN`、`Notion.Notion`、`Obsidian.Obsidian`、`OBSProject.OBSStudio`、`OpenAI.ChatGPT`、`OpenWhisperSystems.Signal`、`Readdle.Spark`、`SlackTechnologies.Slack`、`Tailscale.Tailscale`、`Telegram.TelegramDesktop`、`Zoom.Zoom`
- [任意のNix初回配置](docs/seed-apps.md) · `1Password`、`ChatGPT`、`Claude`、`discord`、`figma`、`Firefox`、`Google Chrome`、`granola`、`Cursor`、`notion`、`OBS Studio`、`Orca`、`Raycast`、`Spark Desktop`、`signal`、`slack`、`telegram`、`Dia`
- [任意のユーザー領域へのNix配布・自動更新](docs/app-updates.md) · 空
- [任意のログイン時起動](docs/login-apps.md) · `1Password`、`ActivityWatch`、`Dia`、`Granola`、`OpenDive`、`Orca`、`Raycast`、`superwhisper`

</details>

<details>
<summary>CLI・言語・miseの一覧</summary>

- Mac専用 · `mas`、`memo`、`remindctl`、`screenresolution`。Linux・WSLには`zsh`、`less`も入ります。WSL 3.0.5はUbuntu 24.04.5を使います。
- Nixの既定ランタイム · `nodejs_26`、`pnpm_10`、`bun`、`deno`、`tsx`、`turbo`、`python3 + pip`、`python315`、`uv`、`rustup`、`ruby_4_0`、`go`、`jdk27`、`kotlin`
- miseのプロジェクト別の版指定 · `ruby`、`node`、`python`、`pnpm`、`bun`、`yarn`。自動導入はオン。無効なバックエンドは`vfox`。
- Rustのツールチェーン導入は任意です。Vite+を別途入れた場合は`vp env off`を使います。[JavaScriptとPythonの版管理](docs/js-python-toolchain.md)
- ファイル · `bat`、`eza`、`fd`、`ripgrep`、`yazi`、`zoxide`、`viu`、`tree`
- テキスト・データ · `jq`、`sd`、`choose`、`cmark-gfm`、`duckdb`
- Git · `git`、`gh`、`hub`、`delta`、`difftastic`、`lazygit`、`ghq`、`tig`、`git-filter-repo`、`git-lfs`、`gitleaks`
- システム · `bottom`、`procs`、`dust`、`gping`、`tokei`、`hyperfine`、`screenresolution`、`mas`、`uutils-coreutils`
- 検索・履歴 · `fzf`、`peco`、`atuin`
- シェル・編集 · `bash`、`fish`、`starship`、`sheldon`、`direnv`、`neovim`、`tmux`、`zellij`、`tealdeer`、`comma`
- 開発 · `just`、`watchexec`、`dotenvx`、`cmake`、`lefthook`、`usage`、`protobuf`、`pkgconf`、`buf`、`biome`、`shfmt`、`shellcheck`、`stylua`、`taplo`、`act`、`mise`
- エージェント · `aiand-cli`、`apm`、`opencli`、`playwright-cli`、`higgsfield-cli`、`ctx7`
- クラウド・インフラ · `google-cloud-sdk`、`awscli2`、`terraform`、`railway`、`pscale`、`cf`、`wrangler`、`cloudflared`、`colima`、`docker-client`、`1password-cli`、`ntn`、`portless`
- データベース · `postgresql_17`、`postgresql-client`
- ブロックチェーン · `substreams`、`dune-cli`、`quicknode-cli`
- メディア・文書 · `ffmpeg`、`imagemagick`、`resvg`、`poppler-utils`、`tesseract`、`7zz`、`chromedriver`
- ネットワーク · `curl`、`tor`
- Appleのアプリ連携 · `memo`、`remindctl`

</details>

<details>
<summary>エディタ・シェル・ターミナルの設定</summary>

- NeovimはLazyVimを使います。インデントは2、タブ幅は2。
- `Code`、`Cursor`は共通設定。エディタ文字サイズは11、内蔵ターミナルは12。Macでの既定ターミナルプロファイルは`fish`。
- Ghosttyのテーマは`Cursor Dark`、文字サイズは13。WezTerm設定も同梱します。
- MacはOS同梱のzshを使います。NixOSではfishがログインシェルです。Mac、NixOS以外のLinux、WSLでは任意で切り替えます。

</details>

<details>
<summary>OS設定の詳細</summary>

- Mac · 外観は`Dark`、アイコンは`RegularDark`。キーリピートの開始まで150ms。Dockは`right`、自動非表示はオン。ファイアウォールはオン、sudoのTouch IDはオン。画面オフ30分、スクリーンセーバー20分。
- Windows · 隠しファイルと拡張子を表示、ダークモード、最短・最速のキーリピート、Caps LockはControl、タスクバーは自動非表示、全ネットワークのファイアウォールを有効化。画面オフは最長30分、ロックは最長20分。
- Linux · NixOSのロケールは`en_US.UTF-8`、ファイアウォールはオン、SSH受け付けは既定オフ。UbuntuなどのLinuxとWSLにはホームの設定を適用します。
- Mac · Finderは隠しファイル、パスバー、ステータスバーを表示。新規ウィンドウは`Home`。スクリーンショットは`jpg`。トラックパッドの速度は`8.5`、マウスの速度は`1.5`。
- MacのNixストアの自動整理 · オン。日曜3:15、対象は`--delete-older-than 14d`。
- WindowsのDSCリソース · Show hidden files and file extensions · Dark mode · Fastest key repeat, after the shortest wait · Caps Lock is Control · Taskbar hides itself · Display turns off after 30 minutes at most · Locks after 20 minutes at most · Firewall on for every network
- Macの任意機能 · `appUpdates`、`loginApps`、`seedApps`、`tailscaled`、`networkProfile`。ネットワークの宣言済みプロファイルは`balanced-ethernet`。

</details>

<details>
<summary>ショートカット・フォント・Chrome拡張の設定</summary>

- Karabiner · `Tap CMD to toggle Kana/Eisuu`、`Exchange semicolon and colon`、`Window management via Raycast (Spectacle key layout)`
- [任意のMacアプリ切り替え](docs/orca-shortcuts.md) · Control+Option+Shift+Command+割り当てキー(`D` Dia · `G` Ghostty · `S` Spark Desktop · `C` ChatGPT · `L` Claude · `O` Orca · `A` Calendar · `T` Telegram · `K` Slack · `F` Figma · `N` Notion · `B` Obsidian · `I` Finder · `E` Google Chrome · `Y` System Settings)
- Ghosttyのフォント指定 · `Monaco Nerd Font CodingAgent`、`PlemolJP Console NF`。必要なフォントは別途導入します。
- [Chrome拡張の設定](docs/chrome-extensions.md) · 空

</details>

<details>
<summary>AIツールと任意の連携</summary>

- MacはClaude CodeとCodexを公式版で導入。Linux・WSLはNixの起動コマンドがユーザー領域の公式版を呼びます。
- エージェント · `aiand-cli`、`apm`、`opencli`、`playwright-cli`、`higgsfield-cli`、`ctx7`
- 任意 · [Blender MCP](docs/blender-mcp.md)、Superwhisperのローカル語彙とモードの同期、[1PasswordのSSH・Git連携](docs/secrets.md#sshとgitのスイッチ)

</details>

<!-- END GENERATED INVENTORY -->

[Macの生成物の出力先・整理とChromeメモリセーバー](docs/mac-resource-controls.md)

## よく使うコマンド

| コマンド | 動作 |
| --- | --- |
| `just build` | 構成をビルドし、差分と動作を確認 |
| `just apply` | 検査済みのビルドを有効化 |
| `just rollback` | 前の世代に戻す |
| `just update` | flakeの入力と固定パッケージを更新 |
| `just check` | lint、flake、テストを実行 |
| `just check-drift` | 現在の環境と宣言の差分を表示 |

clone先で実行します。WindowsではWSL内で使います。[既存環境の移行](docs/nix-migration.md) · [マシン別のGit設定と鍵](docs/secrets.md)
