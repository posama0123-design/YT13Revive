# YT13 Revive

iOS 9で動く最後のYouTubeアプリ（13.42.6）を、自宅のPCを中継サーバーにして再び使えるようにするプロジェクトです。対象は脱獄済みのiPhone 4s（iOS 9.3.6）で、Tweakは32bit機専用です。

> [!NOTE]
> iPhone 4s（iOS 9.3.6）の実機で、ホームの表示と動画の再生を確認しています。応答の形式の一部はAndroid版の定義をもとにしているため、表示が崩れる画面が残っているかもしれません。

## 仕組み

```
iPhone 4s                          PC（中継サーバー）               YouTube
YouTube 13.42.6 + Tweak  --HTTP-->  現在のAPIの応答を         --HTTPS-->  Web API
  Google宛ての通信をPCへ転送         13.42.6が読める形式に変換             動画(HLS)
```

- **`tweak/`**: iPhoneに入れる脱獄アプリ（Tweak）。YouTubeアプリの中だけで動き、通信の宛先をPCに変えます。PCは同じWi-Fiの中から自動で探します。
- **`server/`**: PCで動かす中継サーバー（Python）。動画は変換せずに流すので、PCの負荷はわずかです。
- **`discord/`**: Discord用のTweak（試験版）。PCは使いません。
- **`twitter/`**: Twitter用のTweak（試験版）。PCは使いません。
- **`icloud/`**: iPhone 4sのiCloudログイン用のTweak（試験版）。PCは使いません。
- **`phone/`**: PCのブラウザとiPhone 4sで通話する「[NetPhone](phone/README.md)」（試験版）。
- **`screenrec/`**: iOS 9の画面を動画に録る「Screen Rec 9」（試験版）。
- **`midnight/`**: PCとiPhone 4sで遊ぶ2人協力ホラー「[真夜中オペレーター](midnight/README.md)」（試験版）。
- **`retro3/`**: iPhone OS 3とiOS 6の世界を作り直した「[Retro OS](retro3/README.md)」（試験版）。[ブラウザでも試せます](https://posama0123-design.github.io/YT13Revive/retro3/)。
- **`common/`**: 複数のアプリで共用する部品。
- **`repo/`**: Cydiaのリポジトリを作るスクリプト。GitHubに送ると自動でビルドと公開が行われます。

YouTubeアプリ本体は含みません。App Storeの「購入済み」から、旧バージョンとしてインストールしてください。

## 使えるもの

| 機能 | 状態 |
| --- | --- |
| ホーム、急上昇、検索、チャンネル、再生リスト | 対応 |
| 動画の再生、ライブ配信 | 対応 |
| 関連動画、自動再生、コメントの閲覧、字幕 | 対応 |
| 登録チャンネルの新着 | PCの設定ファイルにチャンネルを書く方式 |
| ログイン、高評価、コメントの投稿、登録ボタン | 非対応 |
| 画質の選択（144p〜1080p、60fpsも） | 動画にある画質だけが並ぶ。始めは360p。720p 60fps以上は4sには重く、滑らかに動くかは未確認 |

ログインに対応しないのは、パスワードなどを暗号化されない通信に流さないためです。

## 準備

### 1. PCでサーバーを動かす

Windows 10以降に、[Python](https://www.python.org/) 3.10以上と [Node.js](https://nodejs.org/) 22以上を入れておきます。

1. このリポジトリをダウンロードして展開します。
2. `allow_firewall.bat` を右クリックし、「管理者として実行」を選びます。同じLANからポート8013への接続だけを許可します。
3. `start.bat` を実行します。初回は必要な部品を自動で入れます。
4. 表示された2つのアドレスを控えます。

### 2. iPhoneに入れる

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
| `menu_height` | `1080` | アプリの画質の一覧に出す上限。0にすると360pだけになる |
| `start_height` | `360` | 再生を始めるときの画質 |
| `playback` | `"auto"` | 動画の渡し方。再生できないまま開き直すと次の方法に切り替わる。固定するなら `all` `split` `mp4` `hls` |
| `feed_card` | `"context"` | ホームが空に見えるときは `"compact"` を試す |
| `home_queries` | 音楽など6語 | ホームは、これらの語の「今週の人気動画」を混ぜて作る |
| `subscriptions` | なし | 登録チャンネル欄に出す `@ハンドル` かチャンネルID |
| `repo_url` | このリポジトリのPages | Cydiaに中継する配布元のURL |
| `dump` | `false` | 調査用に通信内容を `server/dump` に保存する |

## Discord（試験版）

同じCydiaリポジトリに、iOS 9で動く最後の公式Discordアプリを助ける「Discord 9 Revive」（`discord/`）もあります。**対象はログインとチャットだけで、通話には対応しません**。実機での動作は未確認です。

- アプリはDiscordへ直接HTTPSで接続します。パスワードも会話もPCを通りません。
- 古いアプリが送るログインの項目名を、今のDiscordが受け付ける名前に直します。
- ログインに失敗した理由を画面に出し、JavaScriptのエラーでアプリが落ちるのを防ぎます。
- 不具合の記録を、同じLANのPCサーバーの画面に出します。PCがなくても使えます。3本指の長押しでも記録を見られます。記録にパスワードとトークンは含めません。会話も記録しませんが、エラー文に画面の文字の断片が混ざることはあります。
- 画像認証を自動で突破する機能はありません。

> [!CAUTION]
> Discordは、改造したアプリの使用を規約で禁じています。アカウントが停止される可能性があるので、なくなっても困らないアカウントで試してください。

## Twitter（試験版）

「Twitter 9 Revive」（`twitter/`）は、iOS 9で動く最後の公式Twitterアプリを、今のX（旧Twitter）につながるようにします。**実機での動作は未確認です。**

- iOS 9が知らない正規のルート証明書（ISRG Root X1）を、Twitterアプリの中でだけ信頼に加えます。
- アプリに組み込まれた古い証明書の固定を、iOSの通常の証明書検査に置き換えます。検査に通らない接続は拒否します。
- アプリはXへ直接HTTPSで接続します。パスワードも投稿もPCを通りません。
- 不具合の記録の扱いはDiscordと同じです。

> [!CAUTION]
> 改造したアプリの使用で、アカウントが制限または凍結される可能性があります。なくなっても困らないアカウントで試してください。

## iCloud 9 Revive（試験版）

iPhone 4s（iOS 9）でiCloudにサインインすると、Apple IDサーバへの接続時にエラーが発生したと出る問題を直すためのTweak（`icloud/`）です。**iPhone 4s（iOS 9.3.6）の実機で、2ファクタ認証を使ったサインインの成功を1台で確認しています（0.1.2）。** 同じ4sで、iMessageの送受信、FaceTime（オーディオとビデオ、発信と着信）、購入した曲、App Storeからのインストールも使えました。iCloudメールは使えませんでした（原因は未調査）。

- **原因**: Appleのパスワード確認の窓口（`gsa.apple.com`）が、機種名が「iPhone 4s」の通信を503で断ります。同じ通信でも、機種名が「iPhone 5s」なら受け付けます。2026年12月に、Apple IDを使わない問い合わせで確かめました。`node icloud/check.js` で今の状態を調べられます。
- **直し方**: iOSでログインを担当するプロセス（`akd`、`accountsd`、「設定」）が名乗る機種名だけを、iPhone 5sに変えます。iPhone 4s以外では何もしません。
- パスワードと確認コードは、今までどおりiPhoneからAppleへ直接HTTPSで送られます。Tweakは記録も転送もしません。
- インストールしたら「設定」を開き直し、10秒ほど待ってからサインインします。担当プロセスに書き換えが入っていなければ、この間に起動し直します。再起動して脱獄し直したあとも同じです。
- 2ファクタ認証では、コードの入力画面が出たら6桁のコードを入れます。出ないときは、パスワードのすぐ後ろにコードを続けて入力します。
- コードを入れたあとに「設定」の画面が真っ黒になることがあります。「設定」を完全に閉じて開き直すと直りました。
- 「設定」を3本指で長押しすると、Appleから返った番号や、担当プロセスの状態が見られます。同じLANでPCのサーバーが動いていれば、その画面にも出ます。
- サインインできても、すべての機能が使えるとは限りません。写真やバックアップは確認していません。

> [!CAUTION]
> Appleが認めた方法ではなく、Appleに実際と違う機種名を伝えます。何度も失敗するとApple IDがロックされることがあります。まず、メインではないApple IDで試してください。

## Screen Rec 9（試験版）

iPhoneの画面を動画に録るアプリです。PCは使いません。**実機での動作は未確認です。**

- ホーム画面の「画面録画」を開き、「録画」を押すと3秒後に始まります。止めるには、画面の上に出る赤い印か、アプリの「停止」を押します。
- 録画は映像だけです。音は入りません。
- 画面を消すと自動で止まります。空き容量が少なくなったときも止まります。
- 横向きのゲームは、設定の「画面の向き」を「横」にしてから録ります。後から「右に90度回す」こともできます。
- 録画した動画は `/var/mobile/Documents/ScreenRec` に入り、アプリから「写真」に保存できます。
- 録画の本体はSpringBoardの中で動きます。ホーム画面の調子が悪くなったら、Cydiaでこのパッケージを削除してください。

## 自分のリポジトリで公開する場合

フォークして手を加えるときは、リポジトリの **Settings → Pages → Source** を **GitHub Actions** にします。`main` に送るたびにdebのビルドと公開が自動で行われます。公開先のURLは `server/config.json` の `repo_url` に書きます。書き方は `server/config.example.json` を参照してください。

## うまくいかないとき

| 症状 | 確認すること |
| --- | --- |
| 「中継サーバーが見つかりません」 | iPhoneのSafariで `http://PCのアドレス:8013/` を開く。開けなければファイアウォールか、Wi-Fiの端末間通信の制限が原因。Windowsの「許可されたアプリ」でPythonが拒否されていないかも見る |
| サーバーの画面に `[iPhone] 起動: ...` が出ない | Tweakが読み込まれていない。Cydiaでインストール済みか確認し、Respringする |
| 以前は再生できた動画が止まる | `update.bat` を実行する。YouTubeの変更に追従するyt-dlpを更新し、全機能を診断する |
| 「ストリームがありません」と出る | 同じ動画を4回まで開き直す。そのたびに渡し方が変わる。サーバーの画面に「アプリが映像を取りに来ました」と出れば成功 |
| 画面の一部が出ない、アプリが落ちる | `dump` を `true` にして再現し、サーバーの画面の記録と `server/dump` を調べる |

`python server/check.py` は、アプリと同じ形の要求で全機能を診断します。iPhoneは要りません。

## 安全について

- サーバーはLAN内の端末にだけ応答します。ルーターでポート8013を外部に公開しないでください。
- iPhoneとPCの間は暗号化されません。信頼できるWi-Fiで使ってください。CookieやログインのデータはTweakが取り除きます。
- `server/dump` には端末の識別情報が含まれることがあります。そのまま公開しないでください。

## 謝辞

- [ErikaXGH/YoutubeLocalProxy-Improved](https://github.com/ErikaXGH/YoutubeLocalProxy-Improved)（MIT）: 旧アプリのprotobufの定義と、画面ごとの挙動の記録
- [PoomSmart/YouTubeLegacy](https://github.com/PoomSmart/YouTubeLegacy)（MIT）: iOS版の内部構造と再生の差し替え方
- [TwitterLegacyPatcher](https://github.com/pawchive/twitterlegacypatcher): 古いTwitterが動かない原因の情報（コードは使っていません）
- [PlayDay-iOS/AppleIDFix](https://github.com/PlayDay-iOS/AppleIDFix)（MIT）: iOS 10.3.4の似た問題の調査と、ログイン係への組み込み方
- [yt-dlp](https://github.com/yt-dlp/yt-dlp): 動画URLの取り出し

YouTubeおよびGoogleとは関係のない非公式のプロジェクトです。YouTubeの利用規約は各自で確認してください。ライセンスは [MIT](LICENSE) です。
