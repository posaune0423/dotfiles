# 自分で更新するアプリを、Nixで1回だけ置く

ブラウザやSlackのように自分で更新するアプリを、Nixが`/Applications`に1回だけ置き、そのあとの更新はアプリに任せる仕組みです。Homebrewのcaskの代わりになります。対象は19個で、一覧は`nix/packages/seeds.json`です。

> [!IMPORTANT]
> まだ有効にしていません。`stages.seedApps`を`true`にすると有効になります。決めるのはオーナーです。

## 動き

切り替え(`just apply`)のたびに、`dotfiles-seed place`が普通のユーザーの権限で動きます。

1. 同じ名前のもの(リンク切れも含む)が`/Applications`にあるか、同じバンドルIDのアプリが`/Applications`か`~/Applications`にあれば、何もしません。上書き、版の変更、削除はしません。
2. 無いアプリだけを、開発元のURLからSHA-256を固定してダウンロードします。
3. 開発元のDeveloper ID署名、チームID、バンドルID、Appleの公証を確かめます。1つでも違えば置きません。
4. `/Applications`の中の一時フォルダにコピーし、時刻を今にして、もう一度検査してから、名前の変更で置きます。その間に同じ名前のアプリができていれば、置かずに失敗します。

- 署名には手を加えません。持ち主は今のユーザーなので、アプリ自身の更新が動きます。
- 時刻を直すのは、Nix storeのファイルが1970年の日付を持つためです。そのままだと、macOSがアプリの更新に気付かず、起動を断ることがあります([nix-darwinのissue 1842](https://github.com/nix-darwin/nix-darwin/issues/1842))。
- 失敗したアプリは名前を表示して飛ばし、残りと切り替えは続けます。
- アプリはシステムの構成に含めません。すでに入っているMacでは何もダウンロードせず、古いURLが消えてもビルドは壊れません。
- 有効にすると、切り替えのときに`Brewfile`の該当行を飛ばします。`Brewfile`からは消しません。

```sh
nix run '.#dotfiles-seed' -- plan           # 何をするかを見る。何も変えない
nix run '.#dotfiles-seed' -- check signal   # 置かずに、ダウンロードと検査だけをする
```

2026-12-27に今のMacで`plan`を実行し、19個すべてが`[keep]`になりました。このMacで有効にしても、アプリは変わりません。

## 一覧を新しく保つ

```sh
just update seeds        # 19個のうち18個をまとめて上げる
just update seed/signal  # 1つだけ上げる
just update nixpkgs      # Google Chrome(nixpkgsが版ごとのURLを固定している)
```

版はHomebrewの公式APIから取ります。Orcaだけは開発元のGitHub Releasesからです。公開から6時間たった版を選びます。

**月に1回と、新しいMacを設定する直前に実行してください。** 自動では上がりません。版が古くても、置いたあとにアプリが自分で上がるので困りません。困るのは、開発元が古いファイルを消したときです。2026-12-26と27に、過去の版のURLを調べました。

| アプリ | 消えていた版 | 残っていた版 |
|---|---|---|
| Raycast | 14、30、60、90日前 | 180日前 |
| Telegram | 30日前より古いもの | 14日前 |
| 1Password、ChatGPT、Claude、Discord、Docker Desktop、Figma、Granola、Notion、OBS | - | 90日前と180日前 |
| Signal | - | 180日前 |

SlackはどのURLも403を返し、消えたのかを判断できませんでした。Firefox、Spark、Dia、Cursor、Orca、Chromeの古い版は調べていません。

CIは、`seeds.json`か定義が変わったPRで全部をダウンロードして検査します。リンク切れだけを調べたいときは、CIを手で実行します。

caskの中身が別の名前のアプリに変わったときは、`nix-bump`が止まります。同じアプリだと確認したら、`nix/packages/seeds.json`の`app`を新しい名前に変え、前の名前を`formerly`に残してから更新をやり直します。

## 更新をアプリに任せる弱点

**開かないアプリは古いままになります。** 2026-12-27の今のMacでは、次のアプリが自分では上がっていませんでした。

| アプリ | 入っている版 | 最新版 |
|---|---|---|
| Firefox | 158.0.1 | 162.0.2 |
| Signal | 8.32.0 | 8.39.3 |
| Docker Desktop(起動中) | 4.97.0 | 4.103.0 |

Docker Desktopは現在の初回配置とBrewfileの対象から外れています。引き続き使う場合の接続先と認証の扱いは[Colimaの手順](colima.md)を参照してください。

Homebrew側にインストール記録が残っているアプリは、`just update-homebrew`の`brew upgrade --greedy`でも更新されます。この更新を続ける間は、記録を残したまま`stages.seedApps`を有効にします。

## 対象と、外したもの

次の点を直して入れました。

- `google-chrome`: Homebrewの定義にはチェックサムがありません。nixpkgsが、Googleの版ごとのURLとハッシュを持っています。
- `grok-build-app`: caskが入れるのは`Grok Build.app`ですが、バンドルIDはCursorと同じです。今のMacの`Cursor.app`を入っているものとして扱います。

## Homebrewの記録だけを外す

`brew uninstall`は使えません。アプリの本体も消します。`/opt/homebrew/Caskroom/<名前>`を別の場所に移すと、記録だけが外れます。

一時フォルダに入れた別のHomebrew(7.0.21)と`monitorcontrol`で確かめました。

| 操作 | アプリ | 設定ファイル | `brew list --cask` |
|---|---|---|---|
| 記録のフォルダを移す | そのまま(ファイル番号、時刻、権限も同じ) | そのまま | 出ない |
| 記録のフォルダを戻す | そのまま | そのまま | 出る |
| `brew uninstall --cask` | **消えた** | そのまま | 出ない |

記録を移したあと、`brew upgrade --greedy`はそのアプリを対象にせず、`brew uninstall`は「入っていない」と断りました。

手順です。`stages.seedApps`を有効にして切り替えたあとに、1つのアプリで試してから残りを行います。今のMacではまだ実行していません。

```sh
kept=~/caskroom-kept
mkdir -p "$kept"
mv "$(brew --caskroom)/signal" "$kept/"
ls -d /Applications/Signal.app
brew list --cask | grep -x signal   # 何も出なければ外れている
```

- 戻すには`mv "$kept/signal" "$(brew --caskroom)/"`。
- `cursor`は`grok-build-app`へのリンクなので、一緒に移します。
- `firefox`と`obs`のコマンドは記録のフォルダの中にあり、移すと切れます。`/opt/homebrew/bin`の2つのリンクも消します。`cursor`と`orca`は、Nixが同じ名前のコマンドを用意します。
- 記録を外したあとに`brew bundle --global`を手で実行しないでください。`Brewfile`に行が残っているので、Homebrewが既存のアプリをもう一度管理に入れようとします(`--adopt`)。Homebrewをやめると決めたら、`Brewfile`の行も消します。

## 残りをNixで入れられるか

有効にしたあとHomebrewに残るのは、cask6個と`tailscale`です。

pkg形式のものは、固定したpkgの署名を確かめ、切り替えのとき(rootで動く)に`/usr/sbin/installer`で入れる方法が考えられます。`pkgutil`の受領記録がなければ1回だけ実行する形です。nix-darwinにこの機能はなく、自作になります。共通の欠点は次のとおりです。

- 開発元のスクリプトがrootで動きます。中身はNixの管理の外で、取り消せません。
- 途中で失敗すると、中途半端に残ることがあります。
- 消すときは手作業です。
- ドライバーや入力メソッドの許可は、どの方法でも手で行います。

2026-12-27に、Logi Options+以外はpkgを展開して中のスクリプトを読みました。実際のインストールは試していません。

| 残り | 固定できるか | 署名と公証 | Nixで入れる方法 | 欠点 |
|---|---|---|---|---|
| `zoom` | できる | あり(BJ4HAAB9B3) | pkgを実行 | `ZoomDaemon`をrootで入れる |
| `nordvpn` | できる | あり(W5W395V82Y) | pkgを実行 | スクリプトが動作中のNordVPNを強制終了し、古いヘルパーと前のアプリを消す。入っていないMacだけで動かす必要がある |
| `karabiner-elements` | できる | あり(G43BCU2T37) | pkgを実行 | dmgの中のpkgを取り出す。動作中のKarabinerを強制終了し、サービスを登録し直す。nix-darwinのモジュールは15.7.0用で、17系の設定と合わない |
| `azookey` | できる | あり(9S3UXHYP65) | pkgを実行 | 自分で更新するかは未確認。pkgの版が`0`なので、受領記録から版がわからない |
| `blackhole-2ch` | できる | あり(Q5C99V536K) | pkgを実行 | 自分では更新しない。nixpkgsの0.7.1はソースから作るので開発元の署名がなく、`/Library`へのコピーも自作になる |
| `logi-options+` | **できない** | あり(QED4VVPZWA) | なし | URLが1つだけ。中身は小さなインストーラーで、本体は実行時に取得する見込み。固定しても本体は固定できない |
| `tailscale` | できる | - | `stages.tailscaled`(用意済み) | リモート接続が一度切れる。[移行手順](nix-migration.md)の手順7 |

App Storeの7個も、今は`brew bundle`が`mas`を呼んで入れています。`mas`はnixpkgsにあるので、呼び出しを自作すればHomebrewは要りません。

Homebrewを0にする作業は、続きのPRで行います。

## 入手元ごとの数

| 入手元 | 今 | `stages.seedApps`を有効にしたあと |
|---|---|---|
| Nixで1回だけ置き、アプリが更新 | 0 | 19 |
| Nixで版を固定(nixpkgs 2、`apps.json` 6) | 8 | 8 |
| Homebrewのcask | 25 | 6 |
| Homebrewのformula | 1 | 1(`tailscale`) |
| App Store | 7 | 7 |

## 自動更新のPR(#51)との関係

[#51](https://github.com/posaune0423/dotfiles/pull/51)は、Nixで固定したアプリの新しい版を自動で入れる仕組みです。

- 要らなくなるもの: 6個のうち5個(Zoom以外)を`~/Applications/Nix Apps`で更新する部分。この方法なら、アプリが自分で更新します。
- 役に立つもの: `apps.json`の6個の版を自動で上げる部分。`seeds.json`を月に1回上げる処理も、同じワークフローに足せます(未実装)。
- Zoomは、アプリだけを取り出す#51の方法か、Homebrewに残すかの二択です。

#51で追加した署名検査を使うため、#51を先にマージします。#52の差分は初回設置の機能だけです。
