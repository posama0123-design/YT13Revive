# YT13 Revive

iOS 9で動く最後のYouTubeアプリ（13.42.6）を、自宅のPCを中継サーバーにして再び使えるようにするプロジェクトです。対象は脱獄済みのiPhone 4s（iOS 9.3.6）で、Tweakは32bit機専用です。

> [!WARNING]
> サーバーはPC上で本物のYouTubeを相手に動作を確認していますが、**Tweakと画面表示は実機で未確認**です。応答の形式はAndroid版のYouTube 12〜14で確認された定義をもとにしているため、iOS版で表示されない部分があるかもしれません。

## 仕組み

```
iPhone 4s                          PC（中継サーバー）               YouTube
YouTube 13.42.6 + Tweak  --HTTP-->  現在のAPIの応答を         --HTTPS-->  Web API
  Google宛ての通信をPCへ転送         13.42.6が読める形式に変換             動画(HLS)
```

- **`tweak/`**: iPhoneに入れる脱獄アプリ（Tweak）。YouTubeアプリの中だけで動き、通信の宛先をPCに変えます。PCは同じWi-Fiの中から自動で探します。
- **`server/`**: PCで動かす中継サーバー（Python）。動画は変換せずに流すので、PCの負荷はわずかです。
- **`repo/`**: Cydiaのリポジトリを作るスクリプト。GitHubに送ると自動でビルドと公開が行われます。

YouTubeアプリ本体は含みません。App Storeの「購入済み」から、旧バージョンとしてインストールしてください。

## 使えるもの

| 機能 | 状態 |
| --- | --- |
| ホーム、急上昇、検索、チャンネル、再生リスト | 対応 |
| 動画の再生（144p〜720p）、ライブ配信 | 対応 |
| 関連動画、自動再生、コメントの閲覧、字幕 | 対応 |
| 登録チャンネルの新着 | PCの設定ファイルにチャンネルを書く方式 |
| ログイン、高評価、コメントの投稿、登録ボタン | 非対応 |
| 60fpsの720p | 4sの性能を超えるため480pまで |

ログインに対応しないのは、パスワードなどを暗号化されない通信に流さないためです。

## 準備

### 1. PCでサーバーを動かす

Windows 10以降に、[Python](https://www.python.org/) 3.10以上と [Node.js](https://nodejs.org/) 22以上を入れておきます。

1. このリポジトリをダウンロードして展開します。
2. `allow_firewall.bat` を右クリックし、「管理者として実行」を選びます。同じLANからポート8013への接続だけを許可します。
3. `start.bat` を実行します。初回は必要な部品を自動で入れます。
4. 表示された2つのアドレスを控えます。

### 2. GitHubで公開する

1. GitHubに空のリポジトリを作り、このフォルダの中身を `main` ブランチに送ります。
2. リポジトリの **Settings → Pages → Source** を **GitHub Actions** にします。
3. **Actions** タブで「Build and publish」を実行します。成功すると `https://ユーザー名.github.io/リポジトリ名/` がCydiaリポジトリになります。
4. `server/config.example.json` を `server/config.json` という名前でコピーし、`repo_url` にそのURLを書いてサーバーを起動し直します。

### 3. iPhoneに入れる

1. iPhoneをPCと同じWi-Fiにつなぎます。
2. Cydiaの **ソース → 編集 → 追加** で、サーバーに表示された `http://PCのアドレス:8013/repo/` を追加します。
3. 「YT13 Revive」をインストールし、YouTubeを開きます。

> [!NOTE]
> GitHubのURLを直接追加しない理由: `github.io` の証明書を発行しているLet's Encryptのルート証明書（ISRG Root X1）は、iOS 9に入っていません。そのためPCがGitHubから受け取ってHTTPで渡します。iPhoneにISRG Root X1を入れてある場合は、GitHubのURLを直接追加できます。

## 設定

**iPhone側**: YouTubeの画面を3本指で長押しすると、PCのアドレスを変える画面が出ます。

**PC側**: `server/config.json` に、変えたい項目だけを書きます。

| 項目 | 既定値 | 説明 |
| --- | --- | --- |
| `max_height` | `720` | 画質の上限 |
| `start_height` | `360` | 再生を始めるときの画質 |
| `playback` | `"hls"` | 再生できないときは `"mp4"`（360p固定）を試す |
| `feed_card` | `"context"` | ホームが空に見えるときは `"compact"` を試す |
| `home_queries` | 音楽など6語 | ホームは、これらの語の「今週の人気動画」を混ぜて作る |
| `subscriptions` | なし | 登録チャンネル欄に出す `@ハンドル` かチャンネルID |
| `repo_url` | なし | GitHub PagesのURL |
| `dump` | `false` | 調査用に通信内容を `server/dump` に保存する |

## うまくいかないとき

| 症状 | 確認すること |
| --- | --- |
| 「中継サーバーが見つかりません」 | iPhoneのSafariで `http://PCのアドレス:8013/` を開く。開けなければファイアウォールか、Wi-Fiの端末間通信の制限が原因。Windowsの「許可されたアプリ」でPythonが拒否されていないかも見る |
| サーバーの画面に `[iPhone] 起動: ...` が出ない | Tweakが読み込まれていない。Cydiaでインストール済みか確認し、Respringする |
| 以前は再生できた動画が止まる | `update.bat` を実行する。YouTubeの変更に追従するyt-dlpを更新し、全機能を診断する |
| 画面の一部が出ない、アプリが落ちる | `dump` を `true` にして再現し、サーバーの画面の記録と `server/dump` を調べる |

`python server/check.py` は、アプリと同じ形の要求で全機能を診断します。iPhoneは要りません。

## 安全について

- サーバーはLAN内の端末にだけ応答します。ルーターでポート8013を外部に公開しないでください。
- iPhoneとPCの間は暗号化されません。信頼できるWi-Fiで使ってください。CookieやログインのデータはTweakが取り除きます。
- `server/dump` には端末の識別情報が含まれることがあります。そのまま公開しないでください。

## 謝辞

- [ErikaXGH/YoutubeLocalProxy-Improved](https://github.com/ErikaXGH/YoutubeLocalProxy-Improved)（MIT）: 旧アプリのprotobufの定義と、画面ごとの挙動の記録
- [PoomSmart/YouTubeLegacy](https://github.com/PoomSmart/YouTubeLegacy)（MIT）: iOS版の内部構造と再生の差し替え方
- [yt-dlp](https://github.com/yt-dlp/yt-dlp): 動画URLの取り出し

YouTubeおよびGoogleとは関係のない非公式のプロジェクトです。YouTubeの利用規約は各自で確認してください。ライセンスは [MIT](LICENSE) です。
