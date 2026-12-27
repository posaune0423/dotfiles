# Macのログイン時に開くアプリ

`nix/login-apps.nix`に、Orca、Raycast、1Password、ActivityWatch、superwhisper、OpenDive、Granola、Diaを登録しています。`stages.loginApps`は既定でオフです。

有効にすると、GUIログイン時にアプリごとのLaunchAgentが一度起動します。アプリが無い場合や、同じバンドルIDのアプリが起動済みの場合はスキップします。終了したアプリの再起動は行いません。macOSには背面での起動を指定しますが、アプリ自身がウィンドウを前面に出すことはあります。

## 複数コピーがある場合

`/Applications/Nix Apps`、`/Applications`、`~/Applications`の順に探し、見つけた`.app`のパスを指定します。ActivityWatchとsuperwhisperの両方のコピーがある場合は、`/Applications/Nix Apps`にある方を優先します。旧コピーが起動中なら、同じバンドルIDの新しいコピーは起動しません。どのコピーも削除する必要はありません。

## 実機へ反映した後の確認

1. オーナーが、対象アプリ自身の「ログイン時に開く」設定と、システム設定 → 一般 →「ログイン項目と機能拡張」にある対象アプリの既存項目をオフにします。既存項目とLaunchAgentが同時に起動しないようにします。
2. ActivityWatchとsuperwhisperの旧コピーが動いていれば終了します。オーナーが`stages.loginApps`をオンにして`just build && just apply`を実行します。最初の反映やLaunchAgentの設定更新では、その場でアプリが開く場合があります。
3. ログアウトしてログインし直します。8アプリが1つずつ起動しているか、前面にウィンドウを出すものがあるか、既存のログイン項目を再登録したアプリがあるかを確認します。
4. ActivityWatchとsuperwhisperについて、次の出力の`bundle path`がそれぞれ`/Applications/Nix Apps`を指すことを確認します。`lsappinfo find bundleid=<ID>`に複数の結果が出る場合は、アプリ自身やmacOSの旧ログイン項目を確認します。

   ```sh
   lsappinfo info -only bundlepath -app net.activitywatch.ActivityWatch
   lsappinfo info -only bundlepath -app com.superduper.superwhisper
   ```

5. 対象アプリを1つ終了し、同じログイン中にLaunchAgentが再起動しないことを確認します。

元に戻すには、オーナーが`stages.loginApps`をオフにして反映し、手順1で外した項目を戻します。
