"""YouTubeの現行Web API(JSON)を読み、アプリ用の素直な辞書に直す。"""
import json
import random
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from . import net

API = "https://www.youtube.com/youtubei/v1/%s?prettyPrint=false"
CLIENT_VERSION = "2.20260623.01.00"
WEEK_POPULAR = "CAMSBAgDEAE="          # 検索条件: 今週・動画のみ・再生回数順
PLAYLISTS_TAB = "EglwbGF5bGlzdHPyBgQKAkIA"
VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
CHANNEL_ID = re.compile(r"^UC[A-Za-z0-9_-]{22}$")
VIDEO_KEYS = ("videoRenderer", "compactVideoRenderer", "gridVideoRenderer",
              "playlistVideoRenderer", "playlistPanelVideoRenderer")
ITEM_KEYS = VIDEO_KEYS + ("lockupViewModel", "channelRenderer")


# ---------------------------------------------------------------- JSONの補助

def walk(node, keys):
    """keys のどれかを持つ節を出現順に返す。見つけた節の中には入らない。"""
    if isinstance(node, dict):
        for k, v in node.items():
            if k in keys:
                yield k, v
            else:
                yield from walk(v, keys)
    elif isinstance(node, list):
        for v in node:
            yield from walk(v, keys)


def first(node, key):
    for _, v in walk(node, (key,)):
        return v
    return None


def dig(node, *path):
    for p in path:
        if isinstance(node, dict):
            node = node.get(p)
        elif isinstance(node, list) and isinstance(p, int) and -len(node) <= p < len(node):
            node = node[p]
        else:
            return None
    return node


def txt(node):
    if isinstance(node, str):
        return node
    if not isinstance(node, dict):
        return ""
    if "simpleText" in node:
        return node["simpleText"]
    if "content" in node:
        return node["content"] if isinstance(node["content"], str) else txt(node["content"])
    return "".join(r.get("text", "") for r in node.get("runs", []))


def thumbs(node):
    src = (node or {}).get("thumbnails") or (node or {}).get("sources") or []
    out = []
    for t in src:
        url = t.get("url", "")
        if url.startswith("//"):
            url = "https:" + url
        if url:
            out.append((url, t.get("width") or 0, t.get("height") or 0))
    return out


def video_thumbs(vid, found):
    return found or [("https://i.ytimg.com/vi/%s/mqdefault.jpg" % vid, 320, 180)]


def seconds(length):
    if not re.match(r"^\d+(:\d\d)+$", length or ""):
        return 0
    n = 0
    for part in length.split(":"):
        n = n * 60 + int(part)
    return n


def last_token(node):
    """一覧の続きを取るためのトークン（最後のもの）。"""
    token = ""
    for _, item in walk(node, ("continuationItemRenderer", "continuationItemViewModel")):
        cmd = first(item, "continuationCommand")
        found = dig(cmd, "token") or first(cmd, "token")
        if isinstance(found, str):
            token = found
    return token


# ---------------------------------------------------------------- 個々の項目

def parse_video(r):
    vid = r.get("videoId", "")
    if not VIDEO_ID.match(vid):
        return None
    byline = r.get("longBylineText") or r.get("shortBylineText") or r.get("ownerText") or {}
    avatar = first(r.get("channelThumbnailSupportedRenderers"), "thumbnail") \
        or first(r.get("avatar"), "image") or r.get("channelThumbnail")
    length = txt(r.get("lengthText"))
    return {
        "type": "video", "id": vid, "title": txt(r.get("title")),
        "thumbs": video_thumbs(vid, thumbs(r.get("thumbnail"))),
        "channel": txt(byline),
        "channel_id": first(byline, "browseId") or "",
        "avatar": thumbs(avatar),
        "published": txt(r.get("publishedTimeText")),
        "views": txt(r.get("viewCountText")) or txt(r.get("shortViewCountText")),
        "length": length, "seconds": seconds(length),
        "live": "LIVE_NOW" in json.dumps(r.get("badges") or []),
    }


