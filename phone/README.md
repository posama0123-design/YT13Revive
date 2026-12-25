# NetPhone

PCのブラウザとiPhone 4s（iOS 9）で、架空の番号を使って通話する実験用のアプリです。**本物の電話ではありません。** 実在の番号や110番・119番にはかけられません。

> [!NOTE]
> サーバーとブラウザ版は動作を確認しています。iPhone版は実機で未確認です。

- `server/` 中継サーバー（Python）。つないだ端末に7桁の番号を渡し、音声を中継します。
- `web/index.html` ブラウザ版。サーバーが配信します。
- `ios/` iPhone版。Cydiaリポジトリの「NetPhone」です。

## 使い方

**自分のPCとiPhoneで使う**

1. `allow_firewall.bat` を右クリックし、「管理者として実行」を選びます（初回だけ）。
2. `start.bat` を実行し、PCのブラウザで `http://localhost:8020/` を開きます。
3. iPhoneの「NetPhone」を開くと、同じWi-Fiのサーバーを自動で見つけます。
4. 相手の番号を押して「かける」を押します。

**離れた友達と使う（ポート解放は不要）**

1. [cloudflared](https://developers.cloudflare.com/tunnel/) を入れます: `winget install Cloudflare.cloudflared`
2. `start.bat` の代わりに `start_public.bat` を実行します。
3. 表示された `https://○○.trycloudflare.com` を友達に送ります。友達はブラウザで開くだけです。

PCからCloudflareへ接続しに行く仕組みなので、ルーターの設定は変えません。URLは起動するたびに変わり、サーバーを止めると使えなくなります。

## 知っておくこと

- 番号は端末（ブラウザ）ごとに決まり、次に開いても同じです。
- ブラウザがマイクを使えるのは `http://localhost` か `https://` だけです。ほかのPCからは公開URLで開いてください。
- URLを知っている人は誰でも接続できます。友達だけに送ってください。
- 音声は途中の回線では暗号化されますが、サーバーを動かしているPCとCloudflareは中身を扱える立場にあります。同じWi-Fiの中のiPhoneとPCの間は暗号化されません。
- イヤホンを使うと、音の回り込みを防げます。
