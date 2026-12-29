# 新しいLinuxのセットアップ

x86_64とaarch64で使えます。NixOSではシステム全体を、それ以外のディストリビューションではホームだけを、このリポジトリの構成にします。Macは[新しいMacのセットアップ](new-mac.md)を使ってください。

## 揃うもの

| | NixOS以外 | NixOS |
|---|---|---|
| CLIツールとfish、zsh | `~/.nix-profile/bin` | `/run/current-system/sw/bin` |
| dotfileのリンク | 揃う | 揃う |
| ユーザー、マシン名、ログインシェル | 手で行う | 揃う。ログインシェルはfish |
| ファイアウォール | ディストリビューションのまま | 有効 |
| SSHの受け付け | ディストリビューションのまま | 無効。有効にしても鍵だけで、パスワードとrootでは入れない |
| GUIのアプリとフォント | 入らない | 入らない |

ツールの一覧は`nix/tools.nix`で、Macと同じです。Linuxで動かないものは、パッケージの情報から自動で外れます。今は`mas`、`memo`、`remindctl`、`screenresolution`の4つです。理由は`nix/linux-tools.nix`にあり、外れるツールが増えると`just check`が失敗します。

## NixOS以外

`curl`がある環境で、`sudo`でパッケージを入れられるユーザーを使います。curlを備えない最小Linuxイメージは対象外です。

[README](../README.md#setup)のLinux用のコマンドを実行し、[手で行うこと](manual-steps.md#linux)を済ませます。

コマンドは、`curl`、`git`、`xz`のうち足りないものをディストリビューションの方法で入れ、版とハッシュを固定したNixを入れ、コミットを固定してcloneし、ビルドして有効にします。もう入っているものは飛ばします。sudoを使うのは、パッケージとNixを入れるときだけです。systemdがないコンテナでは、Nixをデーモンなしで入れます。

リンクを置く場所に別のファイルがあると、何も変えずに止まり、そのパスを表示します。中身を移してからもう一度実行します。cloneの場所は変えないでください。リンクがこの場所を指します。

## マシンごとに変えたいとき

何も足さなければ、ビルドした人のアカウントとプロセッサをそのまま使います。違いがあるマシンだけ、`nix/hosts/linux/<名前>.nix`を1つ足して`git add`します。どの項目も省けます。

```nix
{
  hostName = "<名前>";
  homeDirectory = "/data/me"; # /home/<ユーザー名>と違うときだけ
  # このマシンだけのHome Managerの設定
  home = [ ({ pkgs, ... }: { home.packages = [ pkgs.htop ]; }) ];
}
```

ファイル名がマシン名(`uname -n`)と同じなら、自動で選ばれます。違う名前を使うときは`DOTFILES_HOST=<名前>`を付けます。リポジトリは公開なので、アカウント名と公開したくないマシン名は書きません。そのマシンだけの非公開の設定は、`~/.config/dotfiles-private/home.nix`(NixOSでは`nixos.nix`)に書きます。

## NixOS

> [!NOTE]
> 実際のディスクへのインストールは、まだ試していません。ビルドと、仮想マシンでの起動はCIで確認しています。

`nixos`のあるファイルが、NixOSのマシンになります。ディスクとハードウェアの設定はこのファイルに置きます。書き方は`nix/hosts/linux/example-nixos.nix`にあります。

1. NixOSのインストーラーで起動し、[公式の手順](https://nixos.org/manual/nixos/stable/#sec-installation-manual-partitioning)でディスクを分けて`/mnt`にマウントします。
2. cloneして、`nixos-generate-config --root /mnt --show-hardware-config`の内容を`nix/hosts/linux/<名前>.nix`の`nixos`に移し、`git add`します。公開したくない値が混ざっていないか確かめます。
3. `sudo env USER=<ユーザー名> nixos-install --impure --flake '.#<名前>'`を実行します。ユーザー名はここで渡すので、リポジトリに書かずに済みます。最後にrootのパスワードを聞かれます。
4. 再起動の前に、`sudo nixos-enter --root /mnt -c 'passwd <ユーザー名>'`で自分のパスワードを決めます。初期パスワードはないので、忘れると自分のアカウントで入れません。
5. 再起動して入り、上の3と同じ場所にcloneします。リンクはここで初めてつながります。

SSHで入るマシンだけ、`nixos`に`services.openssh.enable = true;`と、自分の公開鍵の`users.users.<ユーザー名>.openssh.authorizedKeys.keys`を足します。

## 毎日使うコマンド

Macと同じです。

| コマンド | Linuxでの動き |
|---|---|
| `just check` | 整形、lint、flakeの検査、テスト。Macの構成は検査しない |
| `just build` | NixOSではシステム、それ以外ではホームをビルドして、ツールとリンクを確かめる |
| `just apply` | 有効にする。NixOSだけsudoのパスワードを聞く |
| `just rollback` | 1つ前の世代に戻す |
| `just check-drift` | 有効な世代、マシン名、clone、npm・mise・cargo・uvで入れたツールを見る。システム設定、Homebrew、アプリの比較はMacだけ |
