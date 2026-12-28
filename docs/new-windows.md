# 新しいWindowsのセットアップ

Windows 11で使えます。NixはWindowsでは直接動かないので、2つに分けます。

| | 使うもの | 設定の場所 |
|---|---|---|
| アプリとWindowsの設定 | winget | `scripts/windows.winget` |
| CLIツール、fishとzsh、dotfileのリンク | WSLの中のUbuntu 24.04とHome Manager | ほかのLinuxと同じ`nix/` |

## 手順

1. 空き容量を35GB以上にします。WSLの中だけで約28GB使います。
2. Windows Updateを済ませ、Microsoft Storeを一度開きます。
3. [README](../README.md#quick-start)のWindows用のコマンドを、管理者ではないPowerShellで実行します。
4. [手で行うこと](manual-steps.md#windows)を済ませます。

コマンドは作業を始める前に変更予定を表示します。管理者の権限は、WSLと、全員向けに入るアプリと、PC全体の設定にだけ使います。WSLのために再起動が要るときは、作業を保存してWindowsを再起動します。サインイン後、同じコミットで自動的に再開します。

取得・検証したリリースの`install.ps1`をファイルとして実行する場合は、`-Part windows`か`-Part linux`を指定できます。Cドライブが小さいPCでは、`-LinuxFolder D:\wsl`のようにLinuxの設置先を変えられます。WSLに古いcheckoutや編集したファイルがある場合は、パスと理由を表示して停止します。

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

winget、WSL、Ubuntu、Nixの版とハッシュは`scripts/`のインストーラーに固定しています。DSCはwingetで版を指定して入れます。アプリは自分で更新するものが多いので、版を固定していません。wingetが公開されている索引のハッシュとインストーラーを比べます。

リリースの入口は同じコミットの3ファイルを検証してから起動し、WSLにはdotfilesとdotagentsの固定コミットを渡します。[セットアップのリリース](setup-release.md)を参照してください。

## WSL

`dotfiles`という名前のUbuntu 24.04を、ほかのディストリビューションとは別に作ります。

- NixOS-WSLは使いません。flakeの入力と、イメージを配る相手が1つずつ増えるためです。Ubuntuなら、ほかのLinuxと同じ構成と同じ起動コマンドがそのまま使え、イメージはCanonicalのものです。
- Linuxのユーザー名は、Windowsのユーザー名の英数字の部分です。sudoにパスワードは要りません。`wsl.exe -u root`がWindowsからも中からもパスワードなしで使えるので、付けても守りになりません。
- 消すときは`wsl --unregister dotfiles`です。中のファイルもすべて消えます。

## この構成に含まないもの

- `just check-drift`にあたる、Windowsの設定との差の一覧。初回セットアップ後、Windows側のPowerShellで `winget configure test --file "$env:LOCALAPPDATA\dotfiles-start\windows.winget"` を実行すると差分を確認できます。
- `just rollback`にあたる、Windowsのアプリと設定を戻す機能。戻せるのはWSLの中だけです。
- `scripts/windows.winget`から消したアプリや設定の後始末。消しても、PCには残ります。
- Mac専用のアプリと、wingetにないアプリ、発行元を確かめられなかったアプリ。
- フォント、壁紙、スタートメニューの並び、Windows Terminalの設定。
- WSLの外のPowerShellやGitの設定。
- Windowsの更新、ドライバー、会社が管理するPCのポリシー。

## 確認していること

GitHubのWindows Server 2025で、`scripts/verify_windows.ps1`を実際に動かしています。アプリと設定、WSLの中のツールを、それぞれ別のマシンで入れ、もう一度動かして何も変わらないことまで見ます。どちらも13分ほどです。続けて1回で動かしたことはありません。

空のPCでの管理者の確認画面、本物の再起動、Windows 11の実機、ARM版は、まだ試していません。
