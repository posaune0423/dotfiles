# 新しいMacのセットアップ

空のMacを、このリポジトリの構成にするまでの手順です。以前の[mysetup](https://github.com/posaune0423/mysetup)の`setup.sh`を置き換えます。すでにmiseとHomebrewで動いているMacは、[移行手順](nix-migration.md)を使ってください。

> [!NOTE]
> この手順を空のMacで通しで試したことは、まだありません。構成のビルドはCIのmacOSで確認しています。

## 1. 準備

1. Appleのアカウントでサインインし、App Storeを一度開きます。App Storeのアプリを入れるのに必要です。
2. システム設定でソフトウェアアップデートを済ませます。
3. `xcode-select --install`で、Gitを含むコマンドラインツールを入れます。

## 2. Nixを入れる

公式インストーラーの版とハッシュを固定して使います。CIと同じ版です。

```sh
curl -fsSL https://releases.nixos.org/nix/nix-2.34.6/install -o /tmp/install-nix
echo "bf6d12da4aeaae38ab509dc736df648597bcdee051046ea76d3d53d5b18fa54a  /tmp/install-nix" | shasum -a 256 -c -
sh /tmp/install-nix --daemon
```

終わったら新しいターミナルを開きます。

## 3. Homebrewを入れる

残りのアプリとApp Storeのアプリに使います。[Homebrewのリリース](https://github.com/Homebrew/brew/releases/latest)から署名付きの`Homebrew.pkg`をダウンロードし、署名を確かめて開きます。

```sh
pkgutil --check-signature ~/Downloads/Homebrew.pkg
```

## 4. ビルドして有効にする

```sh
git clone --recurse-submodules https://github.com/posaune0423/dotfiles.git ~/ghq/github.com/posaune0423/dotfiles
cd ~/ghq/github.com/posaune0423/dotfiles
export NIX_CONFIG="experimental-features = nix-command flakes"
sh scripts/agent-clis.sh --install
sh scripts/agent-clis.sh --check
nix shell --inputs-from . nixpkgs#bun -c bun scripts/nix-bump.ts seeds   # stages.seedAppsを有効にしている場合だけ
nix run '.#build'
nix run '.#apply'
```

- cloneの場所は変えないでください。リンクがこの場所を指します。
- `Unexpected files in /etc`で止まったら、表示されたファイルを`sudo mv <ファイル> <ファイル>.before-nix-darwin`で退避し、もう一度`nix run '.#apply'`を実行します。
- アプリの管理を許可するか聞かれたら、ターミナルに許可します。
- `stages.seedApps`を有効にしていて`[fail] ... was not placed`と出たアプリは、`just update seed/<名前>`で版を上げてから、もう一度ビルドして切り替えます([詳しく](seed-apps.md))。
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

## 5. 手で行うこと

Nixではできないことは、ここだけにまとめます。

1. ログアウトして入り直します。キーリピート、アイコンの見た目、言語、Spotlightのショートカットはログイン時に読み込まれます。
2. ログインシェルをfishにするなら`chsh -s /run/current-system/sw/bin/fish`を実行します。`/nix`がマウントできないとログインシェルも動かなくなるので、心配なら標準のzshのままにします。
3. Karabiner-Elementsを開き、ドライバー拡張と入力監視を許可します。Caps LockをControlにする設定は、許可したあとに効きます。
4. Raycast、Superwhisper、MonitorControlなどを開き、求められた権限を許可します。
5. `~/.gitconfig.local`と、このMacだけのサービスを書く`~/.config/dotfiles-private/darwin.nix`を、必要なら置きます。
6. `sudo brew services start tailscale`と`sudo tailscale up`で、リモート接続を用意します。
7. Rustを使うなら`rustup default stable`を実行します。
8. Vite+を使うなら、入れたあとに`vp env off`を実行します。Node.jsとパッケージマネージャーは、Nixのものが優先されます([公式の説明](https://viteplus.dev/guide/env#environment-modes))。
9. Dockに置くアプリを並べます。並びは設定に入れていないので、切り替えても消えません。
10. アプリ切り替えのショートカットを使うなら、`just app-shortcuts apply`を実行します。

### システム設定の画面で行うこと

macOSがプログラムからの変更を認めていないか、確実に変える方法がないものです。

| 設定 | 場所 | 値 |
|---|---|---|
| 入力ソース | キーボード > テキスト入力 > 入力ソースの「編集」 | ABCとazooKey。それ以外は外す |
| 既定のブラウザ | デスクトップとDock > デフォルトのWebブラウザ | Dia |
| 既定のメールアプリ | 「メール」アプリの設定 > 一般 > デフォルトのメールソフト | Spark Desktop |
| Siri | Siri > Siriに頼む | オン。確認の画面が出るので、画面で進める |
| 画面ロック | ロック画面 > スクリーンセーバの開始後またはディスプレイがオフになったあとにパスワードを要求 | すぐに |
| ディスクの暗号化 | プライバシーとセキュリティ > FileVault | オン |
| Touch ID | Touch IDとパスコード | 指紋を登録する。sudoでも使う |
| SSHで入るMacだけ | 一般 > 共有 > リモートログイン | オン。使わないMacではオフのまま |
| 通知 | 通知 > アプリごと | 好みに合わせる |

ユーザ辞書の置き換えは、個人のメールアドレスを含むのでリポジトリに入れません。iCloudで同期されます。

Rosettaは入れません。今のMacでも動いておらず、Intel用のコマンドは実行できません。必要になったら`softwareupdate --install-rosetta`で入れます。

### ファイアウォールを有効にしたあとに試すこと

切り替えると、macOSのファイアウォールが有効になります。署名のあるアプリはこれまでどおり接続を受けられます。署名のない開発サーバーなどは、ほかの機器からつないだときに許可を聞かれるか、止められます。同じMacの中の接続は変わりません。最初の切り替えのあとに、1回だけ試します。

1. スマートフォンのブラウザから、Macで動かした開発サーバーを開く。聞かれたら許可します。
2. AirDropで受け取る。
3. 画面共有を使っているなら、別の機器からつなぐ。
4. SSHを使っているなら、別の機器からつなぐ。

止められたら、システム設定の「ネットワーク > ファイアウォール > オプション」で、そのアプリを許可します。
