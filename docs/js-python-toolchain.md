# JavaScriptとPythonの版管理

共通のランタイムとCLIは[Nix](../nix/tools.nix)で管理します。`npm i -g`は使いません。特定のプロジェクトだけで使うCLIはmiseの`npm:`で固定します。

## プロジェクトの指定版を使う

[miseの設定](../.config/mise/config.toml)で次の指定を読みます。同じ版を複数箇所に書く必要はありません。

| 対象 | 版の指定 |
| --- | --- |
| Node.js | `.node-version`、`.nvmrc`、`.tool-versions`、`mise.toml` |
| Python | `.python-version`、`.tool-versions`、`mise.toml` |
| pnpm、Bun、Yarn | `.tool-versions`、`mise.toml`、または`package.json`の`packageManager`や`devEngines.packageManager` |

Pythonの仮想環境と依存関係はuvで管理します。uvのツールが参照しているPythonは残します。

JavaScriptのパッケージマネージャーはプロジェクトごとに1つ選び、既存のロックファイルを使います。Corepackは使いません。プロジェクトの内外で`type -a node npm pnpm bun deno`と`mise current`を比較します。miseのshimと未導入の指定版を扱う`guard`がNixより先に並ぶのは意図した動作です。

`~/.vite-plus/bin/vp`があればHome Managerが`vp env off`を実行します。システムのツールが見つからない場合はVite+の管理版に戻ります。あとからVite+を導入した場合も同じコマンドを実行します。

### macOSで特定のmise版PythonにNixのCAを適用する

mise版CPythonの既定CAでHTTPSの証明書を検証できない場合は、検証済みのdotfilesチェックアウトのルートで、対象の実バージョンを指定します。たとえば3.15.2では次のとおりです。別worktreeでもその場で実行できます。

```sh
/run/current-system/sw/bin/bun --no-env-file scripts/mise-python-ca.ts status 3.15.2
/run/current-system/sw/bin/bun --no-env-file scripts/mise-python-ca.ts apply 3.15.2
/run/current-system/sw/bin/bun --no-env-file scripts/mise-python-ca.ts remove 3.15.2
```

対象はmiseデータディレクトリの`installs/python/<X.Y.Z>`にある、実体が確認できるmacOS版CPythonです。`MISE_DATA_DIR`で分離したインストールも指定できます。版のエイリアス、別の場所を指すリンク、通常のディレクトリ構成と異なるインストールはエラーになります。

`apply`は対象の標準ライブラリに`sitecustomize.py`を追加します。CAの既定値を使うPythonのSSLコンテキストだけが`/etc/ssl/certs/ca-certificates.crt`を読み込みます。ファイルはroot所有で書き込み不可のNixストア内のCAバンドルに解決でき、証明書を読み込める必要があります。実行中に利用できなくなった場合はPythonの既定の検証に戻ります。`SSL_CERT_FILE`や`SSL_CERT_DIR`は空文字でも明示指定として優先します。pip、Requests、curlやコード側で個別に指定したCAもそのまま使えます。CAの選択に`NIX_SSL_CERT_FILE`は使いません。環境変数の書き換えがないため、別のツールを子プロセスで起動しても、そのツールが使うCAは従来どおりです。

Pythonの実行ファイルや既存の`ssl.py`はそのままです。既存または編集済みの`sitecustomize.py`やリンクがあれば停止します。`apply`は見つけられるベース・ユーザーのsite-packagesの同名フックも確認します。プロジェクトや個別のvenv内の同名フックは事前確認の対象外です。先にある`PYTHONPATH`上のフックが選ばれるとこの機能は読み込まれず、逆にベースstdlib側が先ならvenvやユーザーの同名フックは読み込まれません。`-S`で起動する場合も対象外です。

ベースを参照する既存のvenvはそのまま使えます。Pythonの再導入や版の更新後は、対象の版を指定して改めて`status`と`apply`を実行します。戻す場合は適用時と同じリビジョンのチェックアウトで`remove`を実行し、Pythonを起動し直してください。`remove`は元の生成内容と完全に一致するファイルだけを削除し、削除済みの場合は成功します。Nixの再適用は不要です。

## pnpmの保存先と自動切り替え

pnpmのグローバル設定には認証情報が書き込まれることがあります。`~/.config/pnpm/`と`~/.npmrc`は各ユーザーのホームに置き、公開リポジトリにはリンクしません。既存の設定ファイルを退避する必要はありません。

Fish、Zsh、ログインBashでは`XDG_CONFIG_HOME`を`$HOME/.config`にそろえます。ストアの保存先と版の自動切り替えは[Fish](../.config/fish/conf.d/01_env.fish)と[Zsh・Bash](../.config/mise/path.sh)の環境変数で指定します。

| 版 | 保存先の環境変数 | miseに版の選択を任せる設定 |
| --- | --- | --- |
| pnpm 10 | `npm_config_store_dir` | `npm_config_manage_package_manager_versions=false` |
| pnpm 11 | `PNPM_CONFIG_STORE_DIR` | `PNPM_CONFIG_PM_ON_FAIL=ignore`、`PNPM_CONFIG_RUNTIME_ON_FAIL=ignore` |

`pnpm store path`で`~/.local/share/pnpm/store`配下の版別ディレクトリを確認します。pnpm 11のプロジェクトでCIでもmiseに任せる場合は、`pnpm-workspace.yaml`に`pmOnFail: ignore`と`runtimeOnFail: ignore`を指定します。

## worktree間の共有と整理

worktreeを多用する新規プロジェクトにはpnpmを推奨します。さらに共有する場合は、次の設定をプロジェクト単位で試します。依存関係の解決方法が変わるため、ビルドとテストを確認してから採用します。

- [pnpmの共有仮想ストア](https://pnpm.io/global-virtual-store)は`virtualStoreType: global`で有効にします。プロジェクト向けは実験的な機能です。
- [Bunの共有ストア](https://bun.com/docs/pm/global-store)は`bunfig.toml`の`[install]`で`linker = "isolated"`と`globalStore = true`を指定します。

不要なデータは必要に応じて`pnpm store prune`、`uv cache prune`、`bun pm cache prune`、対応版の`vp env clean`で整理します。`bun pm cache rm`は共有ストアも削除し、再インストールが必要になります。Macの容量整理用の`storage.py apply`が使用されていない`~/.npm/_npx`の整理と`uv cache prune`を行うため、ここでは定期実行を追加しません。
