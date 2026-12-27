# dotfiles

nix-darwinとHome ManagerでmacOSのツール、アプリ、設定を管理します。

## Quick start

[新しいMacの手順](docs/new-mac.md)に沿って準備し、指定の場所にcloneします。最初の有効化はcloneで実行します。

```sh
export NIX_CONFIG="experimental-features = nix-command flakes"
nix run '.#build' && nix run '.#apply'
```

有効化後は`just`を使います。

```sh
just build    # ビルドして差分と動作を確認
just apply    # 確認済みのビルドを有効化(sudo)
just rollback # 前の世代に戻す(sudo)
just update   # flakeの入力と固定パッケージを更新
just check    # lint、flake、テストを実行
```

## 構成

| 対象 | 宣言 |
| --- | --- |
| Nixの入力と固定リビジョン | [flake.nix](flake.nix)、[flake.lock](flake.lock) |
| CLI・ランタイム | [nix/tools.nix](nix/tools.nix)、[nix/packages/](nix/packages/) |
| Macアプリ・フォント | [nix/apps.nix](nix/apps.nix) |
| HomebrewとApp Storeの例外 | [.config/homebrew/Brewfile](.config/homebrew/Brewfile) |
| macOS設定・Macごとの差分 | [nix/modules/darwin/](nix/modules/darwin/)、[nix/hosts/darwin/](nix/hosts/darwin/) |
| Home Managerのリンク | [nix/modules/home/](nix/modules/home/) |

Home Managerのリンクはcloneを指します。プロジェクトが指定するRuby、Node.js、Pythonの版はmiseが切り替えます。

## リンクの復旧

Home Managerを使わずにcloneからリンクを張る場合は、`sh ./install.sh --dry-run --yes`で変更を確認し、`sh ./install.sh`を実行します。既存ファイルは確認後に`~/.dotfiles-backup/`へ退避します。

Nixを外した後のリンクの向け直しと、既存のmise・Homebrew環境からの移行は[移行手順](docs/nix-migration.md)にあります。

## Machine-private Git settings

リポジトリ固有のパスと条件付きGit設定は`~/.gitconfig.local`に置きます。`.gitconfig`がこのファイルを読み込みます。Mac固有の非公開サービスは`~/.config/dotfiles-private/darwin.nix`に置き、秘密情報はflakeに含めないでください。

## 個別設定

- ログイン時に開くアプリは[ログインアプリの手順](docs/login-apps.md)を参照してください。
- Blender MCPはBlenderとMCPクライアントを閉じて`just setup-blender-mcp`を実行します。セットアップ後は`codex --profile dotfiles-blender`または`claude --mcp-config "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.dotfiles-mcp/blender.json"`で使います。既存登録の移行は`just setup-blender-mcp migrate --dry-run`で確認できます。
- Superwhisperのモードは実フォルダにコピーし、[superwhisper-modes.sh](scripts/superwhisper-modes.sh)の`push`と`pull`で同期します。非公開の語彙は`.config/superwhisper/settings.local.json`に置き、`sh scripts/superwhisper-settings.sh build`で設定を生成します。