def parse_lockup(r):
    cid, kind = r.get("contentId", ""), r.get("contentType", "")
    meta = dig(r, "metadata", "lockupMetadataViewModel") or {}
    title = txt(meta.get("title"))
    channel = views = published = ""
    for row in dig(meta, "metadata", "contentMetadataViewModel", "metadataRows") or []:
        for part in row.get("metadataParts") or []:
            t = txt(part.get("text"))
            label = part.get("accessibilityLabel") or t
            if re.search(r"視聴|views?\b|watching", label):
                views = views or label
            elif re.search(r"前$|前に|ago$|公開|配信", t):
                published = published or t
            elif t and not channel:
                channel = t
    badges = [b for _, b in walk(r.get("contentImage"), ("thumbnailBadgeViewModel",))]
    if "PLAYLIST" in kind or "PODCAST" in kind or "ALBUM" in kind:
        image = first(r.get("contentImage"), "image")
        # 再生リストの1行目は「プレイリスト」のような種別なので、チャンネル名としては使わない
        count = next((txt(b.get("text")) for b in badges if b.get("text")), "")
        return {"type": "playlist", "id": cid, "title": title, "count": count,
                "thumbs": thumbs(image), "channel": ""}
    if not VIDEO_ID.match(cid) or ("VIDEO" not in kind and kind):
        return None
    length = next((txt(b.get("text")) for b in badges if seconds(txt(b.get("text")))), "")
    return {
        "type": "video", "id": cid, "title": title,
        "thumbs": video_thumbs(cid, thumbs(first(r.get("contentImage"), "image"))),
        "channel": channel, "channel_id": first(meta.get("image"), "browseId") or "",
        "avatar": thumbs(first(meta.get("image"), "image")),
        "published": published, "views": views, "length": length, "seconds": seconds(length),
        "live": any("LIVE" in b.get("badgeStyle", "") for b in badges),
    }


def parse_channel(r):
    # 今のYouTubeは登録者数を videoCountText に、ハンドルを subscriberCountText に入れてくる
    lines = [txt(r.get("videoCountText")), txt(r.get("subscriberCountText"))]
    return {"type": "channel", "id": r.get("channelId", ""), "title": txt(r.get("title")),
            "thumbs": thumbs(r.get("thumbnail")),
            "subs": next((s for s in lines if s and not s.startswith("@")), ""),
            "handle": next((s for s in lines if s.startswith("@")), "")}


def items_of(node, types=("video", "playlist", "channel")):
    out, seen = [], set()
    for key, r in walk(node, ITEM_KEYS):
        if key == "lockupViewModel":
            item = parse_lockup(r)
        elif key == "channelRenderer":
            item = parse_channel(r)
        else:
            item = parse_video(r)
        if item and item["type"] in types and item["title"] and item["id"] not in seen:
            seen.add(item["id"])
            out.append(item)
    return out


# ---------------------------------------------------------------- API

