"""見た動画から好みを学び、開くたびに中身が変わるホームを作る。"""
import json
import logging
import os
import random
import threading
import time

from .innertube import CHANNEL_ID, VIDEO_ID, Mixer, popular

log = logging.getLogger("ytrelay")
DAY = 86400


class Taste:
    """見た動画の記録と、そこから分かる好み。

    path があればそのファイルに残し、次に起動したときも使う。外には送らない。
    新しく見たものほど重く数え、2週間で半分の重さになる。
    """

    KEPT, HALF_LIFE, SKIPPED, SAME = 500, 14 * DAY, 15, 120
    FIELDS = ("id", "title", "channel", "channel_id", "topic")

    def __init__(self, path=None):
        self.path, self.lock, self.views = path, threading.Lock(), []
        if path and os.path.exists(path):
            try:
                with open(path, encoding="utf-8") as f:
                    self.views = [v for v in json.load(f) if self._valid(v)][-self.KEPT:]
            except (OSError, ValueError, TypeError) as e:
                log.warning("好みの記録を読めないため、最初から学び直します: %s", e)

    @classmethod
    def _valid(cls, v):
        return isinstance(v, dict) and all(isinstance(v.get(k), str) for k in cls.FIELDS) \
            and VIDEO_ID.match(v["id"]) and all(isinstance(v.get(k), (int, float)) for k in ("time", "weight"))

    def saw(self, info, topic=""):
        """動画のページを開いた。すぐ別の動画に移ったものは、間違えて押したとみなして軽く数える。"""
        now = time.time()
        with self.lock:
            last = self.views[-1] if self.views else None
            if last and last["id"] == info["id"] and now - last["time"] < self.SAME:
                return   # 同じ画面の読み直し
            if last and now - last["time"] < self.SKIPPED:
                last["weight"] = 0.1
            self.views.append({"id": info["id"], "title": info.get("title") or "",
                               "channel": info.get("channel") or "",
                               "channel_id": info.get("channel_id") or "", "topic": topic,
                               "time": now, "weight": 1.0})
            del self.views[:-self.KEPT]
            self._save()

    def _save(self):
        if not self.path:
            return
        try:
            with open(self.path + ".tmp", "w", encoding="utf-8") as f:
                json.dump(self.views, f, ensure_ascii=False, indent=0)
            os.replace(self.path + ".tmp", self.path)
        except OSError as e:   # 記録できなくても、動画は見られるようにする
            log.warning("好みの記録を保存できません: %s", e)

    def _scores(self, field, least=0):
        """{値: 好きの強さ}。least: これより見た量が少ないものは入れない。"""
        now, total, score = time.time(), {}, {}
        with self.lock:
            for v in self.views:
                key = v[field]
                if key:
                    total[key] = total.get(key, 0) + v["weight"]
                    age = max(0, now - v["time"])
                    score[key] = score.get(key, 0) + v["weight"] * 0.5 ** (age / self.HALF_LIFE)
        return {k: s for k, s in score.items() if total[k] >= least}

    def channels(self):
        """2回以上見たチャンネル。"""
        return {k: s for k, s in self._scores("channel_id", 1.5).items() if CHANNEL_ID.match(k)}

    def videos(self):
        return self._scores("id")

    def topics(self):
        return self._scores("topic")

    def name(self, cid):
        with self.lock:
            return next((v["channel"] for v in reversed(self.views) if v["channel_id"] == cid), "")


def pick(scores, count):
    """強いものほど選ばれやすいくじ引き。同じものは2回選ばない。"""
    tickets = {k: random.random() ** (1 / max(s, 1e-6)) for k, s in scores.items()}
    return sorted(tickets, key=tickets.get, reverse=True)[:count]


