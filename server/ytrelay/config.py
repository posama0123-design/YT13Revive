"""設定。server/config.json があれば既定値を上書きする。"""
import json
import os

SERVER_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT_DIR = os.path.dirname(SERVER_DIR)

DEFAULTS = {
    "port": 8013,
    "hl": "ja",
    "gl": "JP",
    # 動画の渡し方。auto は all から始め、アプリが映像を取りに来なければ次の候補に切り替える
    #   all=すべて / split=映像と音声を別々に(+MP4) / mp4=360pのMP4のみ / hls=HLSのみ
    "playback": "auto",
    # 4sのA5チップで無理なく再生できる上限
    "max_height": 720,
    # アプリの画質の一覧に出す上限。4sの性能を超えるもの（1080p 60fpsなど）も、選べるようにだけしておく。
    # 0にすると一覧を出さず、360pだけになる
    "menu_height": 1080,
    # 最初に再生を始める画質
    "start_height": 360,
    # ホームの表示カード: context=大きいサムネイル / compact=小さい行
    "feed_card": "context",
    "captions": True,
    "comments": True,
    # 未ログインではYouTubeのホームが空なので、この語から毎回いくつか選び、
    # その「今週の人気動画」と、好きなチャンネルの動画、見た動画の関連動画を混ぜて作る
    "home_queries": [
        "音楽", "ゲーム実況", "ニュース", "料理", "アニメ", "動物", "お笑い", "旅行", "鉄道",
        "車", "スポーツ", "サッカー", "野球", "科学", "歴史", "ガジェット", "レトロゲーム",
        "マインクラフト", "ホラーゲーム", "ゆっくり解説", "日曜大工", "釣り", "猫", "犬", "映画",
        "ドッキリ", "大食い", "雑学", "ボカロ", "ピアノ"],
    # 見た動画を server/history.json に残し、次に起動したときも好みを覚えておく。
    # false にするとファイルには残さず、起動している間だけ覚える
    "learn": True,
    "trending_queries": ["話題", "新曲 MV", "スポーツ", "お笑い", "テクノロジー"],
    # 登録チャンネル欄に出すチャンネル（UC...で始まるID か @ハンドル）
    "subscriptions": [],
    # /repo/ で中継するGitHub PagesのURL。フォークした場合は自分のURLに変える
    "repo_url": "https://posama0123-design.github.io/YT13Revive/",
    # 不具合調査用: アプリの要求と応答を server/dump に保存する
    "dump": False,
}


def load(path=None):
    cfg = dict(DEFAULTS)
    path = path or os.path.join(SERVER_DIR, "config.json")
    if os.path.exists(path):
        with open(path, encoding="utf-8-sig") as f:
            user = json.load(f)
        unknown = set(user) - set(DEFAULTS)
        if unknown:
            raise SystemExit("config.json に知らない項目があります: " + ", ".join(sorted(unknown)))
        cfg.update(user)
    if cfg["playback"] not in ("auto", "all", "split", "mp4", "hls"):
        raise SystemExit("config.json の playback は auto / all / split / mp4 / hls のどれかにしてください")
    return cfg
