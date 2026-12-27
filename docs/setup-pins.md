# READMEのセットアップを更新する

READMEのコマンドは`scripts/start-pins.json`のOS別コミットから生成します。ハッシュの対象はそのコミットのGit blobです。WindowsはPowerShellスクリプト、Unixスクリプト、wingetの宣言を同じコミットから取得し、3つとも検証してから起動します。

1. `start/`を変更したら`bun scripts/start-files.ts --write`で作業ツリーのWindows依存ファイルのハッシュを更新します。この段階ではREADMEの配布元を維持します。
2. 変更がmainに入り、対象OSのSystemジョブが成功したら`git fetch origin main`でコミットを取り込みます。
3. トピックブランチで`bun scripts/start-files.ts --pin <mac|linux|windows> <System-run-ID>`を実行します。コマンドはmainのSystem実行を読み、Macのビルド、Linuxのx86_64・aarch64、WindowsのWindows側とWSL側について、選んだOSに必要なジョブとセットアップ手順の成功を確認します。
4. `just check`を実行し、固定コミットと生成されたコマンドの差分をPRでレビューします。入れ替えが済むまで利用者は前の固定コミットを使えます。

`just check`はREADMEを固定コミットのファイルと照合します。ローカルに固定コミットがない浅いcloneでは、先に履歴を取得してください。
