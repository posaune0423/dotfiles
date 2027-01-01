# 手で行うこと

起動コマンドのあとに残る作業を、OSごとにここだけにまとめます。サインイン、ライセンス、許可、鍵は、秘密を扱うか、OSがプログラムからの変更を認めていないので、自動にしません。秘密の置き場所は[秘密情報の扱い](secrets.md)にあります。

## Mac

1. ログアウトして入り直します。キーリピート、アイコンの見た目、言語、Spotlightのショートカットはログイン時に読み込まれます。
2. ログインシェルをfishにするなら`chsh -s /run/current-system/sw/bin/fish`を実行します。`/nix`がマウントできないとログインシェルも動かなくなるので、心配なら標準のzshのままにします。
3. Karabiner-Elementsを開き、ドライバー拡張と入力監視を許可します。Caps LockをControlにする設定は、許可したあとに効きます。
4. RaycastやMonitorControlを開き、求められた権限を許可します。SSHの鍵を1Passwordに移すなら、[この手順](#1passwordの鍵に切り替える)に進みます。
5. `~/.gitconfig.local`と、このMacだけのサービスを書く`~/.config/dotfiles-private/darwin.nix`を、必要なら置きます。
6. `sudo brew services start tailscale`と`sudo tailscale up`で、リモート接続を用意します。
7. Rustを使うなら`rustup default stable`を実行します。
8. Vite+を使うなら、入れたあとに`vp env off`を実行します。Node.jsとパッケージマネージャーは、Nixのものが優先されます([公式の説明](https://viteplus.dev/guide/env#environment-modes))。
9. Dockに置くアプリを並べます。並びは設定に入れていないので、切り替えても消えません。
10. アプリ切り替えのショートカットを使うなら、`just app-shortcuts apply`を実行します。
11. Claude Code、Codex、HomebrewとApp Storeで入ったアプリにサインインし、必要なライセンスを有効化します。
12. 開発用フォルダをSpotlightの検索から外すなら、[検索のプライバシーを確認](#spotlightの検索のプライバシー)します。

### Spotlightの検索のプライバシー

MacのHome Managerは`dotfiles-spotlight`をインストールします。Nixの適用時やログイン時に検索設定は変わりません。[対象の宣言](../nix/modules/home/darwin/spotlight.nix)は`~/orca`、`~/ghq`、`~/Library/Application Support/orca`、`~/Library/Caches/opendive-work`の4件です。除外すると、配下のファイルはSpotlightやFinderの検索、Spotlightを使う全文検索から外れます。

システムを切り替えずに使う場合は、リポジトリのルートで`just build`を実行し、以下のコマンド名を`./result/etc/profiles/per-user/"$USER"/bin/dotfiles-spotlight`に置き換えます。

1. `mdutil -s /System/Volumes/Data`で`Indexing enabled`を確認します。コマンドはボリュームの索引設定を変更しません。
2. 通常ユーザーで`dotfiles-spotlight check`を実行します。`excluded`は登録済み、`missing`は一覧に同じパスがないことを示します。全件登録済みなら作業は完了です。
3. 不足分を追加する場合は、先に[システム設定 > Spotlight > 検索のプライバシー](https://support.apple.com/guide/mac-help/mchl1bb43b84/mac)で現在の除外一覧を記録します。`dotfiles-spotlight apply`を実行すると、存在するフォルダを1件ずつ追加し、追加のたびに既存の除外がすべて残っていることを確認します。`~/.codex/worktrees`など宣言外の項目は削除しません。
4. もう一度`dotfiles-spotlight check`を実行します。終了コードは全件登録済みなら0、不足があれば1、確認や追加に失敗したら2です。存在しないフォルダは作成せず、ほかの対象を処理します。必要なアプリの初回起動後に再実行してください。

シンボリックリンクや既存の除外と親子関係にあるフォルダは自動で追加しません。エラーになるとそこで停止します。それまでの追加分は残ります。追加後の確認に失敗して終了コード2で停止した場合、`added`と表示されなかったフォルダも登録されていることがあります。

戻す場合は「検索のプライバシー」の一覧を実行前の記録と照合します。`added`と表示された項目に加え、確認に失敗した場合はエラーに表示されたパスも調べてください。今回追加したと確認できる項目だけを取り除きます。Nixのロールバックでは除外は戻りません。

macOS 27.4では管理者権限でも設定用plistに直接アクセスできず、フォルダ内のマーカーも索引処理を止めませんでした。[mdexclude](https://github.com/mattt/mdexclude)と同じCoreServicesの非公開APIを使います。OSの更新などで利用できない場合は、上の設定画面で不足分だけを追加してください。`check`が確認するのは除外一覧への登録です。[実際の検索結果の確認方法](mac-resource-controls.md#生成物の出力先とspotlight)も参照してください。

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
5. wingetにないものを、必要なら公式サイトから入れます。Raycast、Dia、LINEが当たります。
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

## 1Passwordの鍵に切り替える

[決めたこと](secrets.md#決めたこと)に沿って、SSHの鍵とコミットの署名を1Passwordに移します。上から順に行います。古い鍵は消さないので、途中でやめても、今までどおりに使えます。1Passwordを使うときは、本人がfishかzshで対象のコマンドに`use-1password`を付けます。ボットのための準備は要りません([しくみ](secrets.md#sshとgitのスイッチ))。先に`just apply`を済ませておきます。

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
| Developer > Use the SSH Agent | オン。`~/.ssh/config`を書き換える提案は断る。`SSH_AUTH_SOCK`も変えない。どちらも、ボットまで1Passwordを待つようになるため |
| Developer > 許可の範囲 | 「Once for each app and terminal session」 |
| Developer > Integrate with 1Password CLI | オン |

- **Linux(NixOS以外)**: アプリは[公式の手順](https://support.1password.com/install-linux/)で入れます。デスクトップのあるNixOSには、もう入っています。
- **Windows**: サービスの「OpenSSH Authentication Agent」が動いていたら、今の「スタートアップの種類」と、動いていたことを控えてから、止めて無効にします。1Passwordと同じ接続先を使うためです。Windowsの中で直接動くボットが`ssh.exe`を使うなら、「Use the SSH Agent」はオンにしません。`ssh.exe`は誰が使っても1Passwordにつながるので、そのボットが止まることがあります。WSLの中のボットには影響しません。

**戻し方**: 同じ画面でオフに戻します。Windowsでは、控えておいた「スタートアップの種類」に戻し、動いていたと控えたなら、サービスを開始します。

### 3. 開発用の保管庫

1. 1Passwordで、開発用の保管庫を新しく作ります。
2. SSHエージェントが最初に見るのは、個人用の保管庫だけです。対象の`agent.toml`がすでにある場合は、変更前に上書きしない名前で退避します。元のファイルがなかった場合も控えます。そのうえで、開発用の保管庫だけを見るように次の内容を書きます。

```toml
[[ssh-keys]]
vault = "<開発用の保管庫の名前>"
```

| OS | ファイル |
|---|---|
| Mac、Linux | `~/.config/1Password/ssh/agent.toml` |
| Windows | `%LOCALAPPDATA%\1Password\config\ssh\agent.toml` |

書いたあとに、1Passwordを一度ロックして、ロックを外します。

**戻し方**: 既存の`agent.toml`を退避した場合は、退避したファイルを元の場所に戻します。今回新規に作った場合だけ`agent.toml`を削除します。その後、1Passwordを一度ロックして解除します。保管庫は、中に鍵がないことを見てから消します。

### 4. 新しい鍵

1. 開発用の保管庫で、SSHの鍵(Ed25519)を2つ作ります。1つは認証用、1つは署名用です。ファイルには書き出しません。
2. [GitHubの鍵の画面](https://github.com/settings/keys)で、認証用の公開鍵を「Authentication Key」、署名用の公開鍵を「Signing Key」として足します。古い鍵は消しません。
3. ほかのサービスやサーバーにも、認証用の公開鍵を足します。
4. 次の内容で`~/.config/dotfiles-private/1password.gitconfig.off`を作ります。最後が`.off`の間は、まだ使われません。

```gitconfig
[user]
	signingKey = key::<署名用の公開鍵。ssh-ed25519から始まる1行>
```

署名をせず、接続だけに使うなら、中身を空にします。

**戻し方**: 足した公開鍵をGitHubなどから外し、`.off`のファイルを消します。

### 5. 切り替える前に試す

接続を試します。新しい認証用の公開鍵だけを一時ファイルに保存し、そのパスを指定します。次のコマンドはSSH設定を読まず、指定した鍵の公開鍵認証に絞ります。

```bash
env SSH_AUTH_SOCK="$(~/.config/git/1password/agent-ready.sh socket)" ssh -F none -o IdentitiesOnly=yes -o PreferredAuthentications=publickey -i /path/to/authentication-key.pub -vT git@github.com
```

WSLでは、同じ公開鍵をWindows側の一時ファイルに保存し、Windows形式のパスを指定します。

```bash
ssh.exe -F none -o IdentitiesOnly=yes -o PreferredAuthentications=publickey -i 'C:\path\to\authentication-key.pub' -vT git@github.com
```

`Server accepts key`に出るSHA256指紋が`ssh-keygen -lf <公開鍵のファイル>`で表示した指紋と一致し、その後にGitHubの挨拶が出ることを確認します。確認が済んだら、一時ファイルを削除できます。

署名は、次の手順でスイッチを入れてから試します。

**戻し方**: 何も切り替えていないので、要りません。

### 6. スイッチを入れる

```bash
mv ~/.config/dotfiles-private/1password.gitconfig.off ~/.config/dotfiles-private/1password.gitconfig
```

fishかzshを開き、使い捨てのリポジトリで署名を試します。最後のコマンドの出力に`BEGIN SSH SIGNATURE`があれば成功です。

```bash
git init /tmp/sign-test
use-1password git -C /tmp/sign-test commit --allow-empty -m test
git -C /tmp/sign-test cat-file commit HEAD
```

- **`~/.ssh/config`に`IdentityFile`や`IdentityAgent`を書いた接続先**: その指定が優先されます。認証用の公開鍵をファイルに保存して選ぶには、`use-1password ssh -i <そのファイル> <接続先>`を使います。`~/.ssh/config`は変えません。ボットも読むためです。

いつものリポジトリで`use-1password git fetch`と`use-1password git commit`を試します。`use-1password git push`でpushしたコミットに、GitHubで「Verified」と出ることを確かめます。そのあと1Passwordをロックし、ボットのコミットとpushが今までどおりに動くことを見ます。

**戻し方**: 名前を`.off`に戻します。次のコマンドから、今までの動きに戻ります。

```bash
mv ~/.config/dotfiles-private/1password.gitconfig ~/.config/dotfiles-private/1password.gitconfig.off
```

### 7. 古い鍵を片付ける

`~/.ssh`の古い鍵と`gh`のログインは、ボットなどのバックグラウンドの作業が使うので、残します。消すと、ボットのfetchとpushが止まります。残る危険と、範囲の狭い鍵に替える方法は[秘密情報の扱い](secrets.md#バックグラウンド用に残す鍵)にあります。

外せるのは、どのPCのどの作業も使っていない鍵だけです。GitHubの鍵の画面に出る、最後に使った日を見ます。先に秘密鍵のファイルを別のフォルダーに移して数日使い、止まるものがないことを確かめてから、登録を外します。

**戻し方**: ファイルを元の場所に戻し、同じ公開鍵を登録し直します。

### ボットと1Password

- ボットは既存の署名設定で動きます。その設定で署名しないボットのコミットは、署名必須のブランチには入れられません。
- 自分で1回だけ署名を省くときは、`git commit --no-gpg-sign`を使います。
- ボットに1Passwordの値が要るときは、`op`を許可せず、[専用のサービスアカウント](secrets.md#決めたこと)を使います。