class Innertube:
    def __init__(self, cfg):
        self.cfg = cfg
        self.visitor = ""
        self.pool = ThreadPoolExecutor(12)
        self._cache, self._lock = {}, threading.Lock()

    def post(self, endpoint, ttl=600, **body):
        key = endpoint + json.dumps(body, sort_keys=True)
        now = time.time()
        with self._lock:
            hit = self._cache.get(key)
            if hit and hit[0] > now:
                return hit[1]
        body["context"] = {"client": {
            "clientName": "WEB", "clientVersion": CLIENT_VERSION,
            "hl": self.cfg["hl"], "gl": self.cfg["gl"], "visitorData": self.visitor}}
        headers = {"Content-Type": "application/json", "Origin": "https://www.youtube.com"}
        data = json.loads(net.fetch(API % endpoint, json.dumps(body).encode(), headers))
        self.visitor = self.visitor or dig(data, "responseContext", "visitorData") or ""
        with self._lock:
            if len(self._cache) > 200:
                self._cache = {k: v for k, v in self._cache.items() if v[0] > now}
                while len(self._cache) > 150:
                    self._cache.pop(next(iter(self._cache)))
            self._cache[key] = (now + ttl, data)
        return data

    # 一覧はすべて (項目, 続きのトークン) で返す
    def search(self, query, params="", token=""):
        if token:
            data = self.post("search", continuation=token)
            root = data.get("onResponseReceivedCommands")
        else:
            body = {"query": query}
            if params:
                body["params"] = params
            data = self.post("search", **body)
            root = dig(data, "contents", "twoColumnSearchResultsRenderer", "primaryContents")
        return items_of(root), last_token(root)

    def playlist(self, pid, token=""):
        """({title, channel, ...}, 動画, 続き)"""
        if token:
            data = self.post("browse", continuation=token)
            root = data.get("onResponseReceivedActions") or data.get("onResponseReceivedEndpoints")
            return {}, items_of(root, ("video",)), last_token(root)
        data = self.post("browse", browseId="VL" + pid)
        h = first(data.get("header"), "playlistHeaderRenderer") or {}
        page = first(data.get("header"), "pageHeaderViewModel")
        info = {
            "id": pid,
            "title": txt(h.get("title")) or txt(dig(page, "title", "dynamicTextViewModel", "text"))
            or dig(data, "metadata", "playlistMetadataRenderer", "title") or "",
            "count": txt(h.get("numVideosText")), "channel": txt(h.get("ownerText")),
            "channel_id": first(h.get("ownerText"), "browseId") or "",
            "views": txt(h.get("viewCountText")), "description": txt(h.get("descriptionText")),
        }
        root = data.get("contents")
        return info, items_of(root, ("video",)), last_token(root)

    def resolve_channel(self, name):
        """@ハンドル や /user/名前 をチャンネルIDにする。"""
        if CHANNEL_ID.match(name):
            return name
        path = name if name.startswith("@") else "user/" + name
        data = self.post("navigation/resolve_url", ttl=86400, url="https://www.youtube.com/" + path)
        found = first(data.get("endpoint"), "browseId") or ""
        return found if CHANNEL_ID.match(found) else ""

    def channel(self, cid):
        page = self.pool.submit(self.post, "browse", browseId=cid)
        uploads = self.pool.submit(self.playlist, "UU" + cid[2:])
        lists = self.pool.submit(self.post, "browse", browseId=cid, params=PLAYLISTS_TAB)
        data = page.result()
        meta = first(data.get("metadata"), "channelMetadataRenderer") or {}
        head = first(data.get("header"), "pageHeaderViewModel") or {}
        subs = ""
        for _, part in walk(head.get("metadata"), ("metadataParts",)):
            for p in part:
                t = p.get("accessibilityLabel") or txt(p.get("text"))
                if re.search(r"登録者|subscriber", t):
                    subs = subs or t
        info = {"id": cid, "title": meta.get("title", ""),
                "description": meta.get("description", ""), "avatar": thumbs(meta.get("avatar")),
                "banner": thumbs(first(head.get("banner"), "image")), "subs": subs}
        videos, token, playlists = [], "", []
        try:
            _, videos, token = uploads.result()
        except Exception:  # 動画が1本もないチャンネルにはアップロード一覧が無い
            videos = items_of(data.get("contents"), ("video",))
        try:
            playlists = items_of(lists.result().get("contents"), ("playlist",))
        except Exception:
            pass
        for v in videos:
            v["channel"] = v["channel"] or info["title"]
            v["channel_id"] = v["channel_id"] or cid
        return info, videos, token, playlists

    def watch(self, vid, playlist="", index=0):
        body = {"videoId": vid}
        if playlist:
            body.update(playlistId=playlist, playlistIndex=index)
        data = self.post("next", **body)
        two = dig(data, "contents", "twoColumnWatchNextResults") or {}
        results = dig(two, "results", "results", "contents") or []
        prim = first(results, "videoPrimaryInfoRenderer") or {}
        sec = first(results, "videoSecondaryInfoRenderer") or {}
        owner = first(sec, "videoOwnerRenderer") or {}
        views = first(prim, "videoViewCountRenderer") or {}
        like = first(first(prim, "likeButtonViewModel"), "defaultButtonViewModel") or {}
        likes = dig(like, "buttonViewModel", "title") or ""
        comments = ""
        for s in results:
            s = s.get("itemSectionRenderer") or {}
            if s.get("sectionIdentifier") == "comment-item-section":
                comments = last_token(s)
        info = {
            "id": vid, "title": txt(prim.get("title")),
            "views": txt(views.get("viewCount")),
            "short_views": txt(views.get("shortViewCount")) or txt(views.get("viewCount")),
            "date": txt(prim.get("dateText")),
            "likes": likes if re.search(r"\d", likes) else "",
            "description": txt(sec.get("attributedDescription")) or txt(sec.get("description")),
            "channel": txt(owner.get("title")),
            "channel_id": first(owner.get("navigationEndpoint"), "browseId") or "",
            "avatar": thumbs(owner.get("thumbnail")), "subs": txt(owner.get("subscriberCountText")),
            "comments_token": comments,
        }
        related = items_of(dig(two, "secondaryResults"), ("video",))
        panel = dig(two, "playlist", "playlist")
        queue = None
        if panel:
            queue = {"id": playlist, "title": panel.get("title", ""),
                     "index": panel.get("currentIndex") or 0,
                     "videos": items_of(panel.get("contents"), ("video",)),
                     "channel": txt(panel.get("longBylineText"))}
        return info, [v for v in related if v["id"] != vid], queue

    def comments(self, token):
        data = self.post("next", continuation=token)
        root = data.get("onResponseReceivedEndpoints")
        payloads = {p.get("key"): p for _, p in walk(data.get("frameworkUpdates"),
                                                    ("commentEntityPayload",))}
        out = []
        for _, thread in walk(root, ("commentThreadRenderer",)):
            p = payloads.get(first(thread.get("commentViewModel"), "commentKey"))
            if not p:
                continue
            a, prop = p.get("author") or {}, p.get("properties") or {}
            out.append({"id": prop.get("commentId", ""), "author": a.get("displayName", ""),
                        "channel_id": a.get("channelId", ""), "avatar": a.get("avatarThumbnailUrl", ""),
                        "text": txt(prop.get("content")), "published": prop.get("publishedTime", ""),
                        "likes": (dig(p, "toolbar", "likeCountNotliked") or "").strip()})
        # 返信用のトークンはスレッドの中にあるので、次ページのトークンはスレッドを除いて探す
        rest = [i for _, items in walk(root, ("continuationItems",)) for i in items
                if "commentThreadRenderer" not in i]
        return out, last_token(rest)


