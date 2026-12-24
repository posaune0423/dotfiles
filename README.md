# dotfiles

macOS 向けの dotfiles（XDG 準拠）。Zsh / Fish、[mise](https://mise.jdx.dev/) によるランタイム・CLI 管理、Neovim（LazyVim）、WezTerm、Karabiner、Ghostty、Starship、VS Code / Cursor 設定をまとめています。

## Quick start

### Install

```bash
curl -fsSL https://raw.githubusercontent.com/posaune0423/dotfiles/main/install.sh | sh
```

### Dry-run

```bash
curl -fsSL https://raw.githubusercontent.com/posaune0423/dotfiles/main/install.sh | sh -s -- --dry-run
```

### Local

```bash
sh ./install.sh --no-update
```

## What the installer does

- **clone / update**: リポジトリ内から `sh ./install.sh` を実行した場合はそのクローン自身。
  `curl | sh` の場合は `~/ghq/github.com/posaune0423/dotfiles`
  (`DOTFILES_DIR` / `--dotfiles-dir` で上書き可)
- **backup**: 既存ファイルを `~/.dotfiles-backup/<timestamp>/...` に退避
- **symlink**: dotfiles をホーム配下へリンク
- **MCP**: macOSでBunがあれば、BlenderとNano Bananaを必要なセッションだけで使う設定に移行 ([手順](#blender-mcp))。
- **VS Code / Cursor / VSCodium**: macOS で該当ディレクトリが存在する場合のみ `settings.json` / `keybindings.json` をリンク

| source (repo) | destination |
|---|---|
| `.zshenv` | `~/.zshenv` |
| `.zshrc` | `~/.zshrc` |
| `.zprofile` | `~/.zprofile` |
| `.gitconfig` | `~/.gitconfig` |
| `.commit_template` | `~/.commit_template` |
| `.config/zsh/` | `~/.config/zsh/` |
| `.config/sheldon/` | `~/.config/sheldon/` |
| `.config/mise/` | `~/.config/mise/` |
| `.config/macos/` | `~/.config/macos/` |
| `.config/nvim/` | `~/.config/nvim/` |
| `.config/wezterm/` | `~/.config/wezterm/` |
| `.config/starship.toml` | `~/.config/starship.toml` |
| `.config/git/ignore` | `~/.config/git/ignore` |
| `.config/fish/` | `~/.config/fish/` |
| `.config/karabiner/` | `~/.config/karabiner/` |
| `.config/ghostty/` | `~/.config/ghostty/` |
| `.config/raycast/script-commands/` | `~/.config/raycast/script-commands/`（ディレクトリ単位。`~/.config/raycast` 自体はリンクしない） |
| `.config/homebrew/Brewfile` | `~/.config/homebrew/Brewfile`（ファイル単位。brew の `trust.json` がある `~/.config/homebrew` 自体はリンクしない） |
| `.config/superwhisper/modes/` | `~/Documents/superwhisper/modes/`（**コピー**。リンクしない。`~/Documents/superwhisper` が存在する場合のみ） |
| `.config/superwhisper/settings/` | `~/Documents/superwhisper/settings/`（**symlink**。`~/Documents/superwhisper` が存在する場合のみ。`scripts/superwhisper-settings.sh build` の生成物） |
| `.vscode/settings.json` | `~/Library/Application Support/{Code,Code - Insiders,Cursor,VSCodium}/User/settings.json`（存在するもののみ） |
| `.vscode/keybindings.json` | `~/Library/Application Support/{Code,Code - Insiders,Cursor,VSCodium}/User/keybindings.json`（存在するもののみ） |

### Machine-private Git settings

Tracked `.gitconfig` loads optional machine-private settings from `~/.gitconfig.local`. Git safely
ignores this file when it does not exist.

> [!IMPORTANT]
> Keep repository-specific paths, conditional identities, and other private Git settings in
> `~/.gitconfig.local`. The installer does not create or manage that file.

### Git worktrees

エージェント（Claude Code / Codex）が作る worktree に、gitignore された作業用ファイルを
引き継がせます。worktree の作成・削除そのものはツール側に任せ、このリポジトリが持つのは
`.worktreeinclude` 1 枚だけです。

| 何を                                              | どこで               |
| ------------------------------------------------- | -------------------- |
| 新しい worktree へコピーする gitignore 対象ファイル | `.worktreeinclude`   |

`.worktreeinclude` は gitignore 構文で、**マッチし、かつ gitignore されている**パスだけが
コピーされます。tracked なファイルは複製されません。Claude Code と Codex の両方が同じ
ファイルを読むため、リポジトリに commit しておけば作成経路を問わず同じ結果になります。

> [!NOTE]
> `.worktreeinclude` が処理されるのは、エージェントが自分で worktree を作るときだけです。
> シェルから `git worktree add` した場合はコピーされないので、必要なファイルは手で入れてください。

**依存関係は意図的にコピーしません。** worktree ごとにパッケージマネージャで入れます。

| 方式                          | 所要 | 実ディスク | 結果                                                     |
| ----------------------------- | ---- | ---------- | -------------------------------------------------------- |
| node_modules をコピー         | 20s  | 重複       | **壊れた**（コピー元の cross-tree symlink をそのまま複製） |
| worktree 内で `pnpm install`  | 10s  | 133MB      | 正常。worktree 内で解決が完結                            |

APFS の copy-on-write により、2本目以降の worktree の実ディスク増加は小さく保たれます
（`du` は 1.2GB と表示しますが実際の増分は 133MB でした）。片方の worktree で依存を
書き換えても他方には影響しないことを実測で確認しています。

> [!WARNING]
> parallel に動かすときは**ポートが衝突**します。`next dev` は空きポートへ自動で退避しますが、
> `.env` に `NEXT_PUBLIC_BASE_URL=http://localhost:3000/` のような固定値があると、
> 退避先のポートと食い違います。worktree ごとにポートを明示するか `.env.local` で上書きしてください。

### Blender MCP

通常のClaude CodeとCodexはBlenderとNano Bananaを起動しません。使うサーバーを選び、専用セッションを開きます。

| サーバー | Claude Code | Codex |
| --- | --- | --- |
| Blender | `claude --mcp-config "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.dotfiles-mcp/blender.json"` | `codex --profile dotfiles-blender` |
| Nano Banana | `claude --mcp-config "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.dotfiles-mcp/nanobanana.json"` | `codex --profile dotfiles-nanobanana` |

Orcaのアカウントで使う場合は、そのアカウントの`CLAUDE_CONFIG_DIR`または`CODEX_HOME`を指定したターミナルで実行します。Claude Codeは`--mcp-config`で指定されたJSONをその起動に追加します。Codexは`--profile`で`$CODEX_HOME/<名前>.config.toml`を重ねます。[Claude CodeのMCPスコープ](https://code.claude.com/docs/en/mcp#mcp-installation-scopes) [Claude Codeの起動オプション](https://code.claude.com/docs/en/cli-reference) [Codexの設定優先順位とプロファイル](https://learn.chatgpt.com/docs/config-file/config-basic)

#### 既存環境を移行する

Claude Code、CodexとOrcaの該当セッションを終了して、次を実行します。ドライランは移行対象の登録名だけを表示し、設定の競合があれば適用前に報告します。適用時は対象の起動用設定から登録を除き、Claude CodeとCodexの専用設定を権限`0600`で作成します。既存の起動コマンドと環境変数などの設定は専用設定に引き継がれます。旧版の`uvx blender-mcp`もそのまま起動でき、次に`just blender-mcp`を実行すると公式サーバーに切り替わります。1つの設定にBlenderの登録が複数ある場合や、作成済みの専用設定と内容が異なる場合は、何も書き換えずに停止します。

```sh
just blender-mcp migrate --dry-run
just blender-mcp migrate
just blender-mcp verify
```

`verify`は対象のグローバル登録が残っていれば終了コード1を返します。`~/.dotfiles-backup/`の日時フォルダに変更前の設定が保存されます。復元するときはクライアントを閉じ、対応するバックアップで元の設定を戻します。既定ホーム、Orcaのアカウント、`agent-accounts/config`の登録先、`CLAUDE_CONFIG_DIR`と`CODEX_HOME`の指定先を確認します。

Claude Desktopにはセッション単位で登録を選ぶ方法がないため、`claude_desktop_config.json`の登録は変更せず、`verify`の対象にも含めません。登録済みのサーバーはClaude Desktopの起動時にこれまでどおり起動します。

Claude Codeには`/mcp disable <server>`、Codexには`mcp_servers.<id>.enabled`もあります。この移行では専用ファイルを選んだ起動だけに登録を読み込みます。[Claude CodeのMCPコマンド](https://code.claude.com/docs/en/commands) [CodexのMCP設定リファレンス](https://learn.chatgpt.com/docs/config-file/config-reference)

#### Blender Labをセットアップする

Blender 5.1以降で`Preferences → System → Allow Online Access`を有効にして設定を保存し、BlenderとMCPクライアントを閉じます。`just blender-mcp`で[Blender Labの公式サーバーv1.0.3](https://projects.blender.org/lab/blender_mcp/src/tag/v1.0.3/mcp)と同じリリースの拡張をセットアップします。拡張はSHA-256で検証します。BlenderのGUIを開くと拡張が`127.0.0.1:9876`で待ち受けます。[Blender公式ガイド](https://www.blender.org/lab/mcp-server/)

- 実機での統合チェックはmacOSで`bun --no-env-file scripts/verify_blender_mcp.ts`を使います。セットアップは`BLENDER_PATH`またはPATH上の`blender`を使います。
- Blenderや公式サーバーの場所が変わったら`just blender-mcp`を再実行します。専用設定をバックアップして実行パスを更新し、同じ内容なら書き換えません。独自の`blender`登録はそのまま残します。
- 既存のCodex環境を1件だけセットアップするには`CODEX_HOME=/path/to/profile just blender-mcp codex`を実行します。
- Blender 5.0の旧アドオンを整理するには`just blender-mcp cleanup`を使います。作者、アドオン名とサーバークラスが一致し、Pythonの構文検査を通った候補を削除します。

## Inventory (plugins / tools)

### Managers

| area | tool | config |
|---|---|---|
| runtimes / CLI | **mise** | `.config/mise/config.toml` |
| GUI apps / mise に無い CLI・ライブラリ | **Homebrew**（cask / formula）+ **mas**（Mac App Store） | `.config/homebrew/Brewfile` |
| zsh plugins | **sheldon** | `.config/sheldon/plugins.toml` |
| fish plugins | **fisher** | `.config/fish/fish_plugins` |
| Neovim plugins | **lazy.nvim (LazyVim)** | `.config/nvim/lazy-lock.json` |
| prompt | **starship** | `.config/starship.toml` |

### アプリと CLI の更新

管理元は 1 つに決めて、同じものを別の経路で入れません。

| 種類 | 管理元 | 宣言 |
|---|---|---|
| GUI アプリ | Homebrew cask（App Store のものは mas） | `.config/homebrew/Brewfile` |
| CLI・言語ランタイム | mise | `.config/mise/config.toml` |
| mise に無い CLI、mise のバイナリがリンクするライブラリ | Homebrew formula | `.config/homebrew/Brewfile` |

`sh scripts/verify_brewfile.sh` は、次のどれかに当たると失敗します（CI でも実行）。

- formula が mise のツールと同じ（`ffmpeg@4` は `ffmpeg`、`gh` は `github-cli` として判定）
- formula が `HOMEBREW_FORBIDDEN_FORMULAE`（`.zshenv`）に載っている（`openjdk@17` は `openjdk` として判定）
- 同じエントリを 2 回書いている
- 行頭の `type "name"` 以外の書き方（シングルクォート・字下げ）をしている。検査が読み飛ばさないようにするため
- `Brewfile.lock` の行が `formula 版` の形でない、または lock した formula が Brewfile に無い
- 読むファイル（Brewfile・`Brewfile.lock`・mise の設定・`.zshenv`）が無い

```bash
just update
```

`scripts/update.sh` が `brew update` → `brew-lock.sh pin` → `brew upgrade --greedy --no-quit` → `mas upgrade` → `mise upgrade` → `brew cleanup` を続けて実行します。最後に、次の 3 つを表示だけします（何も変更しません）。

- Brewfile にあるのに brew・mas の管理下に無いもの
- brew・mas で入っているのに Brewfile に無いもの（App Store のアプリは ID で比べる）
- macOS のアップデート

- `--greedy` は、自分で更新するアプリ（ブラウザ・チャットなど）も Homebrew で入れ替えます。アプリ自身の更新は何週間も遅れることがあるためです。
- `--no-quit` で、起動中のアプリは閉じずに入れ替えます。保存していない作業を失わないためです。
- 更新したアプリは、一度完全に終了して開き直すまで古い版のまま動きます。
- `brew bundle cleanup` は使いません。Homebrew 7 では確認のあとに実際に削除し、`~/.config/homebrew/trust.json` も Brewfile の内容で上書きします。

#### Homebrew formula の版を固定する

Homebrew には lockfile が無いので、固定したい formula は `.config/homebrew/Brewfile.lock` に `formula 版` の形で書き、`brew pin` で止めます。`scripts/brew-lock.sh`（`just brew-lock`）がこの 2 つを揃えます。

| コマンド | 動作 |
|---|---|
| `just brew-lock`（`check`） | lock の formula が、書いてある版で入っていて pin されているかを確かめる。違えば失敗する |
| `just brew-lock pin` | 入っている版が lock と同じ formula を `brew pin` する |
| `just brew-lock bump <formula>` | pin を外して最新版に上げ、その版を lock に書いて pin し直す |

- `just update` は `brew upgrade` の前に `brew-lock.sh pin` を実行するので、lock にある formula は上がりません。入っている版が lock と違うときは、その手順が失敗として報告されます。
- Homebrew は最新の bottle しか配らないので、新しいマシンでは lock より新しい版が入ることがあります。そのときは `just brew-lock bump <formula>` で lock を合わせます。
- 今 lock しているのは `tailscale`（GUI 無しの [`tailscaled`](https://github.com/tailscale/tailscale/wiki/Tailscaled-on-macOS)）です。デーモンは root で動かすので、起動は `sudo brew services start tailscale`、版を上げたあとは `sudo brew services restart tailscale` を手で実行します。

手で入れたアプリを brew の管理に移すには、版が同じなら `brew install --cask --adopt <cask>` を使います。版が古いなら `brew install --cask --force <cask>` で上書きします。pkg 形式の cask（Karabiner-Elements・Logi Options+・NordVPN）は sudo が要ります。

### Apps / configs

| app | config |
|---|---|
| WezTerm | `.config/wezterm/` |
| Ghostty | `.config/ghostty/config` |
| Git（global ignore） | `.config/git/ignore` |
| Karabiner-Elements | `.config/karabiner/karabiner.json` |
| macOS network profiles | `.config/macos/network/`, `scripts/macos-network.sh` |
| macOS system defaults | `.config/macos/defaults.conf`, `scripts/macos-defaults.sh` |
| macOS app shortcuts | `.config/macos/app-shortcuts.toml`, `scripts/macos-app-shortcuts.ts` |
| Raycast | `.config/raycast/defaults.conf`, `.config/raycast/script-commands/`, `scripts/raycast-defaults.sh` |
| Superwhisper | `.config/superwhisper/modes/`, `.config/superwhisper/settings.json`, `scripts/superwhisper-modes.sh`, `scripts/superwhisper-settings.sh` |
| VS Code / Cursor / VSCodium | `.vscode/settings.json`, `.vscode/keybindings.json` |

### macOS network sysctl profiles

TCP tuning values such as `net.inet.tcp.delayed_ack`, `sendspace`, `recvspace`, `autorcvbufmax`, and `win_scale_factor` are managed as `sysctl.conf` compatible profiles under `.config/macos/network/profiles/`.

- Inspect current drift from the active profile: `./scripts/macos-network.sh status`
- Switch and apply immediately: `./scripts/macos-network.sh use balanced-ethernet`
- Apply-only (without changing active profile pointer): `./scripts/macos-network.sh apply`
- Snapshot the current live values back into a profile file: `./scripts/macos-network.sh export-defaults ./.config/macos/network/profiles/apple-default.conf`

Notes:
- Profiles are not auto-applied by the installer; applying them requires `sudo`.
- `balanced-ethernet.conf` assumes a standard 1500-byte MTU path on Ethernet/Wi-Fi. If you are mostly on VPN/tunnels, start from `apple-default.conf` and tune more conservatively, especially `mssdflt`.

### macOS システム設定（defaults）

`defaults` ドメインに書き込む macOS 側の設定は `.config/macos/defaults.conf` が正で、
`./scripts/macos-defaults.sh` が読み書きします。書式は `<domain> <key> <type> <value>`。

| 内容 | 値 | 備考 |
|---|---|---|
| `KeyRepeat` | `1`（15ms） | System Settings のスライダー下限は `2`。GUI より速い値を保持するためのファイル |
| `InitialKeyRepeat` | `10`（150ms） | 同じくスライダー下限は `15` |
| `ApplePressAndHoldEnabled` | `false` | 長押しでアクセント候補ではなくリピートさせる |

- 差分確認: `./scripts/macos-defaults.sh status`（drift があれば exit 1）
- 書き込み内容の確認のみ: `./scripts/macos-defaults.sh --dry-run apply`
- 適用: `./scripts/macos-defaults.sh apply` のあとログアウト → ログイン（再起動でも可）
- 手元の値をファイルへ吸い上げ: `./scripts/macos-defaults.sh export-defaults ./.config/macos/defaults.conf`
- 挙動の検証（一時 plist に対して実行。実ドメインは触らない）: `sh scripts/verify_macos_defaults.sh`

> [!NOTE]
> キーリピートの 2 キーは macOS のメジャーアップデート時と、System Settings → キーボード を
> 開いてスライダーが書き戻されたときに GUI の範囲へ丸められます。戻ったら `apply` を再実行してください。
> 書き込み中は System Settings を閉じておくこと（開いていると `cfprefsd` に上書きされます）。

### macOS アプリ切り替えショートカット

`⌃⌥⇧⌘` と英字 1 文字で対象アプリを前面に出します。終了している場合は起動します。
`.config/macos/app-shortcuts.toml` にアプリ名、bundle ID、キーを記録します。
アプリを足すときは名前の先頭から未使用の英字を選び、既存アプリのキーを維持します。
数字、記号、F キー、Space、Tab、矢印は別の用途に残します。
`⌃⌥⇧⌘+.` は sysdiagnose の予約キーです。[Apple のキーボードショートカット](https://support.apple.com/HT201236)、[WWDC の sysdiagnose 資料](https://devstreaming-cdn.apple.com/videos/wwdc/2016/721wh2etddp4ghxhpcg/721/721_unified_logging_and_activity_tracing.pdf#page=168)

1. `just test-macos-app-shortcuts` で宣言と生成物を検査します。
2. `just macos-app-shortcuts status` と `just macos-app-shortcuts --dry-run apply` で差分を確認します。`status` はインストール済みアプリの差分、サービスの未登録、宣言から外れたサービスがある場合に終了コード 1 を返します。
3. 適用してよければ、システム設定を閉じ、ログイン中の一般ユーザーで `just macos-app-shortcuts apply` を実行します。未インストールのアプリは警告して飛ばします。作成先は `~/Library/Services/Dotfiles Switch to *.workflow` です。キーは `pbs` の `NSServicesStatus` に追加します。ワークフローを書き込んだ場合やサービスが未登録の場合は、キャッシュを消去してからサービス一覧を更新します。ほかのサービスとキーが重複する場合や、作成先に管理対象外のファイルがある場合は適用を中断します。
4. `status` を再実行し、インストール済みアプリで `registration=registered` を確認します。システム設定の **キーボード → キーボードショートカット → サービス** と、Finder などのアプリメニューを確認します。反映が遅い場合は前面アプリを開き直します。必要ならログアウトして再ログインします。[Apple のサービスガイド](https://support.apple.com/guide/mac-help/mchlp1012/mac)
5. Finder などで物理キーを押し、終了中のアプリの起動と、起動済みのアプリへの切り替えを確認します。同じキーを Electron アプリの前面時と、前面ウィンドウがないときにも試します。`just macos-app-shortcuts table` の版番号と一覧を Skydive のタスクノートに貼り、Skydive からも同じ組み合わせを送ります。

サービスのキーは前面アプリのサービスメニューに依存します。上の確認で反応しない場合は、
Dock に `⌃F3` でフォーカスして頭文字と Return で選ぶ方法、アプリを置いたデスクトップへ
`⌃数字` で移動する方法、Shortcuts.app のアプリ起動ショートカット、既存の Raycast を試せます。
ほかのアプリやランチャーが独自に捕まえるキーは、手順 5 で確認します。

宣言からアプリを外す場合や元に戻す場合は、システム設定で該当する `Dotfiles Switch to …` の
キーを解除し、同名の生成済みワークフローを Finder で取り除きます。宣言を変更して再適用すると
残りの登録を更新できます。

### Orca でブラウザーを右分割に開く

Orca のワークスペースで分割元のペインを選び、既定の `⌥⌘B`（Option + Command + B）を押すと、
その右側に新しいブラウザータブが開きます。Skydive からも同じキーを送ります。
Orca の設定で `New browser tab in right split` を検索すると、現在の割り当てを確認できます。

### Raycast

Raycast の設定本体（alias / hotkey / snippets / quicklinks / 拡張の preference）は
`~/Library/Application Support/com.raycast.macos/raycast-enc.sqlite` に暗号化して保存され、
Raycast Cloud Sync が同期します。平文で git 管理できるのは次の 2 面だけです。

| 何を | どこで | 反映方法 |
|---|---|---|
| `defaults` ドメイン `com.raycast.macos` の環境設定（グローバル hotkey、ウィンドウモード、起動時 IME、ナビゲーション方式など） | `.config/raycast/defaults.conf` | `./scripts/raycast-defaults.sh apply` のあと Raycast を再起動 |
| Script Commands | `.config/raycast/script-commands/` | Raycast Settings → Extensions → Script Commands → Add Directories で `~/.config/raycast/script-commands` を一度登録 |
| Window Management のホットキー（旧 Spectacle 配列） | `.config/karabiner/karabiner.json` の `Window management via Raycast` ルール | Karabiner がリンク済みなら自動反映。Raycast 側でのホットキー登録は不要 |

- 差分確認: `./scripts/raycast-defaults.sh status`
- 書き込み内容の確認のみ: `./scripts/raycast-defaults.sh --dry-run apply`
- 手元の値をファイルへ吸い上げ: `./scripts/raycast-defaults.sh export-defaults ./.config/raycast/defaults.conf`

コマンド単位のホットキーは Raycast の暗号化 DB にしか保存されないため、Window Management は
Karabiner-Elements 側でキーを受けて `open -g raycast://extensions/raycast/window-management/<command>`
の deeplink を呼ぶ形で管理しています（Spectacle からの移行。Spectacle の Redo に相当するコマンドは Raycast にないため未割り当て）。

| キー | Raycast コマンド |
|---|---|
| `⌥⌘ ←` / `→` / `↑` / `↓` | Left / Right / Top / Bottom Half |
| `⌥⌘ F` / `⌥⌘ C` / `⌥⌘ Z` | Maximize / Center / Restore |
| `⌃⌘ ←` / `→` | Top Left / Top Right Quarter |
| `⌃⇧⌘ ←` / `→` | Bottom Left / Bottom Right Quarter |
| `⌃⌥ ←` / `→` | First Third / Last Third |
| `⌃⌥⌘ ←` / `→` | Previous / Next Display |
| `⌃⌥⇧ ←` / `→` | Make Smaller / Make Larger |

> [!WARNING]
> `~/.config/raycast/config.json` には Raycast のアクセストークンが入っています。
> `~/.config/raycast` を丸ごとリンク・追跡しないでください（`.gitignore` でも除外しています）。
> Raycast の「Export」が生成する `.rayconfig` もトークンを含む暗号化 blob なので、このリポジトリには置きません。

### Superwhisper

Superwhisper はモードと設定を `~/Documents/superwhisper/` 配下の JSON に保存します。
`install.sh` は `modes/` をコピーし、`settings/` をこのリポジトリへリンクします
（録音の `recordings/` とモデルの `models/` はアプリ側に残します）。

`modes/` をリンクしないのは、アプリがフォルダの中身を URL ベースの API で一覧しており、
フォルダ自体が symlink だと辿らないためです（リンクするとモードが 1 つも表示されません）。

| 何を | どこで | 追跡 |
|---|---|---|
| モード（プロンプト、言語、モデル、起動アプリ） | `.config/superwhisper/modes/*.json`（アプリ側は `~/Documents/superwhisper/modes/` のコピー） | する |
| 公開してよい vocabulary / replacements、モードの並び、お気に入りモデル | `.config/superwhisper/settings.json` | する |
| 公開できない vocabulary / replacements | `.config/superwhisper/settings.local.json` | しない |
| アプリが実際に読む設定（上 2 つのマージ結果） | `.config/superwhisper/settings/settings.json` | しない |

モード:

- アプリで編集したモードをリポジトリへ取り込む: `./scripts/superwhisper-modes.sh pull`
- リポジトリのモードをアプリへ反映: `./scripts/superwhisper-modes.sh push`
- 差分確認: `./scripts/superwhisper-modes.sh status`（アプリ側とリポジトリ側のどちらで変わったかも表示）

最後に `push` / `pull` した時点のモードを `.config/superwhisper/.state/`（git 管理外）に記録しています。
そのため、リポジトリで直したモードは `push` でそのまま反映でき、`pull` もリポジトリ側の変更を上書きしません。
同じモードを両方で変えていたときは `pull` が止まるので、どちらを残すか決めてください。

設定:

- マージして書き出し: `./scripts/superwhisper-settings.sh build`
- 差分確認: `./scripts/superwhisper-settings.sh status`
- マージ結果の確認のみ: `./scripts/superwhisper-settings.sh print`

`settings.local.json` は `settings.json` と同じ形で、`vocabulary` は公開側の後ろに追加され、
`replacements` は `original` が同じなら private 側が優先されます。
`modes/` にあるモードのうち `modeKeys` に入っていないものは、マージ時に末尾へ追加されます
（`modeKeys` にないモードはアプリに読み込まれないため。組み込みの `system-*` は除く）。

起動中の Superwhisper は設定をメモリに持ち、ファイルを書き換えても古い状態で上書きし直します。
そのため `push`、`build`、`install.sh` は、起動中のアプリを一度終了してから書き込み、終わったら起動し直します
（アプリの操作は `scripts/superwhisper-app.sh`）。

> [!WARNING]
> アプリの画面で編集したモードは、アプリ側の `modes/` にだけ入ります。`pull` で取り込んでください。
> 取り込んでいない編集が残っている間、`push` は書き込みを拒否します（破棄するなら `push --force`）。
> `install.sh` も、その場合は確認してから退避して置き換えます（`--yes` なしで TTY が無ければ置き換えません）。
>
> アプリの画面から追加した vocabulary / replacements やお気に入りモデルなどの設定は、
> マージ結果の `settings/settings.json` にだけ入ります。
> `status` で差分を確認し、`settings.json` か `settings.local.json` へ移してください。
> 未反映の項目が残っている間、`build` は書き出しを拒否します（破棄するなら `build --force`）。
> ソースを手で編集したら、アプリを起動したままでよいので `build` を実行してください。

モードをアプリの画面で編集すると、アプリ独自の整形で `modes/*.json` が書き戻されます。
そのため `modes/` は JSON フォーマッタの対象外です。

### Zsh plugins (sheldon)

| plugin | repo | load | status |
|---|---|---|---|
| `zsh-defer` | `romkatv/zsh-defer` | immediate | enabled |
| `zsh-autosuggestions` | `zsh-users/zsh-autosuggestions` | deferred | enabled |
| `zsh-syntax-highlighting` | `zsh-users/zsh-syntax-highlighting` | deferred | enabled |
| `zsh-autocomplete` | `marlonrichert/zsh-autocomplete` | n/a | disabled（コメントアウト） |

### Fish plugins (fisher)

| plugin | repo | note |
|---|---|---|
| `pure` | `pure-fish/pure` | pure prompt theme |

### mise tools（全件）

> [!NOTE]
> `latest`は個人環境を継続更新するための意図的な指定です。互換性を固定する必要があるtoolのみ、明示versionを指定します。

<details>
<summary>click to expand</summary>

<!-- generated from .config/mise/config.toml -->

#### CLI Tools - File Operations

| tool (mise key) | version | note |
|---|---:|---|
| `bat` | `latest` | cat with syntax highlighting |
| `eza` | `latest` | modern ls replacement |
| `fd` | `latest` | fast find alternative |
| `ripgrep` | `latest` | fast grep alternative |
| `yazi` | `latest` | terminal file manager |
| `zoxide` | `latest` | smart cd replacement |
| `pipx:ranger-fm` | `1.9.4` | terminal file manager |
| `cargo:viu` | `1.6.1` | terminal image viewer |

#### CLI Tools - Text Processing

| tool (mise key) | version | note |
|---|---:|---|
| `jq` | `latest` | JSON processor |
| `sd` | `latest` | sed replacement |
| `choose` | `latest` | cut replacement |

#### CLI Tools - Git Tools

| tool (mise key) | version | note |
|---|---:|---|
| `github-cli` | `latest` | GitHub CLI |
| `hub` | `latest` | GitHub wrapper |
| `delta` | `latest` | git diff viewer |
| `difftastic` | `latest` | structural diff tool |
| `lazygit` | `latest` | Git TUI |
| `ghq` | `latest` | Git repository manager |
| `git-filter-repo` | `2.47.0` | Git history rewriting |
| `git-lfs` | `3.7.1` | Git large file storage |

#### CLI Tools - System Monitoring

| tool (mise key) | version | note |
|---|---:|---|
| `gping` | `latest` | ping with graph |
| `bottom` | `latest` | htop replacement |
| `aqua:dalance/procs` | `latest` | ps replacement |
| `dust` | `latest` | du replacement |
| `tokei` | `latest` | code statistics |

#### CLI Tools - Search & Navigation

| tool (mise key) | version | note |
|---|---:|---|
| `fzf` | `latest` | fuzzy finder |
| `peco` | `latest` | interactive filtering |
| `aqua:cantino/mcfly` | `latest` | command history search |

#### CLI Tools - Documentation

| tool (mise key) | version | note |
|---|---:|---|
| `aqua:dbrgn/tealdeer` | `latest` | tldr Rust implementation (use 'tldr' command) |

#### CLI Tools - Development

| tool (mise key) | version | note |
|---|---:|---|
| `neovim` | `latest` | modern vim |
| `tmux` | `latest` | terminal multiplexer |
| `zellij` | `latest` | tmux alternative |
| `just` | `latest` | command runner |
| `watchexec` | `latest` | file watcher |
| `dotenvx` | `latest` | .env file runner |
| `sheldon` | `0.8.5` | shell plugin manager |

#### CLI Tools - Cloud & Infrastructure

| tool (mise key) | version | note |
|---|---:|---|
| `gcloud` | `latest` | Google Cloud CLI |
| `aws` | `latest` | AWS CLI |
| `terraform` | `latest` | Infrastructure as Code |
| `act` | `latest` | GitHub Actions locally |
| `railway` | `latest` | Railway CLI |
| `supabase` | `latest` | Supabase CLI |
| `docker-cli` | `latest` | Docker CLI |
| `cloudflared` | `2026.8.2` | Cloudflare Tunnel client |
| `aqua:ipfs/kubo` | `0.43.0` | IPFS Kubo CLI |

#### CLI Tools - Utilities

| tool (mise key) | version | note |
|---|---:|---|
| `coreutils` | `latest` | GNU core utilities |
| `cmake` | `latest` | build system |
| `ffmpeg` | `latest` | media processing |
| `resvg` | `latest` | SVG rendering |
| `spark` | `latest` | sparklines |
| `mas` | `7.0.0` | Mac App Store CLI |
| `aqua:ip7z/7zip` | `26.02` | 7-Zip CLI |

#### CLI Tools - Code Quality

| tool (mise key) | version | note |
|---|---:|---|
| `biome` | `latest` | formatter & linter |
| `buf` | `latest` | Protocol Buffers tool |
| `shfmt` | `latest` | shell script formatter |
| `shellcheck` | `latest` | shell script linter |
| `stylua` | `latest` | Lua formatter |
| `taplo` | `latest` | TOML formatter |
| `lefthook` | `2.1.3` | Git hooks manager |

#### CLI Tools - Other

| tool (mise key) | version | note |
|---|---:|---|
| `1password` | `latest` | 1Password CLI |
| `chromedriver` | `latest` | ChromeDriver |
| `npm:@openai/codex` | `latest` | Codex CLI |
| `hyperfine` | `latest` | benchmarking tool |
| `atuin` | `latest` | shell history manager |
| `usage` | `latest` | CLI usage/help parser |
| `github:duckdb/duckdb` | `latest` | DuckDB CLI（aqua が 2.0 のアセット名に未対応のため GitHub releases から取得） |
| `github:quicknode/cli` | `latest` | Quicknode CLI（`qn`） |
| `github:duneanalytics/cli` | `latest` | Dune API CLI（`dune`） |

#### Node.js

| tool (mise key) | version | note |
|---|---:|---|
| `node` | `latest` |  |
| `npm:node-gyp` | `13.0.1` | native addon build tool |
| `npm:pnpm` | `10.32.1` | package manager |
| `npm:serverless` | `v3` |  |
| `npm:aws-cdk` | `2.1131.0` |  |
| `npm:cdktf-cli` | `latest` |  |
| `npm:@graphprotocol/graph-cli` | `0.98.1` |  |
| `npm:@metaplex-foundation/cli` | `0.0.13` |  |
| `npm:@softwaretechnik/dbml-renderer` | `1.0.31` |  |
| `npm:dev3000` | `0.0.59` |  |
| `npm:nodemon` | `3.1.14` |  |
| `npm:openclaw` | `2026.12.2` |  |
| `npm:tsx` | `4.22.4` |  |
| `npm:turbo` | `2.9.18` |  |
| `npm:vercel` | `48.12.1` |  |
| `npm:ntn` | `0.23.19` | Notion CLI |
| `npm:wrangler` | `4.151.3` | Cloudflare Workers CLI |
| `npm:ctx7` | `0.5.12` | Context7 CLI |
| `npm:portless` | `0.15.11` |  |

#### Python

| tool (mise key) | version | note |
|---|---:|---|
| `python` | `latest`, `3.14` | 3.14 は gsutil 用（3.15 に未対応） |
| `uv` | `latest` |  |
| `pipx:cfn-lint` | `latest` |  |
| `pipx:git-remote-codecommit` | `latest` |  |
| `pipx:snowflake-cli` | `latest` | Python 3.14 でビルド（pydantic-core が 3.15 未対応） |

#### Ruby

| tool (mise key) | version | note |
|---|---:|---|
| `ruby` | `latest` | `.ruby-version` などの idiomatic version file も読む（`idiomatic_version_file_enable_tools`） |

#### Go

| tool (mise key) | version | note |
|---|---:|---|
| `go` | `latest` |  |

#### Java / Kotlin

| tool (mise key) | version | note |
|---|---:|---|
| `java` | `latest` |  |
| `kotlin` | `2.4.0` | Kotlin compiler |

#### Bun / Deno

| tool (mise key) | version | note |
|---|---:|---|
| `bun` | `latest` |  |
| `deno` | `latest` |  |

</details>

### Neovim plugins（lazy-lock: 全件）

<details>
<summary>click to expand</summary>

<!-- generated from .config/nvim/lazy-lock.json -->

| plugin | branch | commit |
|---|---|---|
| `blink.cmp` | `main` | `b19413d214068f316c78978b08264ed1c41830ec` |
| `bufferline.nvim` | `main` | `655133c3b4c3e5e05ec549b9f8cc2894ac6f51b3` |
| `catppuccin` | `main` | `6efc53e42cfc97700f19043105bf73ba83c4ae7d` |
| `close-buffers.nvim` | `master` | `3acbcad1211572342632a6c0151f839e7dead27f` |
| `conform.nvim` | `master` | `8314f4c9e205e7f30b62147069729f9a1227d8bf` |
| `copilot.lua` | `master` | `e78d1ffebdf6ccb6fd8be4e6898030c1cf5f9b64` |
| `crates.nvim` | `main` | `ac9fa498a9edb96dc3056724ff69d5f40b898453` |
| `dial.nvim` | `master` | `f2634758455cfa52a8acea6f142dcd6271a1bf57` |
| `flash.nvim` | `main` | `fcea7ff883235d9024dc41e638f164a450c14ca2` |
| `friendly-snippets` | `main` | `572f5660cf05f8cd8834e096d7b4c921ba18e175` |
| `git.nvim` | `main` | `13f48998f0a6c245366f3aaf76947e56a932a57d` |
| `gitsigns.nvim` | `main` | `30e5c516f03e0a0a4f71300c52abad481ee90337` |
| `grug-far.nvim` | `main` | `794f03c97afc7f4b03fb6ec5111be507df1850cf` |
| `inc-rename.nvim` | `main` | `2597bccb57d1b570fbdbd4adf88b955f7ade715b` |
| `incline.nvim` | `main` | `8b54c59bcb23366645ae10edca6edfb9d3a0853e` |
| `lazy.nvim` | `main` | `85c7ff3711b730b4030d03144f6db6375044ae82` |
| `lazydev.nvim` | `main` | `5231c62aa83c2f8dc8e7ba957aa77098cda1257d` |
| `LazyVim` | `main` | `28db03f958d58dfff3c647ce28fdc1cb88ac158d` |
| `lualine.nvim` | `master` | `47f91c416daef12db467145e16bed5bbfe00add8` |
| `mason-lspconfig.nvim` | `main` | `4cfe411526a7a99c18281135e8b4765ae6330d15` |
| `mason.nvim` | `main` | `44d1e90e1f66e077268191e3ee9d2ac97cc18e65` |
| `mini.ai` | `main` | `bfb26d9072670c3aaefab0f53024b2f3729c8083` |
| `mini.bracketed` | `main` | `e50e3abcf6a3a5d234f58e4a247dfb3035f30a65` |
| `mini.hipatterns` | `main` | `add8d8abad602787377ec5d81f6b248605828e0f` |
| `mini.icons` | `main` | `efc85e42262cd0c9e1fdbf806c25cb0be6de115c` |
| `mini.pairs` | `main` | `d5a29b6254dad07757832db505ea5aeab9aad43a` |
| `neovim-ayu` | `master` | `38caa8b5b969010b1dcae8ab1a569d7669a643d5` |
| `noice.nvim` | `main` | `7bfd942445fb63089b59f97ca487d605e715f155` |
| `nui.nvim` | `main` | `de740991c12411b663994b2860f1a4fd0937c130` |
| `nvim-highlight-colors` | `main` | `e0c4a58ec8c3ca7c92d3ee4eb3bc1dd0f7be317e` |
| `nvim-lint` | `master` | `ca6ea12daf0a4d92dc24c5c9ae22a1f0418ade37` |
| `nvim-lspconfig` | `master` | `5a82e10b2df0ed31bec642c1c0344baee7c458b6` |
| `nvim-notify` | `master` | `8701bece920b38ea289b457f902e2ad184131a5d` |
| `nvim-treesitter` | `main` | `9177f2ff061627f0af0f994e3a3c620a84c0c59b` |
| `nvim-treesitter-textobjects` | `main` | `28a3494c075ef0f353314f627546537e43c09592` |
| `nvim-ts-autotag` | `main` | `c4ca798ab95b316a768d51eaaaee48f64a4a46bc` |
| `persistence.nvim` | `main` | `b20b2a7887bd39c1a356980b45e03250f3dce49c` |
| `plenary.nvim` | `master` | `b9fd5226c2f76c951fc8ed5923d85e4de065e509` |
| `rustaceanvim` | `master` | `4e9e40432b21df641f08c4ec058f2d6f89365526` |
| `SchemaStore.nvim` | `main` | `d5687736d15cfc3c1ac943485cad7808ba487d2b` |
| `snacks.nvim` | `main` | `fe7cfe9800a182274d0f868a74b7263b8c0c020b` |
| `solarized-osaka.nvim` | `main` | `f796014c14b1910e08d42cc2077fef34f08e0295` |
| `telescope-file-browser.nvim` | `master` | `3610dc7dc91f06aa98b11dca5cc30dfa98626b7e` |
| `telescope-fzf-native.nvim` | `main` | `6fea601bd2b694c6f2ae08a6c6fab14930c60e2c` |
| `telescope.nvim` | `master` | `3333a52ff548ba0a68af6d8da1e54f9cd96e9179` |
| `todo-comments.nvim` | `main` | `31e3c38ce9b29781e4422fc0322eb0a21f4e8668` |
| `tokyonight.nvim` | `main` | `5da1b76e64daf4c5d410f06bcb6b9cb640da7dfd` |
| `trouble.nvim` | `main` | `bd67efe408d4816e25e8491cc5ad4088e708a69a` |
| `ts-comments.nvim` | `main` | `123a9fb12e7229342f807ec9e6de478b1102b041` |
| `which-key.nvim` | `main` | `3aab2147e74890957785941f0c1ad87d0a44c15a` |
| `zen-mode.nvim` | `main` | `8564ce6d29ec7554eb9df578efa882d33b3c23a7` |

</details>

### VS Code / Cursor（settings から参照されている拡張）

> ここに載っているのは「`settings.json` が参照している extension id」です（拡張自体のインストールは行いません）。

| extension id | used in |
|---|---|
| `esbenp.prettier-vscode` | `[html]`, `[css]`, `[scss]`, `[javascript]`, `[typescript]`, `[javascriptreact]`, `[typescriptreact]`, `[json]`, `[jsonc]`, `[vue]` |
| `foxundermoon.shell-format` | `[shellscript]` |
| `JohnnyMorganz.stylua` | `[lua]` |
| `ms-python.python` | `[python]` |
| `redhat.vscode-yaml` | `[yaml]` |
| `tamasfe.even-better-toml` | `[toml]` |

### CI

| area | tool | config |
|---|---|---|
| Format check | `just format` (`scripts/format.sh`) | `justfile`, `scripts/format/*.sh` |
| Lint check | `just lint` (`just format` + `shellcheck`) | `justfile` |
| GitHub Actions | `CI` workflow (`format` / `lint` / `verify`) | `.github/workflows/ci.yml` |
| Brewfile ownership | `sh scripts/verify_brewfile.sh` | `.config/homebrew/Brewfile`, `.config/homebrew/Brewfile.lock`, `.config/mise/config.toml` |
| Homebrew version lock | `sh scripts/verify_brew_lock.sh` | `scripts/brew-lock.sh` |
