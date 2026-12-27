# Chrome拡張の設定と復元

macOSのGoogle Chrome向けに、Chrome Web Store拡張をIDで登録します。IDはストアの拡張ページのURL末尾にある、`a`〜`p`からなる32文字です。

## IDを追加・削除する

- 公開してよい共通IDは[`nix/modules/home/darwin/chrome.nix`](../nix/modules/home/darwin/chrome.nix)の`extensions`に文字列で追加します。初期値は`[ ]`です。
- 個人用IDは`~/.config/dotfiles-private/darwin.nix`の既存の設定に次の定義を加えます。Home Managerは共通リストと個人用リストを結合します。

```nix
{ config, ... }:
{
  home-manager.users.${config.dotfiles.username}.programs.google-chrome.extensions = [
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  ];
}
```

例のIDはダミーです。個人用IDとプライベートモジュールは公開Gitに入れないでください。IDは生成されたファイル名やMacのNixストアから読めるため、認証情報は設定に含めないでください。

登録を外すには、IDを記載したリストから削除して構成を再ビルドし、適用します。別のリストにも同じIDがあれば、登録は残ります。

## 初回適用とID削除の影響

Home Managerは`~/Library/Application Support/Google/Chrome/External Extensions/<ID>.json`に、Chrome Web Storeの更新URLを持つJSONへのリンクを作ります。両方のリストが空の初回適用では、拡張用のファイルは生成されません。`package = null`により、この設定によるChrome本体の追加や置換はありません。

Home Managerが扱うのは登録IDのJSONリンクです。Chromeのプロファイルや管理外の拡張は残ります。同じパスに内容の異なる管理外ファイルがある場合、既定ではHome Managerの衝突チェックで止まります。IDを削除すると、Home Managerが作った対応するリンクが次の適用で消えます。Chromeは起動時に登録を読み直すため、その登録から導入された拡張はChrome側でも削除される場合があります。Chromeの画面から拡張を削除すると、管理リストにIDが残っていても、Chromeの再起動時にその拡張は自動で再インストールされません。 [Chromeの外部拡張に関する仕様](https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions#updating-and-uninstalling)

固定したHome Managerは`46141248e1f027240150fe3c140c25ec66523efa`です。DarwinでのパスとJSONの生成、パッケージ登録の条件、不要になったリンクの削除は固定版の実装を参照してください。 [DarwinのパスとJSON](https://github.com/nix-community/home-manager/blob/46141248e1f027240150fe3c140c25ec66523efa/modules/programs/chromium.nix#L229-L269) [`package = null`とファイル生成](https://github.com/nix-community/home-manager/blob/46141248e1f027240150fe3c140c25ec66523efa/modules/programs/chromium.nix#L290-L340) [リンク削除](https://github.com/nix-community/home-manager/blob/46141248e1f027240150fe3c140c25ec66523efa/modules/files.nix#L381-L415)

## 別のMacで復元する

1. [新しいMacの手順](new-mac.md)に従い、この設定を含むリビジョンのdotfilesを取得します。個人用IDも復元する場合は、対象ユーザーの`~/.config/dotfiles-private/darwin.nix`に非公開の経路で設定を移します。
2. `just build`で構成を確認し、そのMacで`just apply`を実行します。
3. Chromeを再起動します。この方法で拡張を新規導入すると、macOSではChromeに有効化の確認が表示されます。使用する各プロファイルで権限を確認して拡張を有効にし、`chrome://extensions`で状態を確認します。 [Chromeの公式手順](https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions)

この変更では、一時HOMEでJSONの生成とリンクの追加・削除を検証しました。実際のChromeでの取得、承認、有効化、削除は未検証です。拡張の設定やデータの移行は別途必要です。
