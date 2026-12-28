# macOSの世代切替と復旧

日常の入口は`just build`、`just apply`、`just rollback`。applyとrollbackは、権限検査とactivateが成功してからprofileを記録する。`just rollback`はコーディネーターが反映済みと確認した1つ前の世代を反映する。切替時は`darwin-rebuild switch`や直接のprofile変更を併用しない。これらは共有ロックの外で状態を変更する。世代の追加・付け替え・削除を検出した場合も、次回の適用は明示停止する。

## 旧ジョブからの移行

移行起点は固定nix-darwin `01dde221`でビルドしたPR #100の`de288be`。起点より古い世代は自動リセット防止を確認できないため、処理を停止する。同じ版へのロールバックでも、旧plistの再登録は行わず、ガード付きの起動ジョブを残す。

1. 既知の正常な`de288be`世代を稼働させた状態で`just build`を実行する。新しいビルドを適用せず、profileと`/run/current-system`が同じ稼働世代、`/etc/static`がその世代の`etc`を指すことを確認する。移行は再起動が必要なので、ローカルで復旧できる時間に準備する。
2. `nix run .#activation -- prepare-migration`を実行する。旧版、権限、既存plist、実行中の世代を確認し、保護した新しい起動用plistをディスクに書く。起動後の復旧に備え、`readlink -f ./result/activation-coordinator`が示すストアパスを記録する。この段階では旧ジョブがメモリに残り得る。profile、current-system、etcを切り替える操作は引き続き停止する。
3. 計画した再起動を行う。boot IDが変わったこと、旧ジョブが動いていないこと、ディスクとlaunchdがガード付きの`org.nixos.activate-system`を参照していることをローカルで確認する。起動ジョブは`MIGRATING`を見て自動反映を停止するため、`current-system`がまだない場合がある。診断は`/var/db/dotfiles-activation/boot.log`に残る。
4. `nix run .#activation -- finish-migration --verified-legacy-job-stopped`で明示的に完了する。別boot、同じ旧profile・世代一覧・etc、ガード付きplistを確認し、旧世代の権限検査と限定的な起動処理を行う。3リンクの一致を確認してから`just apply`できる。旧ジョブ停止や起動状態を確認できなければ続行せず、管理者がその状態を調査する。NixコマンドにPATHが通らない場合は、手順2で控えた不変のコーディネーターパスを管理者が直接指定して同じサブコマンドを呼べる。

移行後は旧世代のプロファイルに戻して起動しても、起動ジョブはガード付き入口を使う。既存のApp ManagementとDirectory Servicesの権限検査は維持され、拒否時に許可をリセットしない。

## 適用が停止したとき

まず`nix run .#activation -- status`で記録と現在のboot ID、各リンクを確認する。必要に応じて下の読取りで、profileの直接リンクと実体、未選択世代を含む履歴を照合する。

```sh
readlink /nix/var/nix/profiles/system
readlink -f /nix/var/nix/profiles/system
readlink -f /run/current-system
readlink -f /etc/static
ls -ld /nix/var/nix/profiles/system-*-link
nix-env -p /nix/var/nix/profiles/system --list-generations
```

| 段階 | 確認と復旧 |
| --- | --- |
| `MIGRATING` | 旧ジョブの移行手順を確認する。boot IDが同じ、旧ジョブが確認できない、またはprofile・世代一覧・etcに差異があれば停止する。 |
| `ACTIVATING` / `BOOTING` | 完了を証明できない。profile変更を試さず、`/etc`の個別リンク、アプリ、ユーザー、サービスの反映状況を確認する。保存状態から復元するか、明示的な再適用の対象と副作用を先に検証する。 |
| `ACTIVATED` / `RECORD_FAILED` | activateの終了0が記録されている。同じbootで、記録エラー原因を解消し、下の条件を確認した場合だけ`recover record`でprofile記録を再試行できる。 |
| `RECORDING` | 記録がどこまで進んだか不明。profileの実体、直接リンク、世代リンクと一覧を照合する。コーディネーターは書込みを追加せず停止する。 |
| `DAEMON_PENDING` | profileが対象を指すと確認済み。同じbootで下の条件を満たした場合だけ、`recover job`で起動ジョブ側の処理を再試行できる。 |

限定復旧前に、検査済みストアパスと`current-system`の実体、そのストアパスの`etc`と`/etc/static`の実体が一致し、設定とサービスは対象世代の状態で、延期した起動ジョブだけが未完了であることを確認する。介在するapply、rollback、別世代がないことを世代履歴とログで確認する。再起動、activate非0、確認不能、未確認のサービスがあれば限定復旧は行わない。コマンドでは、診断に表示された正確なストアパスを指定する。

```sh
checked_system=/nix/store/REPLACE_WITH_THE_EXACT_BUILD
nix run .#activation -- recover record "$checked_system" --verified-settings-and-services
nix run .#activation -- recover job "$checked_system" --verified-settings-and-services
```

記録失敗が作った世代リンクは、同じ試行に属すと照合できる場合に再利用する。診断のための世代リンク削除は行わない。未完了の状態で再起動し、未記録のcurrent-systemが残った場合も消えた場合も、新世代の自動採用や旧世代による上書きは停止する。3リンクが揃っても個別変更の完了は保証されない。途中のユーザー、アプリ、サービス変更を戻すには、退避した状態からの復元か、影響を検証した別の明示的な復旧作業が必要。
