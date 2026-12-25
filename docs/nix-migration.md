# mise・Homebrew・NixをNixにまとめる移行手順

CLIツール、dotfileのリンク、macOSの設定、ネットワーク設定、ログイン時に動くサービスを、`flake.nix`と`flake.lock`だけで決まる状態にします。Homebrewには、flakeが読む`Brewfile`に書いたcaskとApp Storeのアプリ、まだ移せない`tailscale`だけを残します。

> [!IMPORTANT]
> このブランチは、手順1と2が終わるまで`main`にマージしたりpullしたりしないでください。`~/.config/mise`などはcloneへのリンクなので、pullした時点でmiseのグローバルツールの宣言が消えます。

## 仕組み

| 対象 | 宣言する場所 |
|---|---|
| CLIツール | `nix/tools.nix` |
| nixpkgsに無いツール、当日中に更新したいツール | `nix/packages/` |
| dotfileのリンク | `nix/home/links.nix` |
| macOSとRaycastの設定 | `.config/macos/defaults.conf`、`.config/raycast/defaults.conf`(flakeが読む) |
| ネットワーク設定 | `.config/macos/network/`(flakeが読む) |
| ログイン時のサービス | `nix/home/openclaw.nix`、`nix/darwin/` |
| caskとApp Store | `.config/homebrew/Brewfile`(flakeが読む) |

- スクリプトやサービスからは`/run/current-system/sw/bin/<ツール>`を使います。版が変わってもパスは変わりません。
- リンク先はNix storeではなくcloneです。Neovim、Karabiner、VS Codeなどが自分の設定ファイルを書き換えるためです。
- macOSのアカウント名と、公開できないサービスはリポジトリに置きません。`just nix-build`が`--impure`でアカウント名を読み、`~/.config/dotfiles-private/darwin.nix`があれば取り込みます。
- 秘密情報はflakeに書きません。Nix storeはこのMacの全ユーザーが読めます。OpenClawは、起動時に今のenvファイルを読みます。

### miseのshimをPATHの先頭に残す理由

仕事用リポジトリには`.tool-versions`や`mise.toml`で版を指定しているものがあり、このPRでは変更できません。グローバルの宣言を空にしたmiseのshimは、プロジェクトに指定があればその版を使い、無ければPATHの後ろにあるNixのツールを実行します。2026-12-25に、実際のshimで両方の動きを確認しました。

shimが後ろのツールを見つけるには、PATHに`/run/current-system/sw/bin`が必要です。PATHを自分で組み立てるスクリプトは手順2で直します。

## 更新のしかた

| やりたいこと | コマンド |
|---|---|
| nixpkgsのツールをまとめて更新 | `just nix-update` |
| `nix/packages`のツールを1つ更新(公開から3日以上たった版) | `just nix-bump codex` |
| 当日中のセキュリティ修正を入れる | `just nix-bump codex --now` |
| 版を指定する、古い版に戻す | `just nix-bump codex --version 0.177.4` |
| ビルドして差分を見る | `just nix-build` |
| 有効にする | `just nix-switch` |
| 1つ前に戻す | `just nix-rollback` |

codex、wrangler、vercel、openclaw、claudeは`nix/packages`にあり、nixpkgsの更新を待たずに上げられます。npmのツールは`package-lock.json`のハッシュで取得し、インストールスクリプトは実行しません。Claude Codeは自動更新が止まるので、更新は`just nix-bump claude-code`で行います。

`npm install -g`はNix storeに書き込めないため失敗します。ツールは`nix/tools.nix`か`nix/packages`に足してください。

## 切り替え手順

どの手順も、終わったら確認してから次へ進みます。手順5から7は互いに独立しています。

### 1. 有効にする(PATHはまだmiseのまま)

```sh
sudo cp -p /etc/bashrc /etc/bashrc.before-nix-darwin && sudo rm /etc/bashrc
sudo mv /etc/shells /etc/shells.before-nix-darwin
sudo mv /etc/pam.d/sudo_local /etc/pam.d/sudo_local.before-nix-darwin
just nix-build
just nix-switch
```

- 3つのファイルはこのMacで変更されていて、nix-darwinが中身を知らないため、退避しないと有効化が何も変えずに止まります。中身(Nixの読み込み、fish、sudoのTouch ID)は新しい設定に引き継いであります。
- このブランチのworktreeで実行します。リンクはこれまでと同じcloneを指すので、シェルの動きは変わりません。
- Homebrewは宣言済みで足りないものだけを入れます。更新と削除はしません。
- 確認: `/run/current-system/sw/bin/node --version`、新しいターミナルでのログイン、`sudo -k; sudo true`でのTouch ID、`tailscale status`、別の端末からのSSH。
- 戻し方: `sudo /run/current-system/sw/bin/darwin-uninstaller`のあと、`.before-nix-darwin`を元の名前に戻し、`sh ./install.sh --no-update`でリンクを張り直します。

### 2. 固定パスを書き換える

`just mise-paths`が出すファイルの`~/.local/share/mise/installs/.../bin/<ツール>`と`~/.local/share/mise/shims/<ツール>`を、`/run/current-system/sw/bin/<ツール>`に変えます。PATHにshimsを入れているスクリプトには`/run/current-system/sw/bin`を足します。Orcaの自動化のプロンプトにも同じパスがあり、`orca automations list --json`で探せます。

- 確認: 書き換えたジョブを1回ずつ動かす。
- 戻し方: 元のパスに戻す。miseのファイルはまだ残っています。

### 3. シェルをNixに切り替える(このPRをマージしてcloneでpull)

- 確認: 新しいターミナルで`node --version`と`command -v jq`、版指定のある仕事用リポジトリで`node --version`。
- 戻し方: マージをrevertしてpullする。miseの宣言とPATHが元に戻ります。

