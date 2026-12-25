"""設定。server/config.json があれば既定値を上書きする。"""
import json
import os

SERVER_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT_DIR = os.path.dirname(SERVER_DIR)

DEFAULTS = {
    "port": 8013,
    "hl": "ja",
    "gl": "JP",
    # 動画の渡し方: hls=HLSのみ / mp4=360pのMP4のみ / both=両方
    "playback": "hls",
    # 4sのA5チップで無理なく再生できる上限
    "max_height": 720,
    # 最初に再生を始める画質
    "start_height": 360,
    # ホームの表示カード: context=大きいサムネイル / compact=小さい行
    "feed_card": "context",
    "captions": True,
    "comments": True,
    # 未ログインではYouTubeのホームが空なので、この語の「今週の人気動画」を混ぜて作る
    "home_queries": ["音楽", "ゲーム実況", "ニュース", "料理", "アニメ", "動物"],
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
    if cfg["playback"] not in ("hls", "mp4", "both"):
        raise SystemExit("config.json の playback は hls / mp4 / both のどれかにしてください")
    return cfg
