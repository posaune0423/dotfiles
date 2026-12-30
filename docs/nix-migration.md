# mise・Homebrew・NixをNixにまとめる移行手順

CLIツール、Macアプリ、フォント、dotfileのリンク、macOSの設定、ネットワーク設定、ログイン時に動くサービスを、`flake.nix`と`flake.lock`だけで決まる状態にします。Homebrewには、Nixに移せない理由があるcask、App Storeのアプリ、`tailscale`だけを残します。空のMacから始めるときは[新しいMacのセットアップ](new-mac.md)を使ってください。

> [!IMPORTANT]
> このブランチは、手順1と2が終わるまで`main`にマージしたりpullしたりしないでください。`~/.config/mise`などはcloneへのリンクなので、pullした時点でmiseのグローバルツールの宣言が消えます。

## 仕組み

| 対象 | 宣言する場所 |
|---|---|
| CLIツール | `nix/tools.nix`。Claude CodeとCodexの実体は[公式インストール](#4-claude-codeとcodexを公式インストールに切り替える) |
| nixpkgsに無いツールとアプリ、当日中に更新したいツール | `nix/packages/` |
| Macアプリとフォント | `nix/apps.nix` |
| Macごとの違い | `nix/hosts/darwin/`(1台1ファイル) |
| dotfileのリンク | `nix/modules/home/programs/`と、macOSだけのものは`nix/modules/home/darwin/`(1プログラム1ファイル) |
| システム設定 | `nix/modules/darwin/defaults.nix`。キーリピートとRaycastは`.config/macos/defaults.conf`と`.config/raycast/defaults.conf` |
| ネットワーク設定 | `.config/macos/network/`(flakeが読む) |
| サービス | `nix/modules/darwin/` |
| ログイン時に開くアプリ | `nix/login-apps.nix`([手順](login-apps.md)) |
| 残りのcaskとApp Store | `.config/homebrew/Brewfile`(flakeが読む。残す理由も書いてある) |
| flakeの入り口、検査、`nix run`のコマンド | `nix/flake/` |

構成は[ryoppippi/dotfiles](https://github.com/ryoppippi/dotfiles)のflake-partsとモジュールの分け方を、CIでrunner用の構成をビルドする方法は[shunkakinoki/dotfiles](https://github.com/shunkakinoki/dotfiles)を参考にしました。ファイルは写していません。

- スクリプトやサービスからは`/run/current-system/sw/bin/<ツール>`を使います。版が変わってもパスは変わりません。
- `/Applications/Nix Apps`のアプリは読み取り専用で、アプリ自身の自動更新は効きません。版は`flake.lock`で動きます。
- アプリのコピーだけは、nix-darwinの処理を`nix/modules/darwin/copy-apps.sh`に置き換えています。nix-darwinはNix storeの日時(1970年)のままコピーするので、macOSが更新に気付かず、署名が正しいアプリの起動を拒むことがあります([nix-darwin#1842](https://github.com/nix-darwin/nix-darwin/issues/1842))。置き換えた処理はコピーした時刻を付け、1970年のまま残っているファイルも直します。中身が同じファイルはコピーし直しません。[nix-darwin#1964](https://github.com/nix-darwin/nix-darwin/pull/1964)が`flake.lock`に入ると、ビルドが止まって削除を促します。
- リンク先はNix storeではなくcloneです。Neovim、Karabiner、VS Codeなどが自分の設定ファイルを書き換えるためです。
- アプリがリンクを実ファイルに置き換えていると、次の`just apply`は何も変えずに止まり、そのパスを表示します。内容をcloneの同じファイルに写し、実ファイルをどけてから、もう一度実行してください。
- システム設定(37項目)とRaycastの設定(9項目)は、`just apply`のたびに宣言の値に戻ります。画面で変えた値を残すには、`nix/modules/darwin/defaults.nix`か`.conf`にも書いてください。
- ZshとFishのPATHと`EDITOR`はユーザー設定が用意します。nix-darwinのzshとbashの設定は無効です。有効にすると、親プロセスから受け継いだPATHが消えます。
- ログインBashは`~/.bash_profile`で、miseのshim、guard、Nixの順にPATHの先頭へ移します。ZshとBashはこの順番を`.config/mise/path.sh`で共有します。
- macOSのアカウント名と、公開できないサービスはリポジトリに置きません。`just build`が`--impure`でアカウント名を読み、`~/.config/dotfiles-private/darwin.nix`があれば取り込みます。
- 秘密情報はflakeに書きません。Nix storeはこのMacの全ユーザーが読めます。

### miseのshimをPATHの先頭に残す理由

miseは、プロジェクトごとにRuby、Node.js、Pythonの版を切り替える役として残します。miseのshimは、プロジェクトに指定があればその版を使い、無ければPATHの後ろにあるNixのツールを実行します。

- 指定として読むファイルは、`.ruby-version`、`.node-version`、`.nvmrc`、`.python-version`、`.tool-versions`、`mise.toml`です。親フォルダのものも効きます。
- 指定した版が無ければ、最初に使ったときにmiseが入れます。
- 入れられないときはエラーで止まります。mise自体は、`3.3`のような指定で版の一覧を取れないと、警告だけ出してNixの版を実行します。shimとNixの間に置いた`.config/mise/guard`が、それを止めます。
- `mise`が2つあるMacでも同じです(例: 公式のインストーラーが`~/.local/bin/mise`に置いたもの)。guardは、PATHの順番に関係なくNixの`mise`を使います。
- mise自体と、プロジェクトが指定している`~/.local/share/mise/installs`の版は、移行が終わっても消しません。
- mise本体は、開発元のリリースのバイナリです(`nix/packages/releases.json`)。nixpkgsのmiseは署名の確認に必要なTLS 1.3を使えず、入っていないRubyを入れられません。`just update mise`は、GitHubの証明でmiseのリリース用ワークフローが作ったファイルだと確かめてから版を上げます。`gh`のログインが要ります。

shimが後ろのツールを見つけるには、PATHに`/run/current-system/sw/bin`が必要です。PATHを自分で組み立てるスクリプトは手順2で直します。

## 更新のしかた

| やりたいこと | コマンド |
|---|---|
| flakeの入力と、`nix/packages`のツールとアプリをすべて更新 | `just update` |
| flakeの入力を1つ更新 | `just update nixpkgs` |
| `nix/packages`で新しい版が出ているものを見る | `just update outdated` |
| `nix/packages`のツールやアプリを1つ更新(ツールは公開から3日、アプリは6時間以上たった版) | `just update wrangler` |
| 当日中のセキュリティ修正を入れる | `just update wrangler --now` |
| 版を指定する、古い版に戻す | `just update wrangler --version 4.177.0` |
| ビルドして差分を見て、ツールの起動、アプリの署名、シェル、リンクを確かめる | `just build` |
| 有効にする(`just build`の確認に通っていないと止まる) | `just apply` |
| 1つ前に戻す | `just rollback` |

既存のmacOS世代から切り替える前に、[起動ジョブの移行と復旧](nix-activation-recovery.md)を確認してください。

`nix/packages`のものは、ツールも11個のアプリも(うち6個は定義だけで、入れるのはまだHomebrew)すべて`just update`で上がり、nixpkgsの更新を待ちません。自動では上がらないので、`just update outdated`を定期的に見てください。今より低い版は、`--version`で指定したときだけ選びます。`--version`でも、依存パッケージには公開から3日のルールが効きます。npmのツールは、依存パッケージを1回でまとめて取得します。1つずつ`package-lock.json`のハッシュで確かめ、まとまり全体のハッシュ(`tarballs.json`、システムごと)も固定します。インストールスクリプトは実行しません。

Claude CodeとCodexの更新は[各社の仕組み](#4-claude-codeとcodexを公式インストールに切り替える)を使います。

`npm install -g`はNix storeに書き込めないため失敗します。ツールは`nix/tools.nix`か`nix/packages`に足してください。

### Cursor

Cursor設定の保存先を`.vscode/`から`.config/cursor/`へ移しました。移行前のHome Manager世代を使っている場合はCursorを閉じ、dotfilesのcloneで次のコマンドを実行してください。

```sh
git pull --ff-only && bun --no-env-file --no-install scripts/prepare-cursor-links.ts
```

pull直後は旧世代のリンク先が一時的に消えます。コマンドは新しい設定を指すローカルの互換リンク2本を作り、旧世代からも同じ設定を読めるようにします。既存のファイルや別のリンクと競合した場合は、変更せずに停止します。`--dry-run`で作成先を確認できます。すでにpullした場合も同じcloneでBunコマンドを単独で実行できます。

続けて`just build`と`just apply`を実行すると、新世代は`.config/cursor/`を直接参照します。`just rollback`は移行前の世代が行き先の場合に互換リンクを準備してから切り替えます。旧世代が参照するcloneと現在地が異なる場合は、表示されたcloneへ移動して再実行してください。復旧によりCursorに直接リンクを作った場合は、先に`just build`と`just apply`で現在の世代のHome Managerリンクに戻してください。

移行前の世代が管理していた`Code/User`などにファイルや別のリンクがある場合、`just rollback`はprofileを切り替える前に停止します。競合したファイルを残したまま、旧世代に戻る必要があるか確認してください。

### 入手元の選び方

1. nixpkgs。公式のバイナリキャッシュ`cache.nixos.org`が使えます。
2. Macアプリでnixpkgsに無いもの、nixpkgs版では開発元の署名が残らないもの、古くてデータで困るものは、`nix/packages/apps.json`。版、開発元のURL、SHA-256、署名者(AppleのチームID)を固定します。
3. ツールで更新が遅いもの、無いものは`nix/packages`。
4. 残りはHomebrew。

`apps.json`の版、URL、SHA-256は、`just update`がHomebrewの公式APIから取ります。チームIDは、このMacに入っているアプリから読んで手で書いたもので、更新しても変わりません。ビルドでは、署名が壊れていないこと、Appleが発行した証明書であること、チームIDが一致することを確かめ、違えば失敗します。[brew-nix](https://github.com/BatteredBunny/brew-nix)を入力にする方法もありますが、個人のリポジトリが取得先を決めることになるので使いません。ダウンロードしたファイルの展開方法だけは同じものを使い(MIT)、ライセンスを`nix/packages/apps.LICENSE`に置いています。

[nix-homebrew](https://github.com/zhaofengli/nix-homebrew)も使いません。Homebrew自体の版を固定できますが、今のMacでは既存のHomebrewのリポジトリを消して置き換えます。固定される版(7.0.15)は今の7.0.21より古く、caskが新しい書き方を使うと読めなくなる可能性があります。

## 切り替え手順

どの手順も、終わったら確認してから次へ進みます。手順5から8は互いに独立しています。

### 移行済みのMacで既存のBashログイン設定を退避する

Home Managerは既存の`~/.bash_profile`が通常ファイルなら切り替えを止めます。変更を取り込む前に、リンク先のcloneで`git status --short --branch`を確認してください。未コミットの変更を整理してから、以下を実行します。`~/.bashrc`と`~/.profile`は引き続き別の起動経路で使えます。

```sh
cd "$HOME/ghq/github.com/posaune0423/dotfiles" &&
git pull --ff-only origin main && just build && sh -ec '
  profile="$HOME/.bash_profile"
  test -f "$profile" && test ! -L "$profile" || exit 1
  backup=$(mktemp -d "$HOME/.dotfiles-bash-backup.XXXXXX")
  mv "$profile" "$backup/.bash_profile"
  printf "Backup: %s\n" "$backup/.bash_profile"
' && just apply && bash -lc 'command -v ruby python3 node mise'
```

起動時に警告が出ず、Ruby、Python、Node.jsの3つがmiseのshimを指し、mise自体は`/run/current-system/sw/bin/mise`を指すことを確認します。元に戻すときは`just rollback`の後に`~/.bash_profile`が空いていることを確認し、表示された退避ファイルを`~/.bash_profile`へ戻します。

### 1. 有効にする(PATHはまだmiseのまま)

> [!NOTE]
> このMacでは2026-12-27に完了し、Node.jsの26.15.1への更新と未使用アプリの整理を含む`main`の`0bd623b`まで適用済みです。Claude CodeとCodexの切り替えには[手順4](#4-claude-codeとcodexを公式インストールに切り替える)を使います。`sudo mv`をもう一度実行すると、元のファイルの控えが上書きされます。

Macの画面の前にあるターミナルで、botやほかのNixビルドが動いていないときに行います。sudoのパスワードとアプリ管理の許可が要り、nix-daemonの入れ替えとDockの再起動が起きるためです。SSHやエージェントからは実行しないでください。

```sh
ls ~/Documents > /dev/null   # 書類フォルダへのアクセスを聞かれたら許可する
just build
sudo mv /etc/shells /etc/shells.before-nix-darwin
sudo mv /etc/pam.d/sudo_local /etc/pam.d/sudo_local.before-nix-darwin
just apply
```

- 2つのファイルはこのMacで変更されていて、nix-darwinが中身を知りません。退避しないと有効化は事前検査で停止し、システムprofileは旧世代のままです。中身(fishとsudoのTouch ID)は新しい設定に引き継いであります。
- `just apply`が途中で停止した場合は、退避済みファイルを確認し、[段階別の復旧手順](nix-activation-recovery.md#適用が停止したとき)で次に実行できる処理を判断します。
- このブランチのworktreeで実行します。リンクはこれまでと同じcloneを指します。
- 新しく開いたzsh、bash、fishは、受け継いだPATH、`rm`の保護、`EDITOR`をそのまま使います。`just build`が、有効化せずに前後を比べます。
- リンクは1つずつ置き換えるので、無くなる時間はありません。cloneへの直接リンクと既存のHome Managerリンク以外のファイルがあれば、リンクは1つも変えずに止まります。このときほかの部分(`/etc`、nix-daemon、システム設定、Homebrew、アプリ)は適用済みです。表示されたファイルを確認し、[段階別の復旧手順](nix-activation-recovery.md#適用が停止したとき)で残った変更を照合します。
- Homebrewは宣言済みで足りないものだけを入れます。更新と削除はしません。今のMacで足りないのは`granola`だけで、手で入れた今のアプリがHomebrewの管理に入ります。
- システム設定は、今の値と同じものを書きます(2026-12-25に36項目すべてが一致)。
- アプリは`/Applications/Nix Apps`に入り、`/Applications`の今のアプリもそのまま残ります。
- `just build`の確認は、アプリをコピーする処理も一時フォルダで動かし、日時、署名、2回目に何も変わらないことを確かめます。
- 確認: `/run/current-system/sw/bin/node --version`、新しいターミナルでのログイン、`sudo -k; sudo true`でのTouch ID、`tailscale status`、別の端末からのSSH。
- 2つの`sudo mv`のあとで切り替えをやめるときは、`just apply`の前なら次の2行で元に戻します。`just apply`を始めたあとなら、下の戻し方を使います。

```sh
sudo mv /etc/shells.before-nix-darwin /etc/shells
sudo mv /etc/pam.d/sudo_local.before-nix-darwin /etc/pam.d/sudo_local
```

- 戻し方: 同じworktreeで次を実行します。リンクの一覧は`./result`から読みます。

```sh
sudo ./result/sw/bin/darwin-uninstaller
sh scripts/restore-dotfile-links.sh --dry-run   # 変わるリンクを見る
sh scripts/restore-dotfile-links.sh
```

`darwin-uninstaller`は`/etc`の`.before-nix-darwin`を元の名前に戻します。復旧スクリプトは、`./result`のリンク一覧を使ってHome Manager経由のリンクをcloneへ直接向け直し、Home Managerが生成したファイルへのリンクを外します。`[ok]`を確認してからNixのガベージコレクションや削除に進んでください。

リンクが先に切れた場合は、上と同じcloneと`./result`を使い、次を実行します。`./result`が消えていてNixがまだ使えるときは、先に`just build`で作り直します。

```sh
sh scripts/restore-dotfile-links.sh --repair-broken --dry-run
sh scripts/restore-dotfile-links.sh --repair-broken
```

復旧できるのは、一覧にあり、cloneに元ファイルが残っているHome Managerリンクです。古いリンクは`~/.dotfiles-backup/links.*/`に残します。その他のファイルやリンクは保持します。Nix storeとビルドの両方をすでに削除した場合は、[Home Managerの宣言](../nix/modules/home/)で対象と元ファイルを確認し、切れたリンクを別名に退避してから個別に張り直します。

### 2. 固定パスを書き換える

`just find-mise-paths`が出すファイルの`~/.local/share/mise/installs/.../bin/<ツール>`と`~/.local/share/mise/shims/<ツール>`を、`/run/current-system/sw/bin/<ツール>`に変えます。PATHにshimsを入れているスクリプトには`/run/current-system/sw/bin`を足します。Orcaの自動化のプロンプトにも同じパスがあり、`just find-mise-paths`が件数を出します。該当する自動化は`orca automations list --json`で探せます。

- 確認: 書き換えたジョブを1回ずつ動かす。
- 戻し方: 元のパスに戻す。miseのファイルはまだ残っています。

### 3. シェルをNixに切り替える(このPRをマージしてcloneでpull)

先に、動いているチャット、worker、ジョブのためのリンクを作ります。pullする前から動いているものは、PATHに`/run/current-system/sw/bin`がありません。そのままpullすると、`bun`、`gh`、`uv`などのshimが`No version is set`で失敗します。`~/bin`は今のPATHの後ろのほうにあるので、ここをNixのツールへのリンクにすると、shimが見つけられるようになります。リポジトリが指定した版は、これまでどおり優先されます。

```sh
if [ -e ~/bin ] || [ -L ~/bin ]; then ls -ld ~/bin; else ln -s /run/current-system/sw/bin ~/bin; fi
```

何か表示されたら`~/bin`がすでにあり、リンクは作られていません。中身を確認するまでpullしないでください。

cloneに未コミットの変更があると、`git pull`は止まります。`.zshenv`のように、このPRも変えるファイルが含まれるためです。先にコミットするか、次のように退避します。

```sh
cd ~/ghq/github.com/posaune0423/dotfiles
git status --short
git stash push -m before-nix-darwin   # 変更があるときだけ
git pull --ff-only
git stash pop                         # 退避したときだけ
```

2026-12-25の変更6ファイルは、このブランチの上にそのまま重なることを確認しました。競合したときは、退避した内容は`git stash list`に残っています。

- 確認: 新しいターミナルで`node --version`と`command -v jq`、版指定のある仕事用リポジトリで`node --version`。pullの前から動いているチャットでも`gh --version`。
- リンクを外す: Orcaを再起動し、新しいチャットの`echo $PATH`に`/run/current-system/sw/bin`が出ることを確認してから、次を実行します。リンクのときだけ消します。

```sh
[ -L ~/bin ] && rm ~/bin
```

- 戻し方: マージをrevertしてpullする。miseの宣言とPATHが元に戻ります。そのあとで、上のコマンドで`~/bin`のリンクも外します。

### 4. Claude CodeとCodexを公式インストールに切り替える

Nixの固定版から切り替える前に、Macのログインユーザーで次を実行します。このMacではCodexの公式版を先に導入し、起動を確認してください。すでに起動する公式版はそのまま使い、未導入のCLIだけを入れます。既存のランチャーが壊れている場合はその場で止まります。

```sh
sh scripts/agent-clis.sh --install
"$HOME/.local/bin/claude" --version
"$HOME/.local/bin/codex" --version
```

このスクリプトは[Anthropicの公式シェルインストーラー](https://claude.ai/install.sh)と[OpenAIの公式シェルインストーラー](https://chatgpt.com/codex/install.sh)を一時ファイルに取得し、`~/.local/bin`をPATHに入れた状態で実行します。Codexは非対話で入れます。CLIやインストーラーにアカウントごとの設定を渡さないよう、Orcaの外のターミナルで実行してください。

`sh scripts/agent-clis.sh --check`がmiseのshimを報告したら、移行済みのCLIに対応する古いshimだけを`shims/`の外に退避します。miseを公式バイナリに替えても、shimを探す場所は同じです。今のMacではCodexのshimが対象です。

```sh
mise_data="${MISE_DATA_DIR:-$HOME/.local/share/mise}"
shim="$mise_data/shims/codex"
if [ -e "$shim" ] || [ -L "$shim" ]; then mv -i "$shim" "$mise_data/codex.shim.before-native-install"; fi
sh scripts/agent-clis.sh --check
```

この変更がマージされ、両方の公式版が起動することを確認できたら、`just build`と`just apply`を実行します。`just apply`は切り替え前に両方の公式版の起動とshimを確認します。確認にはネット接続が要らず、失敗した場合は既存のNix世代で動き続けます。`/run/current-system/sw/bin/{claude,codex}`は`~/.local/bin`の実体を起動するので、旧`~/bin`リンクや動いているOrcaに残ったPATHも使えます。適用後、新しいzsh、fish、`bash -lc`、Orcaで両方の`--version`を確認します。

Claude Codeはバックグラウンドで更新します。手で確認するには`claude update`を使います。CodexはTUI起動時の案内で更新を選ぶか、通常のターミナルで`codex update`を実行します。Orcaのように`CODEX_HOME`をアカウント別に指定する環境では、更新時だけ`env -u CODEX_HOME "$HOME/.local/bin/codex" update`で既定のインストール先を使います。どちらもNixの公開後3日待ちと、Nix世代を戻すだけで配布版を戻せる仕組みの対象から外れます。[Claude Codeの更新手順](https://code.claude.com/docs/en/setup#update-claude-code) [Codexの更新処理](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/tui/src/update_action.rs) [Codexのインストール方式判定](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/install-context/src/lib.rs)

Claude Codeの公式インストーラーは配布マニフェストのSHA-256を検証します。AnthropicはマニフェストにGPG署名を提供し、macOS版は署名・公証済みです。Codexのスタンドアロン更新は公式インストーラーを再実行し、リリース情報のSHA-256と配布チェックサムでアーカイブを検証します。[Claude Codeの配布物の検証](https://code.claude.com/docs/en/setup#binary-integrity-and-code-signing) [Codex公式インストーラー](https://chatgpt.com/codex/install.sh)

直前の世代にNix版があるなら、`just rollback`後に`/run/current-system/sw/bin/claude --version`と`/run/current-system/sw/bin/codex --version`を確認します。その後もNix版を使うなら、この変更をrevertしてpullし、`just build`と`just apply`を実行します。さらに後の世代を使っている場合はrevertから始めてください。

### 5. MacアプリをNixの版に切り替える

手順1のあとは、同じアプリが`/Applications`と`/Applications/Nix Apps`の両方にあります。1つずつ切り替えます。

1. アプリを終了し、`brew uninstall --cask <cask>`で前の版を外します。`--zap`は付けません。設定とデータが残ります。
2. `/Applications/Nix Apps`から開き、データと権限を確認します。
3. Dockとログイン項目に登録していたものは、登録し直します。

アプリの版を上げて`just apply`したあとは、そのアプリを一度開いて確認します。署名が正しいのに起動しないときは、macOSが前の版の記録を使っています。次を自分のユーザーで(sudoなしで)実行すると直る、とissueで報告されています(このMacでは試していません)。

```sh
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f -R '/Applications/Nix Apps'
```

- 対象は、下の「Macアプリの移行先」で移行先がnixpkgsか`apps.json`のものです。フォントとコマンドのcaskも同じように外します。
- `~/.local/bin/obsidian`は`/Applications/Obsidian.app`を指しています。Nixの`obsidian`コマンドが使えるので外します。
- 確認: 普段使うアプリを一通り開く。
- 戻し方: `brew install --cask <cask>`で入れ直します。

### 6. OpenClaw(取りやめ)

使わなくなったので、Nixには移しません。

### 7. tailscaled

リモート接続が切れる可能性があるので、Macの前にいるときに行います。ログイン状態は`/Library/Tailscale`にあり、Homebrew版とNix版が同じ場所を使うので、再ログインは要らない見込みです。

```sh
sudo cp -Rp /Library/Tailscale /Library/Tailscale.backup
sudo brew services stop tailscale
sudo mv /etc/resolver/ts.net /etc/resolver/ts.net.before-nix-darwin   # 残っている場合だけ
# stages.tailscaled = true
just build && just apply
```

- 確認: `tailscale status`、別の端末からのSSH、再起動後にもう一度SSH。Nix版は`/nix`のマウントを待って起動するので、再起動後の確認は省けません。
- 確認が終わるまでHomebrewの`tailscale`は消しません。
- 戻し方: `stages.tailscaled`を`false`にして切り替え、`sudo brew services start tailscale`。状態が壊れたら`/Library/Tailscale.backup`を戻します。

### 8. ネットワーク設定

`active-profile`は`balanced-ethernet`ですが、2026-12-25時点のMacは標準の値のままで、7項目すべてが違います。`stages.networkProfile`を`true`にすると、起動のたびに適用されます。

- 確認: `./scripts/macos-network.sh status`。
- 戻し方: `stages.networkProfile`を`false`にして切り替え、再起動。

### 9. PostgreSQLのデータを保存する

2つのデータフォルダはどちらも停止中で、標準のデータベースにユーザーが作ったテーブルはありません。`postgresql@14`はHomebrewで無効化され、nixpkgsからも消えたため、一度消すと入れ直せません。消す前にダンプを取ります。

```sh
for v in 14 17; do
  bin=/opt/homebrew/opt/postgresql@$v/bin data=/opt/homebrew/var/postgresql@$v
  cp -Rp "$data" "$HOME/postgresql@$v.backup"
  "$bin/pg_ctl" -D "$data" -o '-p 54399' -w start
  "$bin/pg_dumpall" -p 54399 -h localhost -d postgres > "$HOME/postgresql@$v.sql"
  "$bin/pg_ctl" -D "$data" -w stop
done
```

- v17のフォルダは、Nixの`postgresql_17`(`postgres`、`pg_ctl`、`initdb`)でもそのまま開けます。`psql`や`pg_dump`は18です。
- 戻し方: フォルダには手を付けていないので不要です。

### 10. 使わなくなったものを消す

ここまでが数日問題なく動いてから行います。`just find-mise-paths`が、Orcaの自動化も含めて何も出さないことが条件です。

- 確認: `just build`が通り、普段の作業とサービスが動く。
- 戻し方: Homebrewは`brew install <formula>`(`postgresql@14`を除く)。miseは、マージ前の`.config/mise/config.toml`を戻して`mise install`。

## 消えるもの

手順10で、オーナーの了承を得てから消します。

- miseのグローバルツールと、どのプロジェクトも指定していないランタイム: `~/.local/share/mise/installs`(全体で16GB)の一部。プロジェクトが指定しているRuby、Node.js、Pythonの版と、mise自体は残します。
- Homebrewのformula: 下の表で移行先がNix、または「不要」のもの。
- Homebrewのtap: `antoniorodr/memo`、`microsoft/apm`、`steipete/tap`、`streamingfast/tap`。
- Homebrewのcask: 手順5で外したもの、記録だけ残っている`arc`と`spark-app`、使わなくなった`aside`、`audacity`、`beekeeper-studio`、`raspberry-pi-imager`、`comfy`、`loom`、`termius`、`android-commandlinetools`。
- `nix profile`に入れた`comma`。`nix/tools.nix`に移りました。
- PostgreSQLのデータフォルダは消しません。

## 決めたこと

2026-12-25に、次のように決めました。どれもあとから変えられます。

| 項目 | 決定 |
|---|---|
| ネットワーク設定 | 適用しない(`stages.networkProfile`は`false`)。手順8は、使うと決めたときだけ行う |
| tailscaled | Homebrewに残す(`stages.tailscaled`は`false`)。手順7も同じ |
| Apache Spark | 外す |
| `dojo`、`scarb` | 変えない。ホームの`.tool-versions`とmiseから動く |
| nixpkgsで版が下がるもの | メジャーの系列は下げない。PostgreSQLのクライアントは18を用意した。`aws`、`watchexec`、`shellcheck`、`cmark-gfm`、Nodeの小さな差は受け入れる |
| 標準のPython | 3.14(gsutilが3.15に対応していない)。`python3.15`も入る |
| アプリの取得先 | 個人のリポジトリに任せず、`nix/packages/apps.json`で固定する |
| 外部の内容を表示し、自分で更新するアプリ | Homebrewに残し、アプリ自身の更新を使う |
| `arc` | `Brewfile`から外す。Homebrewに記録だけが残っていて、アプリ本体はない |

## オーナーが決めること

1. `just update`を、誰がどの頻度で実行するか。決めるまで、Nixのツールとアプリは自動では上がりません。更新の早いものがあるので、週1回を勧めます。
2. Homebrewに残した6個のアプリ(Discord、Figma、Notion、Slack、Telegram、Zoom)を、いつNixに移すか。人が操作しなくても新しい版が入る仕組みと、6個の定義は用意してあります。有効にする順番は[app-updates.md](app-updates.md)にあります。
3. Homebrewのcaskのうち、自分で更新する18個を、Nixが1回だけ置く方法に替えるか([自分で更新するアプリを、Nixで1回だけ置く](seed-apps.md))。`stages.seedApps`を`true`にすると替わります。Discord、Figma、Notion、Slack、Telegramは2の方法でも入れられますが、1つのアプリに使えるのはどちらか片方です。`nix/apps.nix`の`user`で管理するアプリは`Brewfile`から外します。同じMacで初回配置も有効にする場合は、そのアプリを`nix/packages/seeds.json`から外します。

## プロジェクトの道具

自分のリポジトリでは`nix flake init -t github:posaune0423/dotfiles`でdev shellを足し、`direnv allow`で有効にします。`cv`と`dotagents`には既にflakeがあるので変えません。仕事用リポジトリは今のままmiseで動きます。

## 数

| 入手元 | CLIツールとフォント | Macアプリ |
|---|---|---|
| nixpkgs | 100 | 2 |
| `nix/packages` | 18 | 5 |
| CLIの公式インストール | 2 | 0 |
| llm-agents.nix | 0 | 0 |
| Homebrew | 1(`tailscale`) | 24 |
| App Store | 0 | 7 |
| mise | 0 | 0 |

## Macアプリの移行先

2026-12-25に調べた一覧です。

| cask | 今の版 | 移行先 | パッケージ | 移行先の版 | 理由 |
|---|---|---|---|---|---|
| `appcleaner` | 3.7.0 | nixpkgs | `appcleaner` | 3.7 | - |
| `ghostty` | 1.4.0 | nixpkgs | `ghostty-bin` | 1.4.0 | - |
| `android-platform-tools` | 37.0.1 | nixpkgs | `android-tools` | 37.0.1 | - |
| `antigravity-cli` | 1.4.8 | nixpkgs | `antigravity-cli` | 1.5.29 | - |
| `ngrok` | 3.39.13 | nixpkgs | `ngrok` | 3.39.13 | - |
| `session-manager-plugin` | 1.2.896.0 | nixpkgs | `ssm-session-manager-plugin` | 1.2.792.0 | - |
| `font-symbols-only-nerd-font` | 3.5.1 | nixpkgs | `nerd-fonts.symbols-only` | 3.5.0 | - |
| `font-udev-gothic-nf` | 2.2.0 | nixpkgs | `udev-gothic-nf` | 2.2.0 | - |
| `activitywatch` | 0.14.1 | `apps.json` | `activitywatch` | 0.14.5 | nixpkgsはLinux用だけ |
| `blender` | 5.2.3 | `apps.json` | `blender` | 5.3.1 | nixpkgs版は公式キャッシュになく、ビルドに数時間かかる |
| `drawio` | 32.8.0 | `apps.json` | `drawio` | 33.0.9 | nixpkgs版は作り直したもので、今より古い |
| `monitorcontrol` | 4.4.0 | `apps.json` | `monitorcontrol` | 4.4.0 | nixpkgs版は古く、開発元の署名がないのでアクセシビリティの許可が外れる |
| `obsidian` | 1.14.5 | `apps.json` | `obsidian` | 1.16.2 | nixpkgs版は包み直しで開発元の署名が壊れる |
| `superwhisper` | 3.4.0 | 当時は`apps.json` | `superwhisper` | 3.9.1 | nixpkgsに無かったため定義を追加。後の版で管理対象から除外 |
| `discord` | 0.0.427 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。定義は`apps.json`にあり、移す手順は[app-updates.md](app-updates.md) |
| `slack` | 4.53.304 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。定義は`apps.json`にあり、移す手順は[app-updates.md](app-updates.md) |
| `figma` | 126.13.7 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。定義は`apps.json`にあり、移す手順は[app-updates.md](app-updates.md) |
| `notion` | 7.48.0 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。定義は`apps.json`にあり、移す手順は[app-updates.md](app-updates.md) |
| `telegram` | 13.5.0 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。定義は`apps.json`にあり、移す手順は[app-updates.md](app-updates.md) |
| `zoom` | 7.2.5 (90525) | Homebrew | - | - | 外部の内容を表示し、自分で更新する。定義は`apps.json`にあり、移す手順は[app-updates.md](app-updates.md) |
| `1password` | 8.12.50 | Homebrew | - | 8.12.50 | パスワード管理。自動更新を止めない。ブラウザ連携が`/Applications`を前提にする |
| `arc` | - | 外した | - | - | Homebrewに記録だけが残り、アプリ本体がない |
| `firefox` | 158.0.1 | Homebrew | - | 162.0.2 | ブラウザ。セキュリティ修正の自動更新を止めない |
| `google-chrome` | 159.0.8154.113 | Homebrew | - | 159.0.8154.113 | ブラウザ。セキュリティ修正の自動更新を止めない |
| `thebrowsercompany-dia` | 1.63.0 | Homebrew | - | 1.63.0 | ブラウザ。セキュリティ修正の自動更新を止めない |
| `nordvpn` | 10.15.1 | Homebrew | - | 10.17.1 | VPN。pkgとシステム拡張 |
| `chatgpt` | 26.1218.51550 | Homebrew | - | 26.1218.51550 | コードを実行するエージェント。ほぼ毎日更新される |
| `claude` | 19.56994.1 | Homebrew | - | 20.3155.1 | 同上。ブラウザ拡張が`/Applications`の固定パスでヘルパーを起動する |
| `grok-build-app` | 3.36.4 | Homebrew | - | 3.36.4 | 同上。中身はCursor。cask名が`cursor`から変わった。nixpkgs版は今より古い |
| `stablyai/orca/orca` | 1.4.322 | Homebrew | - | - | 同上。開発元のtapだけで配布 |
| `azookey` | 0.1.4 | Homebrew | - | 0.1.5 | 入力メソッド。pkgが`/Library/Input Methods`に入れる |
| `blackhole-2ch` | 0.7.1 | Homebrew | - | 0.7.1 | オーディオドライバー。pkg |
| `karabiner-elements` | 17.0.0 | Homebrew | - | 17.0.0 | ドライバー拡張。pkg。nixpkgsは15.7で、17系の設定と合わない |
| `logi-options+` | 3.10.1050079 | Homebrew | - | 3.0.1033034 | 専用インストーラー |
| `granola` | 7.1018.0 | Homebrew | - | 7.971.5 | システム拡張。手で入れた今のアプリを、最初の切り替えでHomebrewの管理に入れる |
| `obs` | 33.0.3 | Homebrew | - | 33.0.3 | 仮想カメラのシステム拡張。`/Applications`以外では読み込まれない |
| `raycast` | 2.18.1.0 | Homebrew | - | 2.18.1.0 | nixpkgsは今より古く、暗号化されたデータベースを開けない可能性がある |
| `signal` | 8.32.0 | Homebrew | - | 8.39.3 | 履歴の鍵がキーチェーンにあり、署名の違うnixpkgs版では開けない可能性がある |
| `readdle-spark` | 3.34.0 | Homebrew | - | 3.34.0 | メールのSpark Desktop。以前の`Brewfile`にあった`spark-app`は、同じ名前の別のアプリ |
| `lm-studio` | - | 外した | - | - | `Brewfile`にあったが入っていない。使うなら`nix/apps.nix`に`lmstudio`を足す |

## 今のツールと移行先

2026-12-25に調べた一覧です。`dotfiles.`で始まるものは`nix/packages`のパッケージです。

| 今の管理元 | ツール | 今の版 | 移行先 | 移行先の版 |
|---|---|---|---|---|
| mise | `bat` | 0.26.1 | `bat` | 0.27.0 |
| mise | `eza` | 0.23.5 | `eza` | 0.23.5 |
| mise | `fd` | 10.5.0 | `fd` | 10.5.2 |
| mise | `ripgrep` | 15.2.0 | `ripgrep` | 16.0.0 |
| mise | `yazi` | 26.9.1 | `yazi` | 26.9.1 |
| mise | `zoxide` | 0.10.0 | `zoxide` | 0.11.0 |
| mise | `cargo:viu` | 1.6.1 | `viu` | 1.7.0 |
| mise | `jq` | 1.8.2 | `jq` | 1.8.2 |
| mise | `sd` | 1.1.0 | `sd` | 1.1.0 |
| mise | `choose` | 1.3.7 | `choose` | 1.3.7 |
| mise | `github-cli` | 2.103.2 | `gh` | 2.108.0 |
| mise | `hub` | 2.14.2 | `hub` | 2.14.2-unstable-2022-12-01 |
| mise | `delta` | 0.20.1 | `delta` | 0.23.0 |
| mise | `difftastic` | 0.71.0 | `difftastic` | 0.72.0 |
| mise | `lazygit` | 0.66.2 | `lazygit` | 0.68.0 |
| mise | `ghq` | 1.11.2 | `ghq` | 1.12.0 |
| mise | `git-filter-repo` | 2.47.0 | `git-filter-repo` | 2.47.0 |
| mise | `git-lfs` | 3.7.1 | `git-lfs` | 3.8.1 |
| mise | `gping` | 1.21.0 | `gping` | 1.21.0 |
| mise | `bottom` | 0.14.9 | `bottom` | 0.15.0 |
| mise | `aqua:dalance/procs` | 0.14.12 | `procs` | 0.14.12 |
| mise | `dust` | 1.2.6 | `dust` | 1.2.8 |
| mise | `tokei` | 15.0.0 | `tokei` | 15.0.0 |
| mise | `fzf` | 0.74.5 | `fzf` | 0.76.0 |
| mise | `peco` | 0.6.0 | `peco` | 0.6.0 |
| mise | `aqua:dbrgn/tealdeer` | 1.9.1 | `tealdeer` | 1.9.1 |
| mise | `neovim` | 0.12.6 | `neovim` | 0.13.0 |
| mise | `tmux` | 3.7c | `tmux` | 3.8 |
| mise | `zellij` | 0.45.1 | `zellij` | 0.46.1 |
| mise | `just` | 1.59.0 | `just` | 1.59.0 |
| mise | `watchexec` | 2.8.0 | `watchexec` | 2.5.1 |
| mise | `dotenvx` | 2.38.2 | `dotenvx` | 2.38.2 |
| mise | `sheldon` | 0.8.5 | `sheldon` | 0.8.6 |
| mise | `gcloud` | 590.0.1 | `google-cloud-sdk` | 594.0.0 |
| mise | `aws` | 2.38.5 | `awscli2` | 2.36.31 |
| mise | `terraform` | 1.17.0 | `dotfiles.terraform` | 1.17.3 |
| mise | `act` | 0.2.89 | `act` | 0.2.99 |
| mise | `railway` | 5.71.0 | `railway` | 5.77.1 |
| mise | `docker-cli` | 29.9.2 | `docker-client` | 29.10.1 |
| mise | `cloudflared` | 2026.8.2 | `cloudflared` | 2026.11.1 |
| mise | `coreutils` | 0.12.0 | `uutils-coreutils` | 0.13.0 |
| mise | `cmake` | 4.4.4 | `cmake` | 4.5.0 |
| mise | `ffmpeg` | 9.0.2 | `ffmpeg` | 9.0.2 |
| mise | `resvg` | 0.49.0 | `resvg` | 0.51.0 |
| mise | `spark` | 4.1.1 | なし。中身はApache Sparkで、コメントの「sparklines」とは別物。使うときは`nix shell nixpkgs#spark` | - |
| mise | `mas` | 7.0.0 | `mas` | 7.0.0 |
| mise | `aqua:ip7z/7zip` | 26.02 | `_7zz` | 26.06 |
| mise | `biome` | 2.6.3 | `biome` | 2.6.10 |
| mise | `buf` | 1.75.0 | `buf` | 1.76.0 |
| mise | `shfmt` | 3.14.1 | `shfmt` | 3.15.0 |
| mise | `shellcheck` | 0.12.0 | `shellcheck` | 0.11.0 |
| mise | `stylua` | 2.6.0 | `stylua` | 2.6.0 |
| mise | `taplo` | 0.10.0 | `taplo` | 0.10.0 |
| mise | `lefthook` | 2.1.3 | `lefthook` | 2.3.3 |
| mise | `1password` | 2.40.0 | `_1password-cli` | 2.43.0 |
| mise | `chromedriver` | 158.0.8125.0 | `chromedriver` | 159.0.8154.108 |
| mise | `npm:@openai/codex` | 0.177.4 | OpenAIの公式スタンドアロン版 | 自己更新 |
| mise | `hyperfine` | 2.0.0 | `hyperfine` | 2.0.0 |
| mise | `atuin` | 18.24.2 | `atuin` | 18.28.0 |
| mise | `usage` | 7.1.3 | `usage` | 7.6.0 |
| mise | `github:quicknode/cli` | 0.8.0 | `dotfiles.quicknode-cli` | 0.8.0 |
| mise | `github:duneanalytics/cli` | 0.1.23 | `dotfiles.dune-cli` | 0.1.23 |
| mise | `github:duckdb/duckdb` | 2.0.1 | `dotfiles.duckdb` | 2.0.1 |
| mise | `node` | 26.15.1 | `nodejs_26` | 26.15.1 |
| mise | `npm:pnpm` | 10.32.1 | `pnpm_10` | 10.34.7 |
| mise | `npm:tsx` | 4.22.4 | `tsx` | 4.23.12 |
| mise | `npm:turbo` | 2.9.18 | `turbo` | 2.11.14 |
| mise | `npm:ntn` | 0.23.19 | `dotfiles.ntn` | 0.23.19 |
| mise | `npm:wrangler` | 4.151.3 | `dotfiles.wrangler` | 4.151.3 |
| mise | `npm:ctx7` | 0.5.12 | `ctx7` | 0.13.3 |
| mise | `npm:portless` | 0.15.11 | `dotfiles.portless` | 0.15.11 |
| mise | `python` | 3.14.10, 3.15.2 | `python3` | 3.14.10 |
| mise | `uv` | 0.13.5 | `uv` | 0.13.13 |
| mise | `ruby` | 4.0.9 | `ruby_4_0` | 4.0.10 |
| mise | `go` | 1.27.3 | `go` | 1.27.4 |
| mise | `java` | 27.0.1+0 | `jdk27` | 27.0.1.1 |
| mise | `kotlin` | 2.4.0 | `kotlin` | 2.5.0 |
| mise | `bun` | 1.4.4 | `bun` | 1.4.5 |
| mise | `deno` | 2.9.8 | `deno` | 2.9.8 |
| brew | `bash` | 5.3.20 | `bash` | 5.3p20 |
| brew | `colima` | 0.10.3 | `colima` | 0.10.3 |
| brew | `curl` | 8.23.0 | `curl` | 8.23.0 |
| brew | `git` | 2.56.0_1 | `git` | 2.56.1 |
| brew | `imagemagick` | 7.1.2-34 | `imagemagick` | 7.1.2-37 |
| brew | `libpq` | 18.6_2 | `postgresql-client` | 18.7 |
| brew | `poppler` | 26.10.0 | `poppler-utils` | 26.11.0 |
| brew | `postgresql@14` | 14.24_1 | なし。nixpkgsはEOLで削除、brewも無効化済み。ダンプ後に外す | - |
| brew | `postgresql@17` | 17.11_1 | `postgresql_17` | 17.12 |
| brew | `protobuf` | 36.2 | `protobuf` | 36.2 |
| brew | `pscale` | 0.348.0 | `pscale` | 0.353.0 |
| brew | `screenresolution` | 1.6 | `dotfiles.screenresolution` | 1.6 |
| brew | `tailscale` | 1.104.5 | 当面brew。`stages.tailscaled`でNixへ | - |
| brew | `tesseract` | 5.5.3_1 | `tesseract` | 5.5.5 |
| brew | `tig` | 2.6.1 | `tig` | 2.6.1 |
| brew | `tor` | 0.4.9.14_1 | `tor` | 0.4.9.18 |
| brew | `tree` | 2.3.2 | `tree` | 2.3.2 |
| brew | `antoniorodr/memo/memo` | 0.6.0 | `dotfiles.memo` | 0.7.0 |
| brew | `microsoft/apm/apm` | 0.35.0 | `dotfiles.apm` | 0.40.3 |
| brew | `steipete/tap/remindctl` | 0.3.9 | `dotfiles.remindctl` | 0.4.0 |
| brew | `streamingfast/tap/substreams` | 1.25.0 | `dotfiles.substreams` | 1.28.0 |
| brew | `streamingfast/tap/substreams-sink-sql` | 4.13.1 | `substreams`に統合済み(`substreams sink postgres`) | - |
| brew | `libx11` | 1.8.14 | 不要。miseのffmpeg用 | - |
| brew | `libxcb` | 1.17.0 | 不要。miseのffmpeg用 | - |
| brew | `sdl2-compat` | 2.32.74 | 不要。miseのffmpeg用 | - |
| brew | `openssl@3` | 3.5.9 | 不要。miseのsheldonなど用 | - |
| brew | `libyaml` | 0.2.5 | プロジェクトのdev shell | - |
| brew | `pkgconf` | 3.0.10 | `pkgconf` | 3.0.10 |
| brew | `cmark-gfm` | 0.29.0.gfm.14 | `cmark-gfm` | 0.29.0.gfm.13 |
| brew | `gitleaks` | 8.30.1 | `gitleaks` | 8.30.1 |

### miseのNodeに`npm install -g`で入れていたもの

| ツール | 今の版 | 移行先 |
|---|---|---|
| `cf` | 1.0.0 | `dotfiles.cf` |
| `@jackwener/opencli` | 2.1.0 | `dotfiles.opencli` |
| `@higgsfield/cli` | 1.2.2 | `dotfiles.higgsfield-cli` |
| `@aiand/cli` | 1.1.0 | `dotfiles.aiand-cli` |

### グローバル指定ではないmiseのツール

`actionlint`、`cargo-deny`、`cargo-llvm-cov`、`cargo-machete`、`cargo-nextest`、`foundry`、`git-cliff`、`git-wt`、`lychee`、`tla2tools`、`typos`、`pnpm` 11、古い版の`node`などは、プロジェクトが指定したときだけ入ったものです。各プロジェクトのdev shellに移します。`tla2tools`はnixpkgsの`tlaplus`、残りは同じ名前であります。`@playwright/cli`はよく使うので`nix/tools.nix`に入れました。

### miseとHomebrewの外にあるもの

`claude`と`codex`は手順4の公式インストールを使います。`fish`、`starship`、`comma`は`nix/tools.nix`に入れました。`~/.cargo/bin`の`rustup`も`nix/tools.nix`に入れました。ログインシェルは`/usr/local/bin/fish`のままです。`/nix`がマウントできないときでもログインできるようにするためです。`~/.local/bin`、`~/.cargo/bin`、`~/.vite-plus/bin`にあるそのほかのツールは、今回の対象に含めていません。
