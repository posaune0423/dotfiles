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
| dotfileのリンク | `nix/modules/home/programs/`(1プログラム1ファイル) |
| システム設定 | `nix/modules/darwin/defaults.nix`。キーリピートとRaycastは`.config/macos/defaults.conf`と`.config/raycast/defaults.conf` |
| ネットワーク設定 | `.config/macos/network/`(flakeが読む) |
| サービス | `nix/modules/home/programs/openclaw.nix`、`nix/modules/darwin/` |
| 残りのcaskとApp Store | `.config/homebrew/Brewfile`(flakeが読む。残す理由も書いてある) |
| flakeの入り口、検査、`nix run`のコマンド | `nix/flake/` |

構成は[ryoppippi/dotfiles](https://github.com/ryoppippi/dotfiles)のflake-partsとモジュールの分け方を、CIでrunner用の構成をビルドする方法は[shunkakinoki/dotfiles](https://github.com/shunkakinoki/dotfiles)を参考にしました。ファイルは写していません。

- スクリプトやサービスからは`/run/current-system/sw/bin/<ツール>`を使います。版が変わってもパスは変わりません。
- `/Applications/Nix Apps`のアプリは読み取り専用で、アプリ自身の自動更新は効きません。版は`flake.lock`で動きます。
- アプリのコピーだけは、nix-darwinの処理を`nix/modules/darwin/copy-apps.sh`に置き換えています。nix-darwinはNix storeの日時(1970年)のままコピーするので、macOSが更新に気付かず、署名が正しいアプリの起動を拒むことがあります([nix-darwin#1842](https://github.com/nix-darwin/nix-darwin/issues/1842))。置き換えた処理はコピーした時刻を付け、1970年のまま残っているファイルも直します。中身が同じファイルはコピーし直しません。[nix-darwin#1964](https://github.com/nix-darwin/nix-darwin/pull/1964)が`flake.lock`に入ると、ビルドが止まって削除を促します。
- リンク先はNix storeではなくcloneです。Neovim、Karabiner、VS Codeなどが自分の設定ファイルを書き換えるためです。
- アプリがリンクを実ファイルに置き換えていると、次の`just apply`は何も変えずに止まり、そのパスを表示します。内容をcloneの同じファイルに写し、実ファイルをどけてから、もう一度実行してください。
- システム設定(27項目)とRaycastの設定(9項目)は、`just apply`のたびに宣言の値に戻ります。画面で変えた値を残すには、`nix/modules/darwin/defaults.nix`か`.conf`にも書いてください。
- PATHと`EDITOR`は`.config/zsh`と`.config/fish`が作ります。nix-darwinのzshとbashの設定は無効です。有効にすると、親プロセスから受け継いだPATHが消えます。
- macOSのアカウント名と、公開できないサービスはリポジトリに置きません。`just build`が`--impure`でアカウント名を読み、`~/.config/dotfiles-private/darwin.nix`があれば取り込みます。
- 秘密情報はflakeに書きません。Nix storeはこのMacの全ユーザーが読めます。OpenClawは、起動時に今のenvファイルを読みます。

### miseのshimをPATHの先頭に残す理由

仕事用リポジトリには`.tool-versions`や`mise.toml`で版を指定しているものがあり、この移行では変更しません。各リポジトリが`nix flake init -t github:posaune0423/dotfiles`でdev shellを持てば、mise自体を外せます。グローバルの宣言を空にしたmiseのshimは、プロジェクトに指定があればその版を使い、無ければPATHの後ろにあるNixのツールを実行します。2026-12-25に、実際のshimで両方の動きを確認しました。

shimが後ろのツールを見つけるには、PATHに`/run/current-system/sw/bin`が必要です。PATHを自分で組み立てるスクリプトは手順2で直します。

## 更新のしかた

| やりたいこと | コマンド |
|---|---|
| flakeの入力と、`nix/packages`のツールとアプリをすべて更新 | `just update` |
| flakeの入力を1つ更新 | `just update nixpkgs` |
| `nix/packages`で新しい版が出ているものを見る | `just update outdated` |
| `nix/packages`のツールやアプリを1つ更新(公開から3日以上たった版) | `just update mysql-client` |
| 当日中のセキュリティ修正を入れる | `just update mysql-client --now` |
| 版を指定する、古い版に戻す | `just update mysql-client --version 26.10.0` |
| ビルドして差分を見て、ツールの起動、アプリの署名、シェル、リンクを確かめる | `just build` |
| 有効にする(`just build`の確認に通っていないと止まる) | `just apply` |
| 1つ前に戻す | `just rollback` |

`nix/packages`のものは、ツールもアプリもすべて`just update`で上がり、nixpkgsの更新を待ちません。自動では上がらないので、`just update outdated`を定期的に見てください。今より低い版は、`--version`で指定したときだけ選びます。`--version`でも、依存パッケージには公開から3日のルールが効きます。npmのツールは、依存パッケージを1回でまとめて取得します。1つずつ`package-lock.json`のハッシュで確かめ、まとまり全体のハッシュ(`tarballs.hash`)も固定します。インストールスクリプトは実行しません。例外は`openclaw`で、自分のフォルダを片付けるだけのスクリプトを1つ、名前を挙げて実行します。

Claude CodeとCodexの更新は[各社の仕組み](#4-claude-codeとcodexを公式インストールに切り替える)を使います。

`npm install -g`はNix storeに書き込めないため失敗します。ツールは`nix/tools.nix`か`nix/packages`に足してください。

### 入手元の選び方

1. nixpkgs。公式のバイナリキャッシュ`cache.nixos.org`が使えます。
2. Macアプリでnixpkgsに無いもの、nixpkgs版では開発元の署名が残らないもの、古くてデータで困るものは、`nix/packages/apps.json`。版、開発元のURL、SHA-256、署名者(AppleのチームID)を固定します。
3. ツールで更新が遅いもの、無いものは`nix/packages`。
4. 残りはHomebrew。

`apps.json`の版、URL、SHA-256は、`just update`がHomebrewの公式APIから取ります。チームIDは、このMacに入っているアプリから読んで手で書いたもので、更新しても変わりません。ビルドでは、署名が壊れていないこと、Appleが発行した証明書であること、チームIDが一致することを確かめ、違えば失敗します。[brew-nix](https://github.com/BatteredBunny/brew-nix)を入力にする方法もありますが、個人のリポジトリが取得先を決めることになるので使いません。ダウンロードしたファイルの展開方法だけは同じものを使い(MIT)、ライセンスを`nix/packages/apps.LICENSE`に置いています。

[llm-agents.nix](https://github.com/numtide/llm-agents.nix)は使いません。2026-12-25に比べた結果です。

| ツール | llm-agents.nix | `nix/packages` |
|---|---|---|
| openclaw | ソースから作る。7個のビルドと303MBの取得 | 公式のnpmパッケージ |

ソースから作る時間を避けるには`cache.numtide.com`を信頼する必要があります。`nix/packages`なら、開発元のファイルをハッシュで固定するだけで済みます。

[nix-homebrew](https://github.com/zhaofengli/nix-homebrew)も使いません。Homebrew自体の版を固定できますが、今のMacでは既存のHomebrewのリポジトリを消して置き換えます。固定される版(7.0.15)は今の7.0.21より古く、caskが新しい書き方を使うと読めなくなる可能性があります。

## 切り替え手順

どの手順も、終わったら確認してから次へ進みます。手順5から8は互いに独立しています。

### 1. 有効にする(PATHはまだmiseのまま)

> [!NOTE]
> このMacでは2026-12-27に完了しました。`just apply`はエラーなく終わっています。次は手順2です。今後、設定を変えたときは`just build && just apply`だけを実行します。`sudo mv`をもう一度実行すると、元のファイルの控えが上書きされます。

Macの画面の前にあるターミナルで、botやほかのNixビルドが動いていないときに行います。sudoのパスワードとアプリ管理の許可が要り、nix-daemonの入れ替えとDockの再起動が起きるためです。SSHやエージェントからは実行しないでください。

```sh
ls ~/Documents > /dev/null   # 書類フォルダへのアクセスを聞かれたら許可する
just build
sudo mv /etc/shells /etc/shells.before-nix-darwin
sudo mv /etc/pam.d/sudo_local /etc/pam.d/sudo_local.before-nix-darwin
just apply
```

- 2つのファイルはこのMacで変更されていて、nix-darwinが中身を知りません。退避しないと、有効化は`/etc`とリンクに触らずに止まります(システムのプロファイルだけは新しい構成を指します)。中身(fishとsudoのTouch ID)は新しい設定に引き継いであります。
- `just apply`が途中で止まってやり直すときに、`sudo mv`が`No such file or directory`で失敗したら、ファイルはもう退避してあります。`just apply`だけを実行します。
- このブランチのworktreeで実行します。リンクはこれまでと同じcloneを指します。
- 新しく開いたzsh、bash、fishは、受け継いだPATH、`rm`の保護、`EDITOR`をそのまま使います。`just build`が、有効化せずに前後を比べます。
- リンクは1つずつ置き換えるので、無くなる時間はありません。`install.sh`のリンク以外のものがあれば、リンクは1つも変えずに止まります。このときほかの部分(`/etc`、nix-daemon、システム設定、Homebrew、アプリ)は適用済みです。表示されたファイルを直して、`just apply`をもう一度実行します。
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

`/etc`の`.before-nix-darwin`は、`darwin-uninstaller`が自動で元の名前に戻します。リンクはNix storeを経由したまま残るので、2つ目のスクリプトがcloneへ直接向け直します。`install.sh`は最終的なリンク先が同じなら正しいと判断するため、この用途には使えません。最後に`[ok]`が出れば、Nix storeを経由するリンクは残っていません。途中で失敗したら、原因を直してもう一度実行します。

向け直す前にガベージコレクションをすると、リンクが切れます。スクリプトは切れたリンクを消さずに`[warn]`で示し、エラーで終わります。そのときはcloneで`install.sh`を実行します。切れたリンクを`~/.dotfiles-backup`に退避して、cloneへ張り直します。

```sh
cd ~/ghq/github.com/posaune0423/dotfiles && sh ./install.sh --no-update
```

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

Nixの固定版から切り替える前に、Macのログインユーザーで次を実行します。Claude Codeの公式版がすでに起動する場合はその版を使い、未導入のCLIだけを入れます。既存のランチャーが壊れている場合はその場で止まります。

```sh
sh scripts/agent-clis.sh --install
"$HOME/.local/bin/claude" --version
"$HOME/.local/bin/codex" --version
```

このスクリプトは[Anthropicの公式シェルインストーラー](https://claude.ai/install.sh)と[OpenAIの公式シェルインストーラー](https://chatgpt.com/codex/install.sh)を一時ファイルに取得し、`~/.local/bin`をPATHに入れた状態で実行します。Codexは非対話で入れます。CLIやインストーラーにアカウントごとの設定を渡さないよう、Orcaの外のターミナルで実行してください。

`sh scripts/agent-clis.sh --check`がmiseのshimを報告したら、移行済みのCLIに対応する古いshimだけを、上書きしないよう退避します。今のMacではCodexのshimが対象です。

```sh
shim="${MISE_DATA_DIR:-$HOME/.local/share/mise}/shims/codex"
if [ -L "$shim" ]; then mv -i "$shim" "$shim.before-native-install"; fi
sh scripts/agent-clis.sh --check
```

マージ後に`just build`と`just apply`を実行します。この変更だけで適用できます。`just apply`は切り替え前に両方の公式版の起動とshimを確認します。確認にはネット接続が要らず、失敗した場合は既存のNix世代で動き続けます。`/run/current-system/sw/bin/{claude,codex}`は`~/.local/bin`の実体を起動するので、旧`~/bin`リンクや動いているOrcaに残ったPATHも使えます。適用後、新しいzsh、fish、`bash -lc`、Orcaで両方の`--version`を確認します。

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

### 6. OpenClaw

`stages.openclaw`を`true`にし、次を実行します。

```sh
launchctl bootout gui/$(id -u)/ai.openclaw.gateway
mv ~/Library/LaunchAgents/ai.openclaw.gateway.plist ~/.openclaw/backups/
just build && just apply
```

- `openclaw gateway uninstall`は使いません。秘密情報の入ったenvファイルを残すためです。
- 今後は`openclaw gateway install`と`openclaw update`を使いません。plistがmise用の内容に戻ります。
- 確認: `openclaw gateway status`とチャットへの返信。
- 戻し方: `stages.openclaw`を`false`にして切り替え、退避したplistを戻して`launchctl bootstrap gui/$(id -u) <plist>`。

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

- miseのグローバルツールとランタイム: `~/.local/share/mise/installs`(全体で16GB)。仕事用リポジトリが指定する版は、次に使うときにmiseが入れ直します。
- Homebrewのformula: 下の表で移行先がNix、または「不要」のもの。
- Homebrewのtap: `antoniorodr/memo`、`microsoft/apm`、`steipete/tap`、`streamingfast/tap`。
- Homebrewのcask: 手順5で外した17個と、記録だけ残っている`arc`。
- `nix profile`に入れた`comma`。`nix/tools.nix`に移りました。
- PostgreSQLのデータフォルダは消しません。

## 決めたこと

2026-12-25に、次のように決めました。どれもあとから変えられます。

| 項目 | 決定 |
|---|---|
| ネットワーク設定 | 適用しない(`stages.networkProfile`は`false`)。手順8は、使うと決めたときだけ行う |
| tailscaled | Homebrewに残す(`stages.tailscaled`は`false`)。手順7も同じ |
| Apache Spark | 外す |
| `serverless` v3、`cdktf-cli` | 残す |
| `dojo`、`scarb` | 変えない。ホームの`.tool-versions`とmiseから動く |
| nixpkgsで版が下がるもの | メジャーの系列は下げない。PostgreSQLのクライアントは18、MySQLのクライアントは今と同じ26.10系を`nix/packages`で用意した。`cfn-lint`、`supabase`、`aws`、`watchexec`、`cloud-sql-proxy`、`shellcheck`、`mcfly`、`cmark-gfm`、Nodeの小さな差は受け入れる |
| 標準のPython | 3.14(gsutilが3.15に対応していない)。`python3.15`も入る |
| アプリの取得先 | 個人のリポジトリに任せず、`nix/packages/apps.json`で固定する |
| 外部の内容を表示し、自分で更新するアプリ | Homebrewに残し、アプリ自身の更新を使う |
| `arc` | `Brewfile`から外す。Homebrewに記録だけが残っていて、アプリ本体はない |

## オーナーが決めること

1. `just update`を、誰がどの頻度で実行するか。決めるまで、Nixのツールとアプリは自動では上がりません。更新の早いものがあるので、週1回を勧めます。
2. Homebrewに残した9個のアプリ(Comfy、Discord、Figma、Loom、Notion、Slack、Telegram、VS Code、Zoom)のうち、Nixで版を固定したいものがあるか。`Brewfile`の各行に移し方があります。固定すると、更新は上のコマンドを実行したときだけになります。

## プロジェクトの道具

自分のリポジトリでは`nix flake init -t github:posaune0423/dotfiles`でdev shellを足し、`direnv allow`で有効にします。`cv`と`dotagents`には既にflakeがあるので変えません。仕事用リポジトリは今のままmiseで動きます。

## 数

| 入手元 | CLIツールとフォント | Macアプリ |
|---|---|---|
| nixpkgs | 113 | 3 |
| `nix/packages` | 27 | 8 |
| llm-agents.nix | 0 | 0 |
| Homebrew | 2(`tailscale`、`android-commandlinetools`) | 30 |
| App Store | 0 | 10 |
| mise | 0 | 0 |

## Macアプリの移行先

2026-12-25に調べた一覧です。

| cask | 今の版 | 移行先 | パッケージ | 移行先の版 | 理由 |
|---|---|---|---|---|---|
| `appcleaner` | 3.7.0 | nixpkgs | `appcleaner` | 3.7 | - |
| `beekeeper-studio` | 6.1.6 | nixpkgs | `beekeeper-studio` | 6.3.5 | - |
| `ghostty` | 1.4.0 | nixpkgs | `ghostty-bin` | 1.4.0 | - |
| `android-platform-tools` | 37.0.1 | nixpkgs | `android-tools` | 37.0.1 | - |
| `antigravity-cli` | 1.4.8 | nixpkgs | `antigravity-cli` | 1.5.29 | - |
| `ngrok` | 3.39.13 | nixpkgs | `ngrok` | 3.39.13 | - |
| `session-manager-plugin` | 1.2.896.0 | nixpkgs | `ssm-session-manager-plugin` | 1.2.792.0 | - |
| `font-symbols-only-nerd-font` | 3.5.1 | nixpkgs | `nerd-fonts.symbols-only` | 3.5.0 | - |
| `font-udev-gothic-nf` | 2.2.0 | nixpkgs | `udev-gothic-nf` | 2.2.0 | - |
| `activitywatch` | 0.14.1 | `apps.json` | `activitywatch` | 0.14.5 | nixpkgsはLinux用だけ |
| `audacity` | 4.0.1 | `apps.json` | `audacity` | 4.0.2 | nixpkgs版は開発元の署名がなく、更新のたびにマイクの許可が要る |
| `blender` | 5.2.3 | `apps.json` | `blender` | 5.3.1 | nixpkgs版は公式キャッシュになく、ビルドに数時間かかる |
| `drawio` | 32.8.0 | `apps.json` | `drawio` | 33.0.9 | nixpkgs版は作り直したもので、今より古い |
| `monitorcontrol` | 4.4.0 | `apps.json` | `monitorcontrol` | 4.4.0 | nixpkgs版は古く、開発元の署名がないのでアクセシビリティの許可が外れる |
| `obsidian` | 1.14.5 | `apps.json` | `obsidian` | 1.16.2 | nixpkgs版は包み直しで開発元の署名が壊れる |
| `raspberry-pi-imager` | v2.0.12 | `apps.json` | `raspberry-pi-imager` | 2.1.0 | nixpkgsはLinux用だけ |
| `superwhisper` | 3.4.0 | `apps.json` | `superwhisper` | 3.9.1 | nixpkgsに無い |
| `discord` | 0.0.427 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。自動更新を止めない。Nixに移すなら`discord`(nixpkgs) |
| `slack` | 4.53.304 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。自動更新を止めない。Nixに移すなら`slack`(nixpkgs) |
| `visual-studio-code` | 1.143.1 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。自動更新を止めない。Nixに移すなら`vscode`(nixpkgs) |
| `comfy` | 1.1.8 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。自動更新を止めない。Nixに移すなら`apps.json` |
| `figma` | 126.13.7 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。自動更新を止めない。Nixに移すなら`apps.json` |
| `loom` | 0.382.0 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。自動更新を止めない。Nixに移すなら`apps.json` |
| `notion` | 7.48.0 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。自動更新を止めない。Nixに移すなら`apps.json` |
| `telegram` | 13.5.0 | Homebrew | - | - | 外部の内容を表示し、自分で更新する。自動更新を止めない。Nixに移すなら`apps.json` |
| `zoom` | 7.2.5 (90525) | Homebrew | - | - | 外部の内容を表示し、自分で更新する。自動更新を止めない。Nixに移すなら`apps.json` |
| `1password` | 8.12.50 | Homebrew | - | 8.12.50 | パスワード管理。自動更新を止めない。ブラウザ連携が`/Applications`を前提にする |
| `arc` | - | 外した | - | - | Homebrewに記録だけが残り、アプリ本体がない |
| `aside` | 1.0.1022.1 | Homebrew | - | 2.0.2651.161 | ブラウザ。セキュリティ修正の自動更新を止めない |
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
| `docker-desktop` | 4.97.0 | Homebrew | - | 4.103.0 | 管理者権限のヘルパーを入れ、場所を`/Applications`に固定する |
| `granola` | 7.1018.0 | Homebrew | - | 7.971.5 | システム拡張。手で入れた今のアプリを、最初の切り替えでHomebrewの管理に入れる |
| `obs` | 33.0.3 | Homebrew | - | 33.0.3 | 仮想カメラのシステム拡張。`/Applications`以外では読み込まれない |
| `raycast` | 2.18.1.0 | Homebrew | - | 2.18.1.0 | nixpkgsは今より古く、暗号化されたデータベースを開けない可能性がある |
| `signal` | 8.32.0 | Homebrew | - | 8.39.3 | 履歴の鍵がキーチェーンにあり、署名の違うnixpkgs版では開けない可能性がある |
| `spark-app` | 3.34.0 | Homebrew | - | 3.3.2 | チェックサムが公開されておらず、Nixで固定できない |
| `termius` | 10.2.1 | Homebrew | - | 10.4.1 | 同上 |
| `android-commandlinetools` | 15859902 | Homebrew | - | 17093898 | 入れたSDKを自分のフォルダに置く。読み取り専用のNix storeでは動かない |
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
| mise | `pipx:ranger-fm` | 1.9.4 | `ranger` | 1.9.4-unstable-2026-11-26 |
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
| mise | `aqua:cantino/mcfly` | 0.9.4 | `mcfly` | 0.9.3 |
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
| mise | `supabase` | 2.122.0 | `supabase-cli` | 2.111.0 |
| mise | `docker-cli` | 29.9.2 | `docker-client` | 29.10.1 |
| mise | `cloudflared` | 2026.8.2 | `cloudflared` | 2026.11.1 |
| mise | `aqua:ipfs/kubo` | 0.43.0 | `kubo` | 0.43.2 |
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
| mise | `node` | 26.15.1 | `nodejs_26` | 26.15.0 |
| mise | `npm:node-gyp` | 13.0.1 | `node-gyp` | 13.1.0 |
| mise | `npm:pnpm` | 10.32.1 | `pnpm_10` | 10.34.7 |
| mise | `npm:serverless` | 3.40.0 | `dotfiles.serverless` | 3.40.0 |
| mise | `npm:aws-cdk` | 2.1131.0 | `aws-cdk-cli` | 2.1142.0 |
| mise | `npm:cdktf-cli` | 0.21.0 | `dotfiles.cdktf-cli` | 0.21.0 |
| mise | `npm:@graphprotocol/graph-cli` | 0.98.1 | `dotfiles.graph-cli` | 0.98.1 |
| mise | `npm:@metaplex-foundation/cli` | 0.0.13 | `dotfiles.metaplex-cli` | 0.0.13 |
| mise | `npm:@softwaretechnik/dbml-renderer` | 1.0.31 | `dotfiles.dbml-renderer` | 1.0.31 |
| mise | `npm:dev3000` | 0.0.59 | `dotfiles.dev3000` | 0.0.59 |
| mise | `npm:nodemon` | 3.1.14 | `nodemon` | 3.1.14 |
| mise | `npm:openclaw` | 2026.12.2 | `dotfiles.openclaw` | 2026.12.2 |
| mise | `npm:tsx` | 4.22.4 | `tsx` | 4.23.12 |
| mise | `npm:turbo` | 2.9.18 | `turbo` | 2.11.14 |
| mise | `npm:vercel` | 48.12.1 | `dotfiles.vercel` | 48.12.1 |
| mise | `npm:ntn` | 0.23.19 | `dotfiles.ntn` | 0.23.19 |
| mise | `npm:wrangler` | 4.151.3 | `dotfiles.wrangler` | 4.151.3 |
| mise | `npm:ctx7` | 0.5.12 | `ctx7` | 0.13.3 |
| mise | `npm:portless` | 0.15.11 | `dotfiles.portless` | 0.15.11 |
| mise | `python` | 3.14.10, 3.15.2 | `python3` | 3.14.10 |
| mise | `uv` | 0.13.5 | `uv` | 0.13.13 |
| mise | `pipx:cfn-lint` | 1.58.0 | `python3Packages.cfn-lint` | 1.43.3 |
| mise | `pipx:git-remote-codecommit` | 1.17 | `git-remote-codecommit` | 1.18 |
| mise | `pipx:snowflake-cli` | 3.31.0 | `snowflake-cli` | 3.33.0 |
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
| brew | `mysql-client` | 26.10.0 | `dotfiles.mysql-client` | 26.10.0.1 |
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
| brew | `ethereum` | 1.17.10 | `go-ethereum` | 1.17.11 |
| brew | `antoniorodr/memo/memo` | 0.6.0 | `dotfiles.memo` | 0.7.0 |
| brew | `microsoft/apm/apm` | 0.35.0 | `dotfiles.apm` | 0.40.3 |
| brew | `steipete/tap/remindctl` | 0.3.9 | `dotfiles.remindctl` | 0.4.0 |
| brew | `streamingfast/tap/substreams` | 1.25.0 | `dotfiles.substreams` | 1.28.0 |
| brew | `streamingfast/tap/substreams-sink-sql` | 4.13.1 | `substreams`に統合済み(`substreams sink postgres`) | - |
| brew | `libx11` | 1.8.14 | 不要。miseのffmpeg用 | - |
| brew | `libxcb` | 1.17.0 | 不要。miseのffmpeg用 | - |
| brew | `sdl2-compat` | 2.32.74 | 不要。miseのffmpeg用 | - |
| brew | `openssl@3` | 3.5.9 | 不要。miseのsheldonとsnowflake-cli用 | - |
| brew | `libyaml` | 0.2.5 | プロジェクトのdev shell | - |
| brew | `pkgconf` | 3.0.10 | `pkgconf` | 3.0.10 |
| brew | `cloud-sql-proxy` | 2.28.1 | `google-cloud-sql-proxy` | 2.25.3 |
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
