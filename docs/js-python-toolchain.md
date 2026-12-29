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

### macOSでmise版PythonのHTTPS証明書を検証する

mise版CPythonが使う既定のCAファイルに接続先のルート証明書がない場合は、dotfilesのルートで次を実行します。既存のインストールに適用でき、Nixの再ビルドやシェルの再起動は不要です。

```sh
/run/current-system/sw/bin/bun --no-env-file .config/mise/mise-python-ca.ts status
/run/current-system/sw/bin/bun --no-env-file .config/mise/mise-python-ca.ts apply
```

パッチは各mise版CPythonの`ssl.py`に追記します。macOSで`ssl`を読み込む時点で`SSL_CERT_FILE`と`SSL_CERT_DIR`がどちらも未設定か空の場合、実在する`NIX_SSL_CERT_FILE`、次いで`/etc/ssl/certs/ca-certificates.crt`を候補にします。証明書とホスト名の検証は通常どおりです。`sitecustomize`や`usercustomize`は通常どおり読み込まれ、pipやRequestsなどのCA設定も保持されます。変更された`SSL_CERT_FILE`は、そのPythonプロセスと環境を引き継ぐ子プロセスに届きます。

`mise install`や`mise exec`が新しいPythonを導入すると、グローバルの`postinstall`フックが適用します。フックを無効化した場合や再インストール後に`status`が`unpatched`なら、`apply`を実行します。

元に戻すには、変更を取り消す前に次を実行し、起動済みのPythonプロセスを終了します。以後の自動適用も止める場合は、グローバルのmise設定からこの`postinstall`を削除するか、この変更を取り消します。

```sh
/run/current-system/sw/bin/bun --no-env-file .config/mise/mise-python-ca.ts remove
```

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
