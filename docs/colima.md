# Apple Silicon MacでColimaを使う

NixでColima、Docker CLI、Compose、Buildxを管理します。固定版のColimaはkrunkitをラッパーのPATHに含みます。Docker Desktopは新規セットアップで配布しません。すでにある`Docker.app`、コンテキスト、認証設定、VMとデータは保持します。

新規セットアップにこの構成を反映するには、Colimaを含むコミットで[セットアップリリース](setup-release.md)を公開します。

## Dockerプラグインを移行する

Home Managerは`$HOME/.docker/cli-plugins/docker-compose`と`docker-buildx`を管理します。`DOCKER_CONFIG`を別の場所に設定している場合、そのディレクトリのプラグインには手を加えません。管理したプラグインを使う例は`docker --config "$HOME/.docker" compose version`です。認証やコンテキストも指定したディレクトリから読み込まれるため、普段使う設定先を確認してください。

1. dotfilesのcloneで`sh scripts/colima-plugin-links.sh check`を実行します。既存の対象リンクやファイルがある場合、Home Managerも切り替え前に停止します。
2. 一時Nix環境から引き継ぐ場合は、`readlink "$HOME/.docker/cli-plugins/docker-compose"`と`readlink "$HOME/.docker/cli-plugins/docker-buildx"`で確認します。`docker-compose`は`$HOME/.local/state/colima-nix.*/roots/compose/bin/docker-compose`、`docker-buildx`は同じ形式の`roots/buildx/bin/docker-buildx`が対象です。
3. `sh scripts/colima-plugin-links.sh migrate`を実行します。2つの移行先を検査し、該当するリンク自体を`$HOME/.docker/.dotfiles-colima-plugin-backup/`へ移します。無関係なリンク、ファイル、切れたリンクに出会うと停止します。一時Nix rootは復旧に使うため残します。
4. 通常の`just build`、`just apply`で切り替え、`docker --config "$HOME/.docker" compose version`と`docker --config "$HOME/.docker" buildx version`で確認します。両方のプラグインの版表示はDockerデーモンなしで実行できます。

退避から切り替えが終わるまで、Docker Desktopなど対象リンクを書き換える処理との同時実行を避けてください。別の管理元のリンクや実ファイルを意図的に外す場合は、管理元と用途を確認し、別途`mktemp -d`などで作った自分の退避先へファイルやリンク自体を移してください。`mv -n`は既存の退避ファイルを保持します。後で同じ名前に戻せるよう、退避元と退避先を控えてください。

## 起動と停止

