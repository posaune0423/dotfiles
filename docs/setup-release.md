# セットアップのリリース

READMEの1行は、最初のリリースが公開されると使えます。GitHubの`releases/latest/download`からOSに合う入口を取得し、検証済みのdotfilesとdotagentsをセットアップします。入口には両リポジトリのコミットとGitツリーのSHA-256、後続ファイルのSHA-256が入ります。Windowsは入口をSHA-256ごとのファイルに保存し、再起動前と同じ入口とコミットの取得物を再検証します。

最初の入口はHTTPSとリポジトリのGitHubアカウントを信頼します。READMEと行内のハッシュを同じアカウントから取得する場合も前提は同じです。短いUnixコマンドはcurlの終了コードをshへ渡さず、最初の取得にHTTPS限定のリダイレクト指定を付けません。入口の最後の閉じ括弧まで受信できない場合はセットアップを開始しません。後続の取得ではHTTPSだけを許可し、ハッシュが一致したファイルを使います。curlのない最小Linuxイメージは対象外です。

`latest`は新版の公開で切り替わります。各リリースのタグは`setup-<dotfilesの40桁SHA>`です。immutable releasesは公開したタグとアセットの差し替えを防ぎ、GitHubがリリースの来歴証明を生成します。配布後の修正は新版として公開します。

## 初回公開の手順

最初のReleaseが公開されるまでREADMEの`latest`は404を返します。マージと初回公開の両方についてオーナー承認を取り、同じ作業枠で次の手順を進めます。マージ後はmainのSystemが完了するまで公開を待ちます。

1. マージ前に、dotagentsのリンク・フック修正を含むコミットと`git ls-tree -rz --full-tree <commit> | shasum -a 256`の結果が`scripts/setup-dotagents-pin.json`に入っていることを確認します。
2. マージ後、対象のmainのSHAでSystemが成功し、必須7ジョブがすべて成功した実行IDを確認します。対象はMacビルド1件、NixOS VMとUbuntuセットアップが2アーキテクチャずつ、WindowsとWSLが各1件です。
3. `bun scripts/setup-release.ts --release <System実行ID> <出力先>`を実行するか、GitHub Actionsの`Prepare setup release assets`に同じIDを指定します。生成器はmainのSHAに加え、7ジョブそれぞれのビルド・起動・セットアップ本体のステップの成功を検査します。生成物は`install.sh`、`install.ps1`、`setup-manifest.json`です。
4. Releaseをdraftにし、タグ`setup-<dotfilesの40桁SHA>`とターゲットを手順2のSHAに合わせ、3ファイルを添付します。draftから3ファイルをダウンロードし、生成物それぞれと`cmp`で一致を確認します。マニフェストの`systemRun`、`dotfiles.revision`、`dotagents.revision`と両ツリーの`treeSha256`を手順1-2の記録と照合します。`shasum -a 256 install.sh install.ps1`をマニフェストの`assets`と照合し、PowerShell 5.1の受信テストも確認します。
5. 確認済みのdraftを最新Releaseとして公開します。公開後に実URLのHTTPSリダイレクトと`latest`の選択を確認します。

`--candidate <コミット> <出力先>`は隔離テスト用です。マニフェストの`systemRun`は`null`です。以前のREADMEの固定URLは当時のコミットを参照し、引き続き使えます。

## 既存のcheckoutとフック

既存checkoutのコミット違い、未コミットの変更、依存不足、リンクの競合を検出すると、原因を表示して停止します。既存dotagentsの依存は、一時ディレクトリにロックファイルから入れ直した内容と照合します。プロジェクト直下以外に`node_modules`がある場合も停止します。

中断後は同じ版のセットアップを再実行できます。checkout作成後に`latest`が進んだ場合は、エラーに出る`setup-<40桁SHA>`のコマンドで元のReleaseを指定します。そのSHAのReleaseが公開されている場合に使えます。既存checkoutに変更がある場合は、内容を確認してから別の場所に保存します。セットアップ済みの環境を更新する場合は、ローカルの変更を確認し、dotfilesのcheckoutで`git pull --ff-only`、`just build`、`just apply`を順に実行します。

Claude CodeとCodexは通常のサインイン手順を使います。Claude Codeの既存設定は、必要なフックが揃っていればそのまま使います。フックの欠落や変更で停止した場合は、表示されたフックを固定版dotagentsの`claude/settings.template.json`から復元します。Codexがフックの信頼確認を表示した場合は`/hooks`で内容を確認します。