class Mixer:
    """複数の一覧を交互に混ぜた、続きを読める1本の一覧。

    sources は (読む関数, 続きのトークン) の列。関数はトークンを受け取り (項目, 次のトークン) を返す。
    arrange は、1つの一覧から読んだ動画を並べ直す関数。
    """

    def __init__(self, pool, sources, arrange=None):
        self.pool, self.sources, self.arrange = pool, sources, arrange or (lambda videos: videos)
        self.items, self.seen, self.lock = [], set(), threading.Lock()

    def extend(self):
        jobs = [(read, self.pool.submit(read, token)) for read, token in self.sources]
        pages, self.sources, error = [], [], None
        for read, job in jobs:
            try:
                items, token = job.result()
            except Exception as e:
                error = e
                continue
            pages.append(self.arrange([v for v in items if v["type"] == "video" and
                                       (v["seconds"] > 60 or v["live"])]))
            if token:
                self.sources.append((read, token))
        if error and not pages:
            raise error
        for i in range(max(map(len, pages), default=0)):
            for page in pages:
                if i < len(page) and page[i]["id"] not in self.seen:
                    self.seen.add(page[i]["id"])
                    self.items.append(page[i])

    def page(self, offset, count=20):
        """(項目, 続きの位置。無ければ0)"""
        with self.lock:
            for _ in range(3):
                if len(self.items) > offset + count or not self.sources:
                    break
                self.extend()
            more = len(self.items) > offset + count
            return self.items[offset:offset + count], offset + count if more else 0


