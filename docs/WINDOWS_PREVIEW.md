# Windows からCreature Labを確認する（開発はLinux）

開発、修正、テスト、Gitのコミット・Pushは従来どおりLinuxで行う。Windowsは表示確認専用のGitコピーで、別ネットワーク上でもGitHub SSH経由で最新版に更新できる。公開サーバーは作らない。

## 初回の配置

Windowsの %LOCALAPPDATA%\CreatureLabPreview\repo に非公開GitHubリポジトリをSSHでクローンする。SSH鍵は既にWindowsにあるものを使い、共有・出力しない。WindowsのDocuments・既存プロジェクト・Git設定・ファイアウォールは変更しない。

## Windowsで起動・更新

scripts\Open-Windows-Preview.cmd をダブルクリックすると：
1. GitHubから main をSSHで取得し、更新可能な場合のみ --ff-only（既存のローカル編集は上書きしない）。
2. 以前のWindows確認専用 Node サーバーだけをプロセス名と実行パスで検証して再起動する。他の8891番ポート使用者がいたら停止して報告する。
3. Chromeで http://127.0.0.1:8891/game を開く。

Linuxの通常ゲームは http://127.0.0.1:8890/game 。どちらもそれぞれのPCの 127.0.0.1 にだけ公開する。別ネットワークのPCへ直接開放しない。

## 大事な制限

- WindowsはLinux本番ゲームの遠隔操作ではなく、同じコードを動かす独立プレビュー。Linuxの保存済みイラスト、生成した非公開PNG、XP・育成・モデルデータは同期しない。
- Windowsでボタンを押して保存した内容はWindows側の local_state のみ。Linuxのデータを上書きしない。
- 登録キャラの新規作成はWindowsでは無効。外見スタジオ内の「＋ 新しいキャラを作って登録」で場所は分かるが、実際の生成・登録はLinuxのゲームで実行する。WindowsでLinuxの非公開PNGは表示されず、登録一覧は別管理。
- Python予測ブリッジなどLinuxだけで準備された補助サービスがない場合、詳しい練習や実験は一部使えない。画面・外見管理・レイアウトの確認が主目的。
- Linuxのコードが変わったらLinux側からGitHubへPushし、Windowsの起動スクリプトをもう一度実行して反映を確認する。
- 同じデータ・APIをWindowsから利用する本当の遠隔接続が必要になったら、Tailscale等の認証されたプライベートネットワークを別途設定する。公開トンネルは作らない。

- 「PNG・ZIPをドラッグ＆ドロップして登録する」はLinux側のゲームで保存する。Windows確認版では同じ入力・レイアウトは表示されるが、登録ボタンは無効で、Linuxの登録済みPNGやキャラ選択は同期しない。

## かんたん練習の履歴連携

main の Windows プレビューでは、かんたん練習は読み取り専用の試算で、結果は保存されません。すでに履歴の保存と表示を実装している環境では、ローカル起動側が `createWindowsPreviewServer({quickPracticeHistory: {archive, renderHistory}})` に両方の関数を渡します。このリポジトリにはそのローカル起動側の実装や履歴ストアは含まれません。

`archive(result)` は試算の JSON 応答全体の構造化コピーを受け取り、保存が完了し、その結果を履歴から読める時点で `true` を返します。`renderHistory()` は保存先から履歴を読み、表示用の HTML を返します。保存後にこの関数で履歴を表示できることを確認し、成功した場合にだけ `POST /api/quick-practice` の応答に `X-CreatureLab-Practice-Archived: 1` が付きます。このヘッダーがある結果の表示時に、同じタブで `/windows-practice-history` を開くリンクが出ます。試算の JSON は従来どおりです。

履歴連携を有効にした場合、保存処理が厳密に `true` を返さないか、保存処理や履歴の表示確認に失敗すると、`POST /api/quick-practice` は HTTP 503 と「練習履歴の保存・表示を確認できません」を返します。保存確認ヘッダーは付きません。履歴連携を指定しない場合は、従来どおり保存せずに HTTP 200 で試算結果を返します。
