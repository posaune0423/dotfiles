# dotfiles

## Quick start

1. 準備する。MacではApp Storeにサインイン。Linuxでは`curl`を用意。WindowsではWindows Updateを済ませ、空き容量を35GB以上にする。
2. OSを選び、展開したブロックをコピーして実行する。SHA-256が一致すると、変更予定と確認が表示される。
3. [手動設定](docs/manual-steps.md)を済ませる。アプリへのサインイン、ライセンス、OSの権限、SSH鍵はここで扱う。

<!-- BEGIN GENERATED SETUP -->

<details>
<summary>Mac(Apple Silicon)</summary>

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
<summary>Windows 11(管理者ではないPowerShell)</summary>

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

確認済みのSystem実行 [Mac](https://github.com/posaune0423/dotfiles/actions/runs/52133044942) · [Linux](https://github.com/posaune0423/dotfiles/actions/runs/52133044942) · [Windows・WSL](https://github.com/posaune0423/dotfiles/actions/runs/52133044942)

<!-- END GENERATED SETUP -->

[Macの詳細](docs/new-mac.md) · [Linux・NixOSの詳細](docs/new-linux.md) · [Windows・WSLの詳細](docs/new-windows.md)

## 入るものと設定値

Macはnix-darwinとHome Manager、LinuxとWSLはHome Managerで開発環境を揃えます。Windows側のアプリとOS設定はwingetが担当します。

<!-- BEGIN GENERATED INVENTORY -->

### Macアプリ

- 既定のNixアプリ · `AppCleaner`、`Ghostty`、`ActivityWatch`、`Blender`、`draw.io`、`MonitorControl`、`Obsidian`、`superwhisper`。配置先は`/Applications/Nix Apps`。
- 既定のHomebrewアプリ · `Google Chrome`、`Dia`、`Orca`、`Raycast`など。App Store分はサインイン後に入ります。
- 任意 · Nixからの初回配置、ユーザー領域への配布と自動更新、ログイン時の起動。[初回配置](docs/seed-apps.md) · [アプリ更新](docs/app-updates.md) · [ログインアプリ](docs/login-apps.md)

<details>
<summary>Macアプリと関連パッケージの一覧</summary>

- Homebrew · `1Password`、`Firefox`、`Google Chrome`、`NordVPN`、`Dia`、`discord`、`figma`、`notion`、`slack`、`telegram`、`zoom`、`ChatGPT`、`Claude`、`Cursor`、`Orca`、`azooKey`、`BlackHole 2ch`、`Docker Desktop`、`Karabiner-Elements`、`Logi Options+`、`granola`、`OBS Studio`、`Raycast`、`signal`、`Spark Desktop`
- App Store · `Bitwarden`、`Keynote`、`LINE`、`Numbers`、`Numbers Creator Studio`、`Pages`、`Xcode`
- その他のMac向けパッケージ · `android-tools`、`antigravity-cli`、`ngrok`、`ssm-session-manager-plugin`、`tailscale`
- 任意のNix初回配置 · `1Password`、`ChatGPT`、`Claude`、`discord`、`Docker Desktop`、`figma`、`Firefox`、`Google Chrome`、`granola`、`Cursor`、`notion`、`OBS Studio`、`Orca`、`Raycast`、`Spark Desktop`、`signal`、`slack`、`telegram`、`Dia`
- 任意のユーザー領域へのNix配布 · 空
- 任意のログイン時起動 · `1Password`、`ActivityWatch`、`Dia`、`Granola`、`OpenDive`、`Orca`、`Raycast`、`superwhisper`

</details>

### Windowsアプリ

Windows側にはwingetでChrome、Windows Terminal、Blenderなどが入ります。WSL 3.0.5のUbuntu 24.04.5にはLinux共通のCLIとシェルが入ります。

<details>
<summary>wingetパッケージID一覧</summary>

`ActivityWatch.ActivityWatch`、`AgileBits.1Password`、`AgileBits.1Password.CLI`、`Anthropic.Claude`、`Anysphere.Cursor`、`Bitwarden.Bitwarden`、`BlenderFoundation.Blender`、`Discord.Discord`、`Figma.Figma`、`Git.Git`、`Google.Chrome`、`JGraph.Draw`、`Microsoft.WindowsTerminal`、`Mozilla.Firefox`、`NordSecurity.NordVPN`、`Notion.Notion`、`Obsidian.Obsidian`、`OBSProject.OBSStudio`、`OpenAI.ChatGPT`、`OpenWhisperSystems.Signal`、`Readdle.Spark`、`SlackTechnologies.Slack`、`Tailscale.Tailscale`、`Telegram.TelegramDesktop`、`Zoom.Zoom`

</details>

### CLIとシェル

- Mac・Linux・WSL共通 · `ripgrep`、`git`、`gh`、`fzf`、`atuin`、`fish`、`starship`、`tmux`、`just`、`docker-client`。
- MacはOS同梱のzshを使います。Linux・WSLでは`zsh`、`less`もNixで導入します。共通一覧のうち`mas`、`memo`、`remindctl`、`screenresolution`はMac専用です。
- NixOSではfishがログインシェルです。Mac、NixOS以外のLinux、WSLでは任意で切り替えます。

<details>
<summary>CLIの一覧(ランタイムは次の項目)</summary>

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

### 言語とmise

- Nixの既定ツール · `nodejs_26`、`pnpm_10`、`bun`、`deno`、`tsx`、`turbo`、`python3 + pip`、`python315`、`uv`、`rustup`、`ruby_4_0`、`go`、`jdk27`、`kotlin`
- miseのプロジェクト別の版指定 · `ruby`、`node`、`python`、`pnpm`、`bun`、`yarn`。自動導入はオン。無効なバックエンドは`vfox`。
- Rustのツールチェーン導入は任意です。Vite+を別途入れた場合は`vp env off`を使います。[JavaScriptとPythonの版管理](docs/js-python-toolchain.md)

### OS設定

- Mac · 外観は`Dark`、アイコンは`RegularDark`。キーリピートの間隔は15ms、開始まで150ms。Dockは`right`、自動非表示はオン。ファイアウォールはオン、sudoのTouch IDはオン。画面オフ30分、スクリーンセーバー20分。
- Windows · 隠しファイルと拡張子を表示、ダークモード、最短・最速のキーリピート、Caps LockはControl、タスクバーは自動非表示、全ネットワークのファイアウォールを有効化。画面オフは最長30分、ロックは最長20分。
- Linux · NixOSのロケールは`en_US.UTF-8`、ファイアウォールはオン、SSH受け付けは既定オフ。UbuntuなどのLinuxとWSLにはホームの設定を適用します。

<details>
<summary>OS設定の詳細</summary>

- Mac · Finderは隠しファイル、パスバー、ステータスバーを表示。新規ウィンドウは`Home`。スクリーンショットは`jpg`。トラックパッドの速度は`8.5`、マウスの速度は`1.5`。
- MacのNixストアの自動整理 · オン。日曜3:15、対象は`--delete-older-than 14d`。
- WindowsのDSCリソース · Show hidden files and file extensions · Dark mode · Fastest key repeat, after the shortest wait · Caps Lock is Control · Taskbar hides itself · Display turns off after 30 minutes at most · Locks after 20 minutes at most · Firewall on for every network
- Macの任意機能 · `appUpdates`、`loginApps`、`seedApps`、`tailscaled`、`networkProfile`。ネットワークの宣言済みプロファイルは`balanced-ethernet`。

</details>

### エディタとターミナル

- NeovimはLazyVimを使います。インデントは2、タブ幅は2。
- `Code`、`Cursor`は共通設定。エディタ文字サイズは11、内蔵ターミナルは12。Macでの既定ターミナルプロファイルは`fish`。
- Ghosttyのテーマは`Cursor Dark`、文字サイズは13。WezTerm設定も同梱します。

### Chrome拡張

共有のChrome拡張一覧は空です。[Chrome拡張の設定](docs/chrome-extensions.md)

### ショートカット

- MacのRaycast呼び出しはControl+Space。KarabinerではCaps Lockを`left_control`に割り当てます。ほかに`Tap CMD to toggle Kana/Eisuu`、`Exchange semicolon and colon`、`Window management via Raycast (Spectacle key layout)`を宣言しています。
- 任意のMacアプリ切り替えはControl+Option+Shift+Command+割り当てキー。[Macのアプリ切り替え](docs/orca-shortcuts.md)

<details>
<summary>Macのアプリ切り替えキー</summary>

`D` Dia · `G` Ghostty · `S` Spark Desktop · `C` ChatGPT · `L` Claude · `O` Orca · `A` Calendar · `T` Telegram · `K` Slack · `F` Figma · `N` Notion · `B` Obsidian · `I` Finder · `E` Google Chrome · `Y` System Settings

</details>

### フォント

- Macに導入 · `nerd-fonts.symbols-only`、`udev-gothic-nf`
- Ghosttyのフォント指定 · `Monaco Nerd Font CodingAgent`、`PlemolJP Console NF`。必要なフォントは別途導入します。

### AI連携

- MacはClaude CodeとCodexを公式版で導入。Linux・WSLはNixの起動コマンドがユーザー領域の公式版を呼びます。サインインは手動です。
- エージェント · `aiand-cli`、`apm`、`opencli`、`playwright-cli`、`higgsfield-cli`、`ctx7`
- 任意 · [Blender MCP](docs/blender-mcp.md)、Superwhisperのローカル語彙とモードの同期。[アプリの手動設定](docs/manual-steps.md)
- 1PasswordのSSH・Git連携は任意で、対話端末から明示して使います。[SSHとGitのスイッチ](docs/secrets.md#sshとgitのスイッチ)

<!-- END GENERATED INVENTORY -->

## 日常操作

| コマンド | 動作 |
| --- | --- |
| `just build` | 構成をビルドし、差分と動作を確認 |
| `just apply` | 検査済みのビルドを有効化 |
| `just rollback` | 前の世代に戻す |
| `just update` | flakeの入力と固定パッケージを更新 |
| `just check` | lint、flake、テストを実行 |
| `just check-drift` | 現在の環境と宣言の差分を表示 |

既存cloneは現在の状態でビルドできます。Nixを導入済みならcloneで`just build`を実行してください。Homebrew・miseからの切り替えと元に戻す手順は[移行手順](docs/nix-migration.md)にあります。マシンごとのGit設定や鍵の置き場所は[秘密情報の扱い](docs/secrets.md)を参照してください。