def popular(yt, query):
    """検索語の「今週の人気動画」を読む関数。"""
    return lambda token: yt.search(query, WEEK_POPULAR, token)


class MixedFeed:
    """決まった検索語の「今週の人気」を混ぜたフィード。30分ごとに新しくする。"""

    def __init__(self, yt, queries, ttl=1800):
        self.yt, self.queries, self.ttl = yt, list(queries), ttl
        self.lock, self.expires, self.mixer = threading.Lock(), 0, None

    def get(self, key=""):
        """key は続きの位置（最初は空）。(項目, 続きのkey) を返す。"""
        with self.lock:
            if time.time() > self.expires:
                mixer = Mixer(self.yt.pool, [(popular(self.yt, q), "") for q in self.queries])
                mixer.extend()
                self.mixer, self.expires = mixer, time.time() + self.ttl
            mixer = self.mixer
        items, more = mixer.page(int(key or 0))
        return items, str(more or "")


class HomeFeed:
    """開くたびに中身が変わるホーム。

    検索語を毎回いくつか選び、最近見た動画の関連動画も混ぜる。前に出した動画は後回しにする。
    見た動画と出した動画はメモリの中だけに置き、サーバーを止めると消える。
    """

    TOPICS, RELATED, KEPT = 6, 3, 5

    def __init__(self, yt, queries):
        self.yt, self.queries, self.lock = yt, list(dict.fromkeys(queries)), threading.Lock()
        self.deck, self.shown, self.watched = [], {}, []
        self.mixers, self.number = {}, 0

    def saw(self, vid):
        with self.lock:
            self.watched = [v for v in self.watched if v != vid][-19:] + [vid]

    def _topics(self, count):
        """検索語を、一通り使い切るまで同じものを選ばずに引く。"""
        chosen = []
        while len(chosen) < min(count, len(self.queries)):
            if not self.deck:
                self.deck = random.sample(self.queries, len(self.queries))
            query = self.deck.pop()
            if query not in chosen:
                chosen.append(query)
        return chosen

    def _related(self, vid):
        return lambda token: (self.yt.watch(vid)[1], "")

    def _arrange(self, videos):
        with self.lock:
            shown, watched = dict(self.shown), set(self.watched)
        videos = [v for v in videos if v["id"] not in watched]
        random.shuffle(videos)
        fresh = [v for v in videos if v["id"] not in shown]
        # まだ出していない動画が少ないときだけ、出してから時間がたったものを足す
        return fresh if len(fresh) >= 5 else fresh + sorted(
            (v for v in videos if v["id"] in shown), key=lambda v: shown[v["id"]])

    def _new(self):
        with self.lock:
            recent = self.watched[-10:]
            related = random.sample(recent, min(self.RELATED, len(recent)))
            sources = [(popular(self.yt, q), "") for q in self._topics(self.TOPICS - len(related))]
            sources += [(self._related(vid), "") for vid in related]
            random.shuffle(sources)
        mixer = Mixer(self.yt.pool, sources, self._arrange)
        mixer.extend()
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
            while len(self.shown) > 1000:
                self.shown.pop(next(iter(self.shown)))
        return items, "%s.%d" % (number, more) if more else ""