class HomeFeed:
    """好きなチャンネル、見た動画に近い動画、いろいろなジャンルを混ぜたホーム。

    前に出した動画は後回しにする。好みに合うものだけにならないよう、ジャンルは必ず2つ以上入れる。
    """

    SOURCES, TOPICS, CHANNELS, RELATED, KEPT = 6, 2, 3, 3, 5

    def __init__(self, yt, queries, taste=None):
        self.yt, self.queries, self.lock = yt, list(dict.fromkeys(queries)), threading.Lock()
        self.taste = taste or Taste()
        self.deck, self.shown, self.topic_of = [], {}, {}
        self.mixers, self.number = {}, 0

    def saw(self, info):
        if info.get("title"):
            with self.lock:
                topic = self.topic_of.get(info["id"], "")
            self.taste.saw(info, topic)

    def _topics(self, count):
        """半分まではよく見るジャンルから、残りは一通り使い切るまで同じものを選ばずに引く。"""
        liked = {k: s for k, s in self.taste.topics().items() if k in self.queries}
        chosen = pick(liked, count // 2)
        while len(chosen) < min(count, len(self.queries)):
            if not self.deck:
                self.deck = random.sample(self.queries, len(self.queries))
            query = self.deck.pop()
            if query not in chosen:
                chosen.append(query)
        return chosen

    def _popular(self, query):
        read = popular(self.yt, query)

        def tagged(token):
            items, more = read(token)
            return [dict(v, topic=query) for v in items], more
        return tagged

    def _related(self, vid):
        return lambda token: (self.yt.watch(vid)[1], "")

    def _uploads(self, cid):
        name = self.taste.name(cid)

        def read(token):
            _, items, more = self.yt.playlist("UU" + cid[2:], token)
            return [dict(v, channel=v["channel"] or name, channel_id=v["channel_id"] or cid) for v in items], more
        return read

    def _arrange(self, videos):
        with self.lock:
            shown = dict(self.shown)
        watched = self.taste.videos()
        # 元の一覧の上にあるもの（新しいもの、人気のもの）を少しだけ優先して混ぜる
        order = {v["id"]: i + random.uniform(0, 20) for i, v in enumerate(videos)}
        videos = sorted((v for v in videos if v["id"] not in watched), key=lambda v: order[v["id"]])
        fresh = [v for v in videos if v["id"] not in shown]
        # まだ出していない動画が少ないときだけ、出してから時間がたったものを足す
        return fresh if len(fresh) >= 5 else fresh + sorted(
            (v for v in videos if v["id"] in shown), key=lambda v: shown[v["id"]])

    def _new(self):
        channels = pick(self.taste.channels(), self.CHANNELS)
        related = pick(self.taste.videos(), self.RELATED)
        with self.lock:
            topics = self._topics(max(self.TOPICS, self.SOURCES - len(channels) - len(related)))
        sources = [(self._popular(q), "") for q in topics] + [(self._related(v), "") for v in related] \
            + [(self._uploads(c), "") for c in channels]
        random.shuffle(sources)
        mixer = Mixer(self.yt.pool, sources, self._arrange)
        mixer.extend()
        log.info("おすすめの材料: 好きなチャンネル[%s] 見た動画に近いもの[%d本ぶん] ジャンル[%s]",
                 "、".join(self.taste.name(c) for c in channels), len(related), "、".join(topics))
        with self.lock:
            self.number += 1
            self.mixers[self.number] = mixer
            self.mixers.pop(self.number - self.KEPT, None)
            return self.number, mixer

    def get(self, key=""):
        """key は「何回目のホームか.続きの位置」。空か、もう残っていない回なら新しく作る。"""
        number, _, offset = key.partition(".")
        with self.lock:
            mixer = self.mixers.get(int(number or 0))
        if not mixer:
            (number, mixer), offset = self._new(), 0
        items, more = mixer.page(int(offset or 0))
        with self.lock:
            for v in items:
                self.shown.pop(v["id"], None)
                self.shown[v["id"]] = time.time()
                self.topic_of[v["id"]] = v.get("topic", "")
            while len(self.shown) > 1000:
                self.topic_of.pop(next(iter(self.shown)), None)
                self.shown.pop(next(iter(self.shown)))
        return items, "%s.%d" % (number, more) if more else ""