### 4. 重複したClaude Codeを外す

`~/.local/bin/claude`は自動更新する別の版です。`claude --version`がNixの版になったことを確認してから外します。

- 戻し方: 公式のインストーラーで入れ直す。

### 5. OpenClaw

`stages.openclaw`を`true`にし、次を実行します。

```sh
launchctl bootout gui/$(id -u)/ai.openclaw.gateway
mv ~/Library/LaunchAgents/ai.openclaw.gateway.plist ~/.openclaw/backups/
just nix-build && just nix-switch
```

- `openclaw gateway uninstall`は使いません。秘密情報の入ったenvファイルを残すためです。
- 今後は`openclaw gateway install`と`openclaw update`を使いません。plistがmise用の内容に戻ります。
- 確認: `openclaw gateway status`とチャットへの返信。
- 戻し方: `stages.openclaw`を`false`にして切り替え、退避したplistを戻して`launchctl bootstrap gui/$(id -u) <plist>`。

### 6. tailscaled

リモート接続が切れる可能性があるので、Macの前にいるときに行います。ログイン状態は`/Library/Tailscale`にあり、Homebrew版とNix版が同じ場所を使うので、再ログインは要らない見込みです。

```sh
sudo cp -Rp /Library/Tailscale /Library/Tailscale.backup
sudo brew services stop tailscale
sudo mv /etc/resolver/ts.net /etc/resolver/ts.net.before-nix-darwin   # 残っている場合だけ
# stages.tailscaled = true
just nix-build && just nix-switch
```

- 確認: `tailscale status`、別の端末からのSSH、再起動後にもう一度SSH。Nix版は`/nix`のマウントを待って起動するので、再起動後の確認は省けません。
- 確認が終わるまでHomebrewの`tailscale`は消しません。
- 戻し方: `stages.tailscaled`を`false`にして切り替え、`sudo brew services start tailscale`。状態が壊れたら`/Library/Tailscale.backup`を戻します。

### 7. ネットワーク設定

`active-profile`は`balanced-ethernet`ですが、2026-12-25時点のMacは標準の値のままで、7項目すべてが違います。`stages.networkProfile`を`true`にすると、起動のたびに適用されます。

- 確認: `./scripts/macos-network.sh status`。
- 戻し方: `stages.networkProfile`を`false`にして切り替え、再起動。

### 8. PostgreSQLのデータを保存する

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

- v17のフォルダは、Nixの`postgresql_17`でもそのまま開けます。
- 戻し方: フォルダには手を付けていないので不要です。

### 9. 使わなくなったものを消す

ここまでが数日問題なく動いてから行います。`just mise-paths`が何も出さないことが条件です。

- 確認: `just nix-build`が通り、普段の作業とサービスが動く。
- 戻し方: Homebrewは`brew install <formula>`(`postgresql@14`を除く)。miseは、マージ前の`.config/mise/config.toml`を戻して`mise install`。

## 消えるもの

手順9で、オーナーの了承を得てから消します。

- miseのグローバルツールとランタイム: `~/.local/share/mise/installs`(全体で16GB)。仕事用リポジトリが指定する版は、次に使うときにmiseが入れ直します。
- Homebrewのformula: 下の表で移行先がNix、または「不要」のもの。
- Homebrewのtap: `antoniorodr/memo`、`microsoft/apm`、`steipete/tap`、`streamingfast/tap`。
- `nix profile`に入れた`comma`。`nix/tools.nix`に移りました。
- PostgreSQLのデータフォルダは消しません。

## オーナーが決めること

1. ネットワーク設定を適用するか、`active-profile`を今の値と同じ`apple-default`に変えるか。
2. tailscaledをNixに移すか。移すと、`/nix`がマウントできないときにリモート接続もできなくなります。リモート接続を優先するなら、Homebrewに残します。
3. Apache Sparkを使っているか。今回は外しました。
4. `serverless` v3(保守終了、既知の脆弱性あり)と`cdktf-cli`(開発終了)を使い続けるか。今回は残しました。
5. ホームの`.tool-versions`にある`dojo`と`scarb`を使っているか。nixpkgsに無く、今もmiseから動きます。
6. nixpkgsで版が下がるもの: `mysql-client`、`cfn-lint`、`supabase`、`aws`、`watchexec`、`cloud-sql-proxy`、`shellcheck`、`mcfly`、`cmark-gfm`、Node(1つ前のパッチ)。困るものは`nix/packages`に移します。
7. 標準のPythonを3.15から3.14に下げてよいか。gsutilが3.15に対応していないためで、`python3.15`も入ります。

## プロジェクトの道具

自分のリポジトリでは`nix flake init -t github:posaune0423/dotfiles`でdev shellを足し、`direnv allow`で有効にします。`cv`と`dotagents`には既にflakeがあるので変えません。仕事用リポジトリは今のままmiseで動きます。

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
| mise | `terraform` | 1.17.0 | `terraform` | 1.17.3 |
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
| mise | `npm:@openai/codex` | 0.177.4 | `dotfiles.codex` | 0.177.4 |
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
| brew | `libpq` | 18.6_2 | `postgresql_17` | 17.12 |
| brew | `mysql-client` | 26.10.0 | `mysql84` | 8.4.11 |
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

`claude`は`nix/packages`、`fish`、`starship`、`comma`は`nix/tools.nix`に入れました。ログインシェルは`/usr/local/bin/fish`のままです。`/nix`がマウントできないときでもログインできるようにするためです。`~/.local/bin`、`~/.cargo/bin`、`~/.vite-plus/bin`にあるそのほかのツールは、今回の対象に含めていません。
