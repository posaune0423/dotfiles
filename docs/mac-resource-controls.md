# Macの生成物とChromeメモリセーバー

機能はすべて既定で無効です。このモジュールはmacOS用です。Linuxでは設定項目、コマンド、ログインエージェントを提供しません。Chrome Enterpriseの同名ポリシーはLinuxにもありますが、配布にはLinux用の方式が必要です。 [Chromeのプラットフォーム別の配布方法](https://support.google.com/chrome/a/answer/187202)

必要な設定だけをそのMacの設定に加えます。ローカル用の設定先は`~/.config/dotfiles-private/darwin.nix`です。既存の式がある場合は、その属性集合に定義を追加してください。通常のビルドと適用は[Nix移行ガイド](nix-migration.md)に従います。

```nix
{
  dotfiles.resourceControls = {
    generated = {
      enable = true;
      directoryName = "dotfiles-generated";
      maxBytes = 1073741824; # 1 GiB
      retentionDays = 14;
      schedule = true; # ログインエージェントで毎日04:30に確認
      allowDeletion = false;
    };
    chromeMemorySaver.mode = "enabled";
  };
}
```

## 生成物の出力先とSpotlight

通常のユーザーとして`dotfiles-generated init`を実行すると、`~/Library/Caches/dotfiles-generated`を専用領域として作成します。ディレクトリ名は`dotfiles-generated`または`dotfiles-generated-<小文字英数字>`形式で変更できます。既存の無関係なディレクトリがある場合は別名を選んでください。初期化済みなら再実行しても中身を作り直しません。

```sh
dotfiles-generated init
output="$(dotfiles-generated path)" || exit
CARGO_TARGET_DIR="$output/my-project-target" cargo build
bun build src/index.ts --outdir "$output/my-project-bundle"
```

上の例は各プロジェクトの再生成できる出力先だけを切り替えます。プロジェクトごとに別の名前を使ってください。元の出力の移動、削除、環境変数のグローバル設定は行いません。

Spotlightの除外候補は`build`と`bundles`が入る専用ディレクトリです。検索結果から外したい場合は、macOSのシステム設定で「Spotlight」または「SiriとSpotlight」から「検索のプライバシー」を開き、その専用ディレクトリだけを追加します。除外前に一意な名前の合成ファイルを用意し、まずSpotlightやFinderで表示されることを確認します。除外後は同じ検索から消え、専用領域外に置いた別の合成ファイルは引き続き検索できることを確かめます。除外前から表示されない場合、そのファイルを使って除外の効果は判定できません。 [Appleのフォルダ単位の除外手順](https://support.apple.com/guide/mac-help/mchl1bb43b84/mac) [Appleのインデックスと検索結果の説明](https://support.apple.com/102321)

`man mdutil`で説明されるインデックスの有効化・無効化はボリューム単位です。`.metadata_never_index`を任意のフォルダ単位で有効にする現行のApple仕様は確認できていません。除外リストはmacOSの画面から管理し、このモジュールはマーカーやSpotlightの設定を書き込みません。戻すには追加した項目だけを同じ画面で取り除き、プロジェクトの出力先を元に戻します。`generated.enable = false`でコマンドを外す際は`schedule`と`allowDeletion`も`false`にします。出力済みのファイルや手動除外は残ります。

## Chromeメモリセーバー

macOS版Chrome 108以降の`HighEfficiencyModeEnabled`と`TabDiscardingExceptions`を使います。`"enabled"`で有効、`"disabled"`で無効を強制できます。`null`はプロファイル生成コマンドを提供しない設定です。Chromeは条件を満たしたバックグラウンドタブをアンロードしてメモリを解放し、タブへ戻ると読み込み直します。アクティブな音声・映像やダウンロードなどは対象外になる場合があります。解放量はタブと使用状況に依存します。 [有効化ポリシー](https://chromeenterprise.google/policies/#HighEfficiencyModeEnabled) [例外ポリシー](https://chromeenterprise.google/policies/#TabDiscardingExceptions) [Chromeの動作説明](https://support.google.com/chrome/answer/12929150)

例外を指定する場合は、リポジトリ外に所有者だけが読み書きでき、追加ACLのないJSONファイル(`chmod 600`)を用意します。例は`["example.test", "https://.exact.example.test:8443"]`です。ホスト名だけならサブドメインも含み、先頭のドットでそのホストだけに限定します。このコマンドはHTTP(S)スキームとポートを任意で受け付けます。入力にURLの認証情報やパス、全サイトのワイルドカードを含めることはできません。例外は実行時に読み込み、GitやNixストアに入れません。 [Chrome EnterpriseのURLフィルター仕様](https://support.google.com/chrome/a/answer/9942583)

```sh
umask 077
profile_dir="$(mktemp -d)" || exit
dotfiles-chrome-memory-saver "$HOME/.config/dotfiles-private/chrome-memory-saver.json" \
  > "$profile_dir/chrome-memory-saver.mobileconfig" &&
  plutil -lint "$profile_dir/chrome-memory-saver.mobileconfig"
```

例外が不要な場合や`"disabled"`の場合は、JSONパスを渡さずに生成します。プロファイルを生成しただけでは、Chromeのポリシーは変わりません。適用前に`chrome://policy`で対象キーが既に他の構成や管理元から設定されていないか確認してください。設定済みならこのプロファイルは追加せず、既存の管理元で調整してください。同じキーの例外リストを自動マージする仕組みはありません。

管理元が重複していない場合は、生成した`.mobileconfig`を開き、「一般」>「デバイス管理」で内容を確認してインストールします。このプロファイルの識別子は`org.dotfiles.chrome-memory-saver`です。配下の対象キーはメモリセーバーと、指定した場合の例外だけです。他のChromeポリシーや[共通拡張の登録](chrome-extensions.md)はこのプロファイルに含まれません。Nixの適用処理はこのプロファイルを組み込まず、Chromeの既存設定ファイルも編集しません。 [AppleのManaged Preferences仕様](https://developer.apple.com/documentation/devicemanagement/managedpreferences) [Appleの手動インストール手順](https://support.apple.com/guide/mac-help/configuration-profiles-standardize-settings-mh35561/mac)

インストール後は`chrome://policy`で「ポリシーを再読み込み」を実行し、対象キー、値、ソースの`Platform`、競合やエラーの有無を確認します。認識されたポリシーにより「組織によって管理されています」と表示される場合があります。`chrome://management`と`chrome://settings/performance`で状態を確認できます。実効性を測る場合は隔離したChromeで例外対象と対象外の合成サイトを開き、バックグラウンドにした後の破棄と再読み込みを比べます。 [Chromeのポリシー確認手順](https://support.google.com/chrome/a/answer/9024365) [管理対象表示の説明](https://support.google.com/chrome/answer/9281740)

戻すには「デバイス管理」でこの識別子のプロファイルだけを取り除き、`chrome://policy`を再読み込みします。例外を変更する場合は同じ識別子のプロファイルを再生成して、そのプロファイルだけを更新します。`mode = null`を適用すると生成コマンドが外れます。既にインストールしたプロファイルは別途取り除いてください。生成物にも例外が含まれるので、保管先は共有しないでください。

## 生成物の容量と保持期間

整理対象にするには、Bunで再生成できる単一JavaScriptバンドルを専用コマンドで生成します。

```sh
id="$(dotfiles-generated bundle src/index.ts)" || exit
dotfiles-generated read "$id" > "$output/index.js"
dotfiles-generated report
```

`maxBytes`は識別可能なバンドルの論理サイズの合計に対する目安です。上限を超えている場合だけ、`retentionDays`より古い候補を古い順に調べます。候補はハッシュと内容が一致する、所有者専用でリンク数が1の通常ファイルです。生成、読み出し、整理は同じ排他ロックを使い、さらに`lsof`で開いているファイルがないか確認します。ロックが残っている場合や使用状況が判定できない候補は保持します。容量、保持期間、使用状況の条件を満たすバンドルが少なければ、上限を超えたままになります。同じ領域に別の用途でアクセス権を追加したり、管理対象バンドルを直接開いたりせず、必要な出力を`read`で取り出してください。`lsof`は観測時点の確認なので、管理コマンドを介さないアクセスとの同時実行は保証しません。

Spotlight除外用の`build`、チャット履歴、鍵、ソース、作業ツリー、システムの`/tmp`、Time Machine、Nixストアと世代は整理の対象外です。ジョブは現行のNix GCとは独立しています。

`schedule = true`でログイン中のユーザーの定期チェックが有効になります。記録は`log show --last 1d --predicate 'eventMessage CONTAINS "dotfiles-generated:"'`で確認できます。要約、候補、保持、削除の各行に同じ識別子が付きます。既定の`allowDeletion = false`では候補表示だけです。`allowDeletion = true`としたときだけ`prune`を利用でき、定期ジョブも整理を行います。戻すには`allowDeletion = false`にし、定期確認も不要なら`schedule = false`にします。既に削除されたバンドルは元ソースから再生成します。

強制終了や停電の直後にロックエラーが続く場合は、`schedule = false`にして定期処理を止めます。ほかの端末も含めて`bundle`、`read`、`report`、`prune`が動いていないことと、その途中で新しく起動されないことを確認してください。確認できたら、専用ディレクトリ直下に残った空の`.lock`ディレクトリだけを`rmdir`で外します。たとえば既定の名前なら`rmdir "$HOME/Library/Caches/dotfiles-generated/.lock"`です。次の`report`が成功したら、必要に応じて定期処理を戻します。

## 検証範囲

- `bun --no-env-file --no-install test scripts/mac-resource-controls.test.ts`は一時HOMEで出力先、再実行、保護対象、使用中・不明・不正入力時の保持を確認します。macOSでは合成ファイルのアクセス制御、`lsof`、`plutil`も確認します。Linuxではこの4件をスキップし、macOSのCIジョブで実行します。
- `nix build --no-link '.#checks.aarch64-darwin.resource-controls'`は既定と有効化時のNix評価、拡張登録との共存、コマンドと定期ジョブの生成を確認します。
- macOSの実際のSpotlight検索やインデックス更新、Chromeへのプロファイルのインストール・取り込み、タブ破棄・メモリ使用量、ログイン後の定期実行は未検証です。
