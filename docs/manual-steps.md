# 手で行うこと

起動コマンドのあとに残る作業を、OSごとにここだけにまとめます。サインイン、ライセンス、許可、鍵は、秘密を扱うか、OSがプログラムからの変更を認めていないので、自動にしません。秘密の置き場所は[秘密情報の扱い](secrets.md)にあります。

## Mac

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

## Linux

- **ログインシェル(NixOS以外)**: fishにするなら、`echo ~/.nix-profile/bin/fish | sudo tee -a /etc/shells`のあとに`chsh -s ~/.nix-profile/bin/fish`を実行します。
- **マシン名(NixOS以外)**: `sudo hostnamectl set-hostname <名前>`で決めます。
- **ロケール(NixOS以外)**: ディストリビューションのコマンドが`cannot change locale`と警告したら、`sudo locale-gen en_US.UTF-8`を実行します。
- **ファイアウォールとSSH(NixOS以外)**: ディストリビューションの方法で設定します。
- **サインイン**: `gh auth login`、Claude Code、1Passwordなどは、マシンごとに行います。
- **Claude CodeとCodex**: 使う場合は各社の公式インストーラーで`~/.local/bin`に用意します。Nixの起動コマンドはそこにある実体へ引数を渡します。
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
6. `wsl -d dotfiles`で開いたLinuxの中で、[Linux](#linux)の手順に沿って、使う場合はClaude CodeとCodexをWSL内の`~/.local/bin`に公式のLinux用インストーラーで入れます。`claude --version`と`codex --version`で起動を確認してからサインインします。必要に応じてログインシェル、`~/.gitconfig.local`、Rustも設定します。[Claude CodeのWSL手順](https://code.claude.com/docs/en/setup#install-in-wsl)・[Codexの導入手順](https://learn.chatgpt.com/docs/codex/cli#install-codex)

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
