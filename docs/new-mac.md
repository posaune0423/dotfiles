# 新しいMacのセットアップ

空のMacを、このリポジトリの構成にするまでの手順です。以前の[mysetup](https://github.com/posaune0423/mysetup)の`setup.sh`を置き換えます。すでにmiseとHomebrewで動いているMacは、[移行手順](nix-migration.md)を使ってください。

> [!NOTE]
> この手順を空のMacで通しで試したことは、まだありません。構成のビルドはCIのmacOSで確認しています。

## 手順

1. Appleのアカウントでサインインし、App Storeを一度開きます。App Storeのアプリを入れるのに必要です。
2. システム設定でソフトウェアアップデートを済ませます。
3. [README](../README.md#setup)のMac用のコマンドを実行します。
4. [手で行うこと](manual-steps.md#mac)を済ませます。

コマンドは、次の順に入れて有効にします。もう入っているものは飛ばします。

| 入れるもの | 確かめ方 |
|---|---|
| Appleのコマンドラインツール | Appleのインストーラー。開いた画面で「インストール」を押す |
| Nix | 版とハッシュを固定。CIと同じ版 |
| Homebrew | 版とハッシュを固定し、`Homebrew.pkg`の署名者も比べる。Nixに移せないアプリとApp Storeのアプリに使う |
| このリポジトリ | コミットを固定して`~/ghq/github.com/posaune0423/dotfiles`にclone。リンクがこの場所を指すので、動かさない |
| Claude CodeとCodex | 未導入の場合は、版を固定したClaude Codeの公式バイナリと、コミットを固定したCodexの公式インストーラーを使う。固定のSHA-256が一致したものだけを実行する。導入済みのCLIはそのまま使い、ビルド前に起動を確認する。[公式版への移行と更新](nix-migration.md#4-claude-codeとcodexを公式インストールに切り替える) |

- `Unexpected files in /etc`で止まったら、表示されたファイルを`sudo mv <ファイル> <ファイル>.before-nix-darwin`で退避し、同じコマンドをもう一度実行します。
- 既存ファイルとの競合で止まったら、表示されたファイルを別の場所に退避し、同じ版のセットアップを再実行します。必要な設定はセットアップ後に取り込みます。
- 初回の有効化で上書きする設定が見つかったら、表示された値を確認し、上書きしてよければターミナルで`y`を入力します。
- Homebrewのアプリ取得が404で止まったら、`/opt/homebrew/bin/brew update`で配布先の情報を更新し、同じ版のセットアップを再実行します。
- アプリの管理を許可するか聞かれたら、ターミナルに許可します。
- `stages.seedApps`を有効にする場合は、clone先で `nix shell --inputs-from . nixpkgs#bun -c bun scripts/nix-bump.ts seeds` を実行してからビルドして切り替えます。`[fail] ... was not placed`と出たアプリは、`just update seed/<名前>`で版を上げてからやり直します([詳しく](seed-apps.md))。
- 次からは`just build`と`just apply`が使えます。

ここまでで、CLIツール、アプリ、フォント、リンク、システム設定が揃います。sudoのTouch ID、ダークモード、キーリピート、トラックパッド、Finder、Dock、スクリーンショットの形式、言語と地域、Spotlightのショートカットを切ることも含みます。

## Macごとに変えたいとき

何も足さなければ、ビルドした人のアカウントと今のマシン名をそのまま使います。違いがあるMacだけ、`nix/hosts/darwin/<名前>.nix`を1つ足します。どの項目も省けます。

```nix
{
  hostName = "<名前>"; # マシン名をこの名前にする
  homeDirectory = "/Volumes/Data/me"; # /Users/<ユーザー名>と違うときだけ
  modules = [ { system.defaults.dock.orientation = "left"; } ];
}
```

最初の1回は`git add`してから`DOTFILES_HOST=<名前> nix run '.#build'`でビルドします。`hostName`とファイル名が同じなら、次からは`just build`が自動でこのファイルを選びます。リポジトリは公開なので、アカウント名と公開したくないマシン名は書きません。ユーザー名は省くとビルドした人のものになり、マシン名は`~/.config/dotfiles-private/darwin.nix`に`dotfiles.hostName`として書けます。
