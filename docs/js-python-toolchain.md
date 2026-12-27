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

## pnpmの保存先と自動切り替え

Home Managerと[リンク復旧用のinstall.sh](../install.sh)は次の2ファイルをリンクします。初回のHome Manager適用前に、リンク先が通常ファイルなら内容を確認して別の場所に退避します。認証情報はリンク先に書きません。

| 版 | リンク元 | リンク先 |
| --- | --- | --- |
| pnpm 10 | [rc](../.config/pnpm/rc) | `~/.config/pnpm/rc` |
| pnpm 11 | [config.yaml](../.config/pnpm/config.yaml) | `~/.config/pnpm/config.yaml` |

`pnpm store path`で`~/.local/share/pnpm/store`配下の版別ディレクトリを確認します。

- pnpm 10は`rc`で`manage-package-manager-versions=false`にします。
- pnpm 11はグローバルの`config.yaml`で`pmOnFail`と`runtimeOnFail`を無視します。Fish、Zsh、ログインBashで`PNPM_CONFIG_PM_ON_FAIL=ignore`と`PNPM_CONFIG_RUNTIME_ON_FAIL=ignore`を設定します。CIでもmiseに任せるプロジェクトでは`pnpm-workspace.yaml`に`pmOnFail: ignore`と`runtimeOnFail: ignore`を指定します。

## worktree間の共有と整理

worktreeを多用する新規プロジェクトにはpnpmを推奨します。さらに共有する場合は、次の設定をプロジェクト単位で試します。依存関係の解決方法が変わるため、ビルドとテストを確認してから採用します。

- [pnpmの共有仮想ストア](https://pnpm.io/global-virtual-store)は`virtualStoreType: global`で有効にします。プロジェクト向けは実験的な機能です。
- [Bunの共有ストア](https://bun.com/docs/pm/global-store)は`bunfig.toml`の`[install]`で`linker = "isolated"`と`globalStore = true`を指定します。

不要なデータは必要に応じて`pnpm store prune`、`uv cache prune`、`bun pm cache prune`、対応版の`vp env clean`で整理します。`bun pm cache rm`は共有ストアも削除し、再インストールが必要になります。Macの容量整理用の`storage.py apply`が使用されていない`~/.npm/_npx`の整理と`uv cache prune`を行うため、ここでは定期実行を追加しません。