新規のdefaultプロファイルは`colima-local init`で初期化して起動します。Dockerランタイム、krunkit、4 CPU、8 GiB、`--mount-type sshfs`を使います。Colima 0.10.3のkrunkitではvirtiofsが9pに置き換わるため、sshfsを指定しています。[Colima 0.10.3のマウント実装](https://github.com/abiosoft/colima/blob/v0.10.3/environment/vm/lima/yaml.go#L342-L351)

新規プロファイルの設定先は`$XDG_CONFIG_HOME/colima/default/colima.yaml`です。`XDG_CONFIG_HOME`未設定時のMacでの既定は`$HOME/.colima/default/colima.yaml`です。既存の`COLIMA_HOME`または`$HOME/.colima`がある場合はColimaの優先順位に従います。新規初期化は対象プロファイルやLimaインスタンスが存在すると停止します。既存プロファイルでVM種別を変える場合は、設定とデータのバックアップを取った上で個別に計画してください。

通常の端末では、既存プロファイルを`colima-local start`で起動し、`colima-local stop`で停止します。起動では`--ssh-config=false`と`--ssh-agent=false`を指定し、既存の`colima.yaml`を保存し直しません。Colimaが作成・削除するDockerコンテキストはコマンドごとの一時ディレクトリに隔離します。`--activate=false`により、Docker接続先の既定は変わりません。

自動実行の終了時に同じセッションの子プロセスを終了する環境では、Limaの外部ドライバが終了し、後の停止が滞ることがあります。ドライバを実行元のセッションから分けるには、`setsid`が利用できる環境で`setsid colima-local start`を使います。macOSでは、Nixで導入したBunを使って別セッションで起動できます。

```sh
bun --config=/dev/null --no-env-file --no-install -e '
  import { constants } from "node:os";
  const child = Bun.spawn(["colima-local", process.argv[1]], {
    detached: true, stdin: "inherit", stdout: "inherit", stderr: "inherit",
  });
  const code = await child.exited;
  const signal = child.signalCode;
  process.exitCode = signal === null ? code : -(typeof signal === "number" ? signal : constants.signals[signal]);
' -- start
```

初回は上記の`start`を`init`に置き換えます。

実行元が別セッションのプロセスも終了する環境では、処理終了後も動く通常端末か常駐ジョブから起動します。自動実行元が終了してから、別の端末で`colima --profile default status`とColimaソケット宛ての`docker version`で動作を確認します。続けて通常の`colima-local stop`、再起動、ソケット宛ての`docker version`が通ることを確認します。

## Dockerの接続先を選ぶ

Colimaのソケットはdefaultプロファイル直下の`docker.sock`です。`colima-local socket`で設定先に対応するパスを表示します。接続先はコマンドごとに指定できるので、普段使うコンテキストを変更する必要はありません。

```sh
# Colima
env -u DOCKER_HOST -u DOCKER_CONTEXT docker --host "unix://$(colima-local socket)" version
# Docker Desktopの既存コンテキスト(名前がdesktop-linuxの場合)
env -u DOCKER_HOST -u DOCKER_CONTEXT docker --context desktop-linux version
```

既存の接続先は`docker context ls`の`DOCKER ENDPOINT`列や`docker context inspect desktop-linux --format '{{.Endpoints.docker.Host}}'`で調べられます。`DOCKER_HOST`、`DOCKER_CONTEXT`、`DOCKER_CONFIG`が設定されている場合はその値も確認します。

`/var/run/docker.sock`を直指定するツールは、Dockerのコンテキストを切り替えても接続先が変わりません。Docker Desktop向けの既存ソケットやリンクはそのまま使えます。ColimaでComposeを動かす場合は、上の`--host`付きの`docker`に`compose`を続けます。旧`docker-compose`は別の実行ファイルなので、既存ジョブで必要な場合はそのコマンドが使うソケットを個別に確認してください。

Docker Desktop用のコンテキストから接続するにはDocker Desktopが動いている必要があります。`credsStore`や`credHelpers`に`desktop`が設定されている場合、Colimaでイメージを取得するときもDocker Desktopが提供する`docker-credential-desktop`が必要になることがあります。既存の認証設定はこの移行で書き換えません。

## データと戻し方

VM内のDB、Dockerボリューム、イメージはNixの管理対象外です。DBのダンプとボリュームのバックアップは別途管理し、VMごとに復元手順を確認してください。Docker DesktopとColimaのボリュームは別のVMにあります。切り替えやロールバックでVMやデータを削除する必要はありません。

1. Colimaを起動している場合は、`colima-local stop`で停止します。Docker Desktopに接続する操作では上の`--context`指定を使います。
2. `just rollback`で導入前の世代に戻すか、Nixの宣言を元に戻してビルド・適用します。Home ManagerのCompose/Buildxリンクが外れたことを確認します。
3. 同じ版の移行スクリプトで`sh scripts/colima-plugin-links.sh restore`を実行します。退避リンクがある場合だけ元の場所へ戻し、復旧先が埋まっていれば停止します。個別に退避したリンクやファイルも、復旧先が空いていることを確認してから`mv -n`で戻します。
4. `readlink`で元のリンク先を、必要に応じて`docker compose version`と`docker buildx version`で復旧後の版を確認します。
