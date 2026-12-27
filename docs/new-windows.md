# 新しいWindowsのセットアップ

Windows 11で使えます。NixはWindowsでは直接動かないので、2つに分けます。

| | 使うもの | 設定の場所 |
|---|---|---|
| アプリとWindowsの設定 | winget | `start/windows.winget` |
| CLIツール、fishとzsh、dotfileのリンク | WSLの中のUbuntu 24.04とHome Manager | ほかのLinuxと同じ`nix/` |

## 手順

1. 空き容量を35GB以上にします。WSLの中だけで約28GB使います。
2. Windows Updateを済ませ、Microsoft Storeを一度開きます。
3. [README](../README.md#quick-start)のWindows用のコマンドを、管理者ではないPowerShellで実行します。
4. [手で行うこと](manual-steps.md#windows)を済ませます。

コマンドは最初に変えるものを一覧で出し、確認してから始めます。もう済んだ部分は飛ばすので、途中で止まったら、同じコミットとオプションで実行し直します。管理者の権限は、WSLと、全員向けに入るアプリと、PC全体の設定にだけ使います。WSLのために再起動が要るときは、聞いてから再起動し、サインインのあとに続きが自動で始まります。

`-Part windows`か`-Part linux`を付けると、アプリと設定だけ、WSLの中だけを行います。Cドライブが小さいPCでは、`-LinuxFolder D:\wsl`のように、Linuxを置くフォルダーを変えられます。

最初にWSLの構成を入れるときは、WindowsとWSLのSystem検査が通った`main`の40桁のコミットを`-Revision`に指定します。再起動後は同じ引数で再開します。WSLディストリビューションがすでにあっても、clone前に中断した場合は同じコミットを指定します。既存のWSL cloneをそのまま使うときと`-Part windows`だけを実行するときは、`-Revision`を省略できます。既存のcloneにコミットを指定した場合は、現在のHEADと一致するときだけWSLのビルドへ進みます。

## Windowsの設定

| 設定 | 値 |
|---|---|
| 隠しファイルと拡張子 | 表示する |
| 色 | アプリもWindowsもダーク |
| キーリピート | 最短の待ち時間、最速 |
| Caps Lock | Control |
| タスクバー | 自動で隠す |
| 画面を消すまで | 30分以内。もっと短い値はそのまま残す |
| 自動ロック | 20分以内。もっと短い値はそのまま残す |
| ファイアウォール | すべてのネットワークで有効 |

Windowsのキーリピートは、Macの設定ほど速くできません。

## 版の固定

winget、WSL、Ubuntu、Nixは、版とハッシュを`start/`のファイルに固定しています。DSCはwingetで版を指定して入れます。アプリは自分で更新するものが多いので、版を固定していません。wingetが、公開されている索引のハッシュとインストーラーを比べます。索引に最初に登録された中身が正しいことまでは保証しません。

`start/`のファイルを変えたら、`bun scripts/start-files.ts --write`でハッシュを書き直します。忘れると`just check`が失敗します。

## WSL

`dotfiles`という名前のUbuntu 24.04を、ほかのディストリビューションとは別に作ります。

- NixOS-WSLは使いません。flakeの入力と、イメージを配る相手が1つずつ増えるためです。Ubuntuなら、ほかのLinuxと同じ構成と同じ起動コマンドがそのまま使え、イメージはCanonicalのものです。
- Linuxのユーザー名は、Windowsのユーザー名の英数字の部分です。sudoにパスワードは要りません。`wsl.exe -u root`がWindowsからも中からもパスワードなしで使えるので、付けても守りになりません。
- 消すときは`wsl --unregister dotfiles`です。中のファイルもすべて消えます。

## この構成に含まないもの

- `just check-drift`にあたる、Windowsの設定との差の一覧。初回セットアップ後、Windows側のPowerShellで `winget configure test --file "$env:LOCALAPPDATA\dotfiles-start\windows.winget"` を実行すると差分を確認できます。
- `just rollback`にあたる、Windowsのアプリと設定を戻す機能。戻せるのはWSLの中だけです。
- `start/windows.winget`から消したアプリや設定の後始末。消しても、PCには残ります。
- Mac専用のアプリと、wingetにないアプリ、発行元を確かめられなかったアプリ。
- フォント、壁紙、スタートメニューの並び、Windows Terminalの設定。
- WSLの外のPowerShellやGitの設定。
- Windowsの更新、ドライバー、会社が管理するPCのポリシー。

## 確認していること

GitHubのWindows Server 2025で、`scripts/verify_windows.ps1`を実際に動かしています。アプリと設定、WSLの中のツールを、それぞれ別のマシンで入れ、もう一度動かして何も変わらないことまで見ます。どちらも13分ほどです。続けて1回で動かしたことはありません。

空のPCでの管理者の確認画面、本物の再起動、Windows 11の実機、ARM版は、まだ試していません。
