# 手で行うこと

起動コマンドのあとに残る作業を、OSごとにここだけにまとめます。サインイン、ライセンス、許可、鍵は、秘密を扱うか、OSがプログラムからの変更を認めていないので、自動にしません。秘密の置き場所は[秘密情報の扱い](secrets.md)にあります。

## Mac

1. ログアウトして入り直します。キーリピート、アイコンの見た目、言語、Spotlightのショートカットはログイン時に読み込まれます。
2. ログインシェルをfishにするなら`chsh -s /run/current-system/sw/bin/fish`を実行します。`/nix`がマウントできないとログインシェルも動かなくなるので、心配なら標準のzshのままにします。
3. Karabiner-Elementsを開き、ドライバー拡張と入力監視を許可します。Caps LockをControlにする設定は、許可したあとに効きます。
4. Raycast、Superwhisper、MonitorControlなどを開き、求められた権限を許可します。SSHの鍵を1Passwordに移すなら、[この手順](#1passwordの鍵に切り替える)に進みます。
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

## Linux

- **ログインシェル(NixOS以外)**: fishにするなら、`echo ~/.nix-profile/bin/fish | sudo tee -a /etc/shells`のあとに`chsh -s ~/.nix-profile/bin/fish`を実行します。
- **マシン名(NixOS以外)**: `sudo hostnamectl set-hostname <名前>`で決めます。
- **ロケール(NixOS以外)**: ディストリビューションのコマンドが`cannot change locale`と警告したら、`sudo locale-gen en_US.UTF-8`を実行します。
- **ファイアウォールとSSH(NixOS以外)**: ディストリビューションの方法で設定します。
- **サインイン**: `gh auth login`、Claude Code、1Passwordなどは、マシンごとに行います。
- **`~/.gitconfig.local`**: 必要なら置きます。
- **Rust**: 使うなら`rustup default stable`を実行します。
- **GUIのアプリとフォント**: ディストリビューションの方法で入れます。

NixOSの最初のパスワードは、[インストールの途中](new-linux.md#nixos)で決めます。

## Windows

1. サインアウトして入り直します。キーリピートと自動ロックは、サインインのときに読み込まれます。Caps LockをControlにする設定は、再起動のあとに効きます。
2. 1Password、Chrome、Slackなど、アプリごとにサインインします。
3. TailscaleとNordVPNを開き、サインインして、ドライバーやVPNの追加を許可します。
4. Logi Options+を公式サイトから入れ、マウスとキーボードの割り当てを決めます。配布元のURLに版がなく、wingetのハッシュとすぐに合わなくなるので、自動では入れません。
5. wingetにないものを、必要なら公式サイトから入れます。Raycast、Superwhisper、Dia、LINEが当たります。
6. `wsl -d dotfiles`で開いたLinuxの中で、下の[Linux](#linux)のうち、ログインシェル、サインイン、`~/.gitconfig.local`、Rustを行います。

### 設定の画面で行うこと

| 設定 | 場所 | 値 |
|---|---|---|
| Windowsのライセンス | システム > ライセンス認証 | 認証済み |
| ディスクの暗号化 | プライバシーとセキュリティ > デバイスの暗号化(ProではBitLocker) | オン。回復キーはそのPCの外に保管する |
| 指紋か顔でのサインイン | アカウント > サインイン オプション | 登録する |
| 既定のブラウザ | アプリ > 既定のアプリ | 使うブラウザ。Windowsはプログラムからの変更を認めない |
| 日本語入力 | 時刻と言語 > 言語と地域 | 好みに合わせる |
| 仮想化 | PCのUEFIの画面 | オン。オフのままだとWSLが入らない |
| 通知 | システム > 通知 | 好みに合わせる |

### コマンドが途中で聞くこと

- 管理者の確認。WSLを入れるときと、アプリと設定を入れるときに出ます。
- 再起動。WSLを初めて入れるPCだけです。サインインし直すと、続きが自動で始まります。

## 1Passwordの鍵に切り替える

[決めたこと](secrets.md#決めたこと)に沿って、SSHの鍵とコミットの署名を1Passwordに移します。上から順に行います。古い鍵は最後まで残すので、途中でやめても、今までどおりに使えます。先に`just apply`を済ませておきます。

> [!IMPORTANT]
> AIエージェントが動くターミナルでは、`op`の許可を求められても許可しません。`op`は、エージェントを動かしていない別のターミナルで使います。

### 1. 入れなくなったときの備え

1. 1PasswordのEmergency Kitを印刷し、パスワードを書いて、PCとは別の場所に置きます。
2. GitHubの2段階認証の回復コードを、同じように紙で残します。

**戻し方**: 何も変えていないので、要りません。

### 2. 1Passwordの設定

アプリの「Settings」で、次のように変えます。

| 場所 | 値 |
|---|---|
| General | 「Keep 1Password in the menu bar」と「Start at login」をオン |
| Developer > Use the SSH Agent | オン。`~/.ssh/config`を書き換える提案は断る |
| Developer > 許可の範囲 | 「Once for each app and terminal session」 |
| Developer > Integrate with 1Password CLI | オン |

- **Linux(NixOS以外)**: アプリは[公式の手順](https://support.1password.com/install-linux/)で入れます。デスクトップのあるNixOSには、もう入っています。
- **Windows**: サービスの「OpenSSH Authentication Agent」が動いていたら、今の「スタートアップの種類」と、動いていたことを控えてから、止めて無効にします。1Passwordと同じ接続先を使うためです。

**戻し方**: 同じ画面でオフに戻します。Windowsでは、控えておいた「スタートアップの種類」に戻し、動いていたと控えたなら、サービスを開始します。

### 3. 開発用の保管庫

1. 1Passwordで、開発用の保管庫を新しく作ります。
2. SSHエージェントが最初に見るのは、個人用の保管庫だけです。次のファイルを作り、開発用の保管庫だけを見るようにします。

```toml
[[ssh-keys]]
vault = "<開発用の保管庫の名前>"
```

| OS | ファイル |
|---|---|
| Mac、Linux | `~/.config/1Password/ssh/agent.toml` |
| Windows | `%LOCALAPPDATA%\1Password\config\ssh\agent.toml` |

書いたあとに、1Passwordを一度ロックして、ロックを外します。

**戻し方**: `agent.toml`を消します。保管庫は、中に鍵がないことを見てから消します。

### 4. 新しい鍵

1. 開発用の保管庫で、SSHの鍵(Ed25519)を2つ作ります。1つは認証用、1つは署名用です。ファイルには書き出しません。
2. [GitHubの鍵の画面](https://github.com/settings/keys)で、認証用の公開鍵を「Authentication Key」、署名用の公開鍵を「Signing Key」として足します。古い鍵は消しません。
3. ほかのサービスやサーバーにも、認証用の公開鍵を足します。
4. 次の内容で`~/.config/dotfiles-private/1password.gitconfig.off`を作ります。最後が`.off`の間は、まだ使われません。

```gitconfig
[include]
	path = ~/.config/git/1password/config
[user]
	signingKey = key::<署名用の公開鍵。ssh-ed25519から始まる1行>
```

WSLの中では、`path`の最後を`config-wsl`にします。

**戻し方**: 足した公開鍵をGitHubなどから外し、`.off`のファイルを消します。

### 5. 切り替える前に試す

接続を試します。1Passwordの鍵だけを使うので、GitHubの挨拶が出れば、新しい鍵で入れています。

```bash
env SSH_AUTH_SOCK="$(~/.config/git/1password/agent-ready.sh socket)" ssh -F /dev/null -o IdentityFile=none -T git@github.com
```

WSLの中では、代わりに`ssh.exe -T git@github.com`を実行します。

次に、使い捨てのリポジトリで署名を試します。最後のコマンドの出力に`BEGIN SSH SIGNATURE`があれば成功です。

```bash
git init /tmp/sign-test
git -C /tmp/sign-test -c include.path="$HOME/.config/dotfiles-private/1password.gitconfig.off" commit --allow-empty -m test
git -C /tmp/sign-test cat-file commit HEAD
```

**戻し方**: 何も切り替えていないので、`/tmp/sign-test`を消すだけです。

### 6. スイッチを入れる

先に[バックグラウンドのGit](#バックグラウンドのgitとgh)を読み、ボットの環境に設定を足してから、名前を変えます。

```bash
mv ~/.config/dotfiles-private/1password.gitconfig.off ~/.config/dotfiles-private/1password.gitconfig
```

- **NixOS以外のLinux(WSLを除く)**: `~/.config/git/1password/ssh-linux.conf`の中身を、`~/.ssh/config`の最後に書き足します。Mac、NixOS、WSLでは要りません。
- **`~/.ssh/config`に鍵を指定している接続先**: その指定が優先されます。新しい鍵を使うには、認証用の公開鍵をファイルに保存し、`IdentityFile`でそのファイルを指定します。

いつものリポジトリで`git fetch`とコミットを1回ずつ行い、pushしたコミットに、GitHubで「Verified」と出ることを確かめます。

**戻し方**: 名前を`.off`に戻します。次のコマンドから、今までの動きに戻ります。

```bash
mv ~/.config/dotfiles-private/1password.gitconfig ~/.config/dotfiles-private/1password.gitconfig.off
```

### 7. 古い鍵をやめる

スイッチを入れて1週間ほど使い、すべてのPCとボットが動いていることを見てから行います。

1. 古い鍵を使っているものが残っていないかを調べます。GitHubの鍵の画面には、鍵ごとに最後に使った日が出ます。`~/.ssh/config`の`IdentityFile`と、サーバーの`~/.ssh/authorized_keys`も見ます。
2. 古い秘密鍵のファイルを、別のフォルダーに移します。数日使い、止まるものがないことを確かめます。
3. GitHubと、ほかのサービスやサーバーから、古い公開鍵を外します。
4. 古い秘密鍵のファイルを消します。バックアップに残っていても、3のあとなら使えません。

**戻し方**: 2までは、ファイルを元の場所に戻します。3のあとは、同じ公開鍵を登録し直します。4のあとは戻せません。

### バックグラウンドのGitとgh

ボットやワーカーは、画面の前に人がいないときにも、GitとghをMacで使います。スイッチを入れたあとに1Passwordがロックされていると、次のようになります。

| すること | ロック中 |
|---|---|
| `gh`、HTTPSのfetchとpush | 動く。`gh`のトークンを使うため |
| `git@github.com:`のfetchとpush | 古い鍵がある間は動くことがある。古い鍵をやめたあとは止まる |
| `git commit`、`git rebase`など、コミットを作るもの | 止まる。署名できないため |

ロックされていなくても、新しいターミナルやアプリからの初めての利用では、許可の画面が出ます。人が押すまで待つことがあり、待つ長さは確かめていません。

避けるには、ボットを起動する環境に次の変数を入れます。そのボットだけが、署名をせず、GitHubにHTTPSでつなぐようになります。

```bash
GIT_CONFIG_COUNT=2
GIT_CONFIG_KEY_0=commit.gpgSign
GIT_CONFIG_VALUE_0=false
GIT_CONFIG_KEY_1=url.https://github.com/.insteadOf
GIT_CONFIG_VALUE_1=git@github.com:
```

- 署名を必須にしたブランチには、ボットのコミットを入れられなくなります。
- 自分で1回だけ署名を省くときは、`git -c commit.gpgSign=false commit`を使います。
- ボットに1Passwordの値が要るときは、`op`を許可せず、[専用のサービスアカウント](secrets.md#決めたこと)を使います。
