# dotfiles

macOS、Linux、Windows (WSL)向けのdotfilesです。Macではnix-darwinとHome Managerでツール、アプリ、設定を管理します。

## Quick start

[Mac](docs/new-mac.md)、[LinuxとNixOS](docs/new-linux.md)、[Windows](docs/new-windows.md)の手順を確認してください。

既定のコミットは準備中です。[Systemの成功した実行](https://github.com/posaune0423/dotfiles/actions/workflows/system.yml)から、対象OSの構成が入った`main`の40桁のコミットを選びます。セットアップはハッシュを確認し、変更予定を表示してから実行の確認を求めます。MacとLinuxで既存cloneを使う場合は、保存済みでハッシュを確認したスクリプトを`--revision`なしで実行します。

Mac(Apple Silicon):

```sh
printf 'Systemが成功したコミット(40桁): '
read -r dotfiles_revision &&
  printf '%s' "$dotfiles_revision" | grep -qxE '[0-9a-f]{40}' &&
  curl -fsSL --proto '=https' https://raw.githubusercontent.com/posaune0423/dotfiles/main/start/unix.sh -o ~/dotfiles-start.sh &&
  echo "d6d9959ed261f247c230bc0622c3ae1f8d0ff1d5ccc70036adbf29a62cd6c624  $HOME/dotfiles-start.sh" | shasum -a 256 -c - &&
  sh ~/dotfiles-start.sh --revision "$dotfiles_revision"
```

Linux(x86_64とaarch64。`curl`がなければ先に入れる):

```sh
printf 'Systemが成功したコミット(40桁): '
read -r dotfiles_revision &&
  printf '%s' "$dotfiles_revision" | grep -qxE '[0-9a-f]{40}' &&
  curl -fsSL --proto '=https' https://raw.githubusercontent.com/posaune0423/dotfiles/main/start/unix.sh -o ~/dotfiles-start.sh &&
  echo "d6d9959ed261f247c230bc0622c3ae1f8d0ff1d5ccc70036adbf29a62cd6c624  $HOME/dotfiles-start.sh" | sha256sum -c - &&
  sh ~/dotfiles-start.sh --revision "$dotfiles_revision"
```

Windows 11(管理者ではないPowerShell):

```powershell
$dotfilesRevision = Read-Host 'WindowsとWSLのSystemが成功したコミット(40桁)'
if ($dotfilesRevision -cmatch '\A[0-9a-f]{40}\z') {
    curl.exe -fsSL --proto '=https' --proto-redir '=https' https://raw.githubusercontent.com/posaune0423/dotfiles/main/start/windows.ps1 -o "$HOME\dotfiles-start.ps1"
    if ($LASTEXITCODE -eq 0 -and (Get-FileHash -LiteralPath "$HOME\dotfiles-start.ps1").Hash -eq 'd4ac2d3136d3e4caa9eacf72950f494109a947bea2d6f1914be879c6568a4c85') {
        powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$HOME\dotfiles-start.ps1" -Revision $dotfilesRevision
    } else { 'ダウンロードまたはハッシュの確認に失敗しました' }
} else { '40桁のコミットを入力してください' }
```

GitHub上のこのREADMEからコマンドをコピーしてください。ハッシュも同じリポジトリで管理するため、両方を書き換えられる相手には効きません。セットアップ後は[手動設定](docs/manual-steps.md)を済ませます。

## 日常操作

```sh
just build    # ビルドして差分と動作を確認
just apply    # 確認済みのビルドを有効化(sudo)
just rollback # 前の世代に戻す(sudo)
just update   # flakeの入力と固定パッケージを更新
just check    # lint、flake、テストを実行
just check-drift # 現在の環境と宣言の差分を表示
```

## 構成

| 対象 | 宣言 |
| --- | --- |
| Nixの入力と固定リビジョン | [flake.nix](flake.nix)、[flake.lock](flake.lock) |
| CLI・ランタイム | [nix/tools.nix](nix/tools.nix)、[nix/linux-tools.nix](nix/linux-tools.nix)、[nix/packages/](nix/packages/) |
| Macアプリ・フォント | [nix/apps.nix](nix/apps.nix) |
| HomebrewとApp Storeの例外 | [.config/homebrew/Brewfile](.config/homebrew/Brewfile) |
| macOS設定・Macごとの差分 | [nix/modules/darwin/](nix/modules/darwin/)、[nix/hosts/darwin/](nix/hosts/darwin/) |
| Home Managerのリンク | [nix/modules/home/](nix/modules/home/) |

Home Managerのリンクはcloneを指します。プロジェクトが指定するRuby、Node.js、Pythonの版はmiseが切り替えます。
pnpmのストアとプロジェクトごとの設定は[JavaScriptとPythonの版管理](docs/js-python-toolchain.md)を参照してください。

## リンクの復旧

Home Managerを使わずにcloneからリンクを張る場合は、`sh ./install.sh --dry-run --yes`で変更を確認し、`sh ./install.sh`を実行します。既存ファイルは確認後に`~/.dotfiles-backup/`へ退避します。

Nixを外した後のリンクの向け直しと、既存のmise・Homebrew環境からの移行は[移行手順](docs/nix-migration.md)にあります。

## Machine-private Git settings

リポジトリ固有のパスと条件付きGit設定は`~/.gitconfig.local`に置きます。`.gitconfig`がこのファイルを読み込みます。Mac固有の非公開サービスは`~/.config/dotfiles-private/darwin.nix`に置き、秘密情報はflakeに含めないでください。詳しくは[秘密情報の扱い](docs/secrets.md)を参照してください。

1PasswordによるGit署名とSSHは既定オフです。[スイッチ](docs/secrets.md#sshとgitのスイッチ)を設定し、本人が対話端末で`use-1password`を付けたコマンドで使います。

## 個別設定

- [OrcaのmacOS標準ショートカット](docs/orca-shortcuts.md)
- [Chrome拡張の設定](docs/chrome-extensions.md)
- [Macの生成物の出力先・整理とChromeメモリセーバー](docs/mac-resource-controls.md)
- [アプリ更新の手順](docs/app-updates.md)
- ログイン時に開くアプリは[ログインアプリの手順](docs/login-apps.md)を参照してください。
- Blender MCPはBlenderとMCPクライアントを閉じて`just setup-blender-mcp`を実行します。セットアップ後は`codex --profile dotfiles-blender`または`claude --mcp-config "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.dotfiles-mcp/blender.json"`で使います。既存登録の移行は`just setup-blender-mcp migrate --dry-run`で確認できます。
- Superwhisperのモードは実フォルダにコピーし、[superwhisper-modes.sh](scripts/superwhisper-modes.sh)の`push`と`pull`で同期します。非公開の語彙は`.config/superwhisper/settings.local.json`に置き、`sh scripts/superwhisper-settings.sh build`で設定を生成します。
