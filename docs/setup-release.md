# セットアップのリリース

READMEの1行は、最初のリリースが公開されると使えます。GitHubの`releases/latest/download`からOSに合う入口を取得し、検証済みのdotfilesとdotagentsをセットアップします。入口には両リポジトリのコミットとGitツリーのSHA-256、後続ファイルのSHA-256が入ります。Windowsは入口をSHA-256ごとのファイルに保存し、再起動前と同じ入口とコミットの取得物を再検証します。

最初の入口はHTTPSとリポジトリのGitHubアカウントを信頼します。READMEと行内のハッシュを同じアカウントから取得する場合も前提は同じです。短いUnixコマンドはcurlの終了コードをshへ渡さず、最初の取得にHTTPS限定のリダイレクト指定を付けません。入口の最後の閉じ括弧まで受信できない場合はセットアップを開始しません。後続の取得ではHTTPSだけを許可し、ハッシュが一致したファイルを使います。curlのない最小Linuxイメージは対象外です。

`latest`は新版の公開で切り替わります。同じ版を調べる場合はリリースのタグを指定します。immutable releasesは公開したタグとアセットの差し替えを防ぎ、GitHubがリリースの来歴証明を生成します。配布後の修正は新版として公開します。

## 配布物の準備

1. dotagentsのリンク・フック修正が入ったコミットを選びます。`scripts/setup-dotagents-pin.json`にコミットと`git ls-tree -rz --full-tree <commit> | shasum -a 256`の結果を記録します。
2. dotfilesをmainへ反映した後、Macのシステムビルド、両アーキテクチャのNixOS VMとUbuntuセットアップ、WindowsとWSLがすべて成功したSystem実行IDを確認します。
3. `bun scripts/setup-release.ts --release <System実行ID> <出力先>`を実行するか、GitHub Actionsの`Prepare setup release assets`に同じIDを指定します。生成物は`install.sh`、`install.ps1`、`setup-manifest.json`です。
4. オーナーがdraft releaseに3ファイルを添付し、コミット、ハッシュ、Windows PowerShell 5.1での受信を確認してから公開します。初回公開にはオーナーの承認が必要です。公開後に実URLのHTTPSリダイレクトとlatestの選択を確認します。

`--candidate <コミット> <出力先>`は隔離テスト用です。マニフェストの`systemRun`は`null`です。以前のREADMEの固定URLは当時のコミットを参照し、引き続き使えます。

## 既存のcheckoutとフック

既存checkoutのコミット違い、未コミットの変更、依存不足、リンクの競合を検出すると、原因を表示して停止します。既存dotagentsの依存は、一時ディレクトリにロックファイルから入れ直した内容と照合します。プロジェクト直下以外に`node_modules`がある場合も停止します。途中で中断した場合は同じコマンドを再実行できます。

Claude CodeとCodexは通常のサインイン手順を使います。Codexがフックの信頼確認を表示した場合は`/hooks`で内容を確認します。
