"""YouTubeアプリ(2018年ごろの版)が読むprotobuf応答の組み立て。

フィールド番号は ErikaXGH/YoutubeLocalProxy-Improved (MIT License) の .proto 定義を参考にした。
Android版で確認された番号だが、InnerTubeのメッセージ定義はiOS版と共通。
"""
from .pb import enc

# レンダラー番号
SECTION_LIST, ITEM_SECTION, SHELF = 49399797, 50195462, 51845067
COMPACT_VIDEO, FEED_VIDEO = 50630979, 89018663
PLAYLIST, CHANNEL, MESSAGE = 50742631, 50794305, 58508690
WATCH, BROWSE, SEARCH, NEXT_CONTINUATION = 48687757, 48687626, 48687709, 52047593
BUTTON, TOGGLE = 65153809, 79971800
# アイコン番号
LIKE, LIKED, DISLIKE, DISLIKED, SHARE = 160, 301, 51, 302, 100
# 下部タブはiOS版の番号(YT_TAB_*)。Android版の406〜410では、iOS版はアイコンを出せない
HOME, TRENDING, SUBSCRIPTIONS, LIBRARY = 65, 67, 66, 68


# ---------------------------------------------------------------- 部品

def runs(text):
    return enc((1, enc((1, text)))) if text else None


def pics(items):
    return enc(*[(1, enc((1, u), (2, w or None), (3, h or None))) for u, w, h in items]) \
        if items else None


def go_watch(vid, playlist=None, index=None):
    return enc((WATCH, enc((1, vid), (2, playlist or None), (3, index))))


def go_browse(bid):
    return enc((BROWSE, enc((2, bid)))) if bid else None


def byline(name, cid):
    """authorData: 名前とチャンネルへのリンク"""
    return enc((1, enc((1, name), (5, go_browse(cid))))) if name else None


def context(visitor):
    return enc((2, visitor or None), (7, 0))


def continuation(token):
    return enc((NEXT_CONTINUATION, enc((1, token)))) if token else None


# ---------------------------------------------------------------- 一覧の項目

def compact_video(v):
    who = byline(v["channel"], v["channel_id"])
    return (COMPACT_VIDEO, enc(
        (1, v["id"]), (2, pics(v["thumbs"])), (3, runs(v["title"])), (4, who),
        (5, runs(v["published"])), (6, runs(v["views"])),
        (7, runs("ライブ" if v["live"] else v["length"])), (8, go_watch(v["id"])),
        (10, who), (14, pics(v["avatar"])), (23, runs(v["views"]))))


def feed_video(v):
    length = "ライブ" if v["live"] else v["length"]
    line = " · ".join(filter(None, (v["channel"], v["views"], v["published"])))
    avatar = enc((100346611, enc((1, pics(v["avatar"])), (2, go_browse(v["channel_id"]))))) \
        if v["avatar"] else None
    return (FEED_VIDEO, enc(
        (1, runs(v["title"])), (3, pics(v["thumbs"])), (4, runs(line)), (5, runs(length)),
        (7, go_watch(v["id"])), (14, v["id"]),
        (15, enc((115279480, enc((1, runs(length)))))) if length else None,
        (16, avatar)))


def playlist_item(p):
    return (PLAYLIST, enc(
        (1, p["id"]), (2, pics(p["thumbs"])), (3, runs(p["title"])),
        (4, byline(p["channel"], "")), (5, runs(p["count"])), (6, go_browse("VL" + p["id"])),
        (9, runs(p["count"])), (13, pics(p["thumbs"])), (15, runs(p["count"]))))


def channel_item(c):
    return (CHANNEL, enc(
        (1, c["id"]), (2, pics(c["thumbs"])), (4, runs(c["subs"])), (5, runs(c["handle"])),
        (6, go_browse(c["id"])), (9, runs(c["title"]))))


def message(text):
    return (MESSAGE, enc((1, runs(text))))


def item(i, card="compact"):
    if i["type"] == "playlist":
        return playlist_item(i)
    if i["type"] == "channel":
        return channel_item(i)
    return feed_video(i) if card == "context" else compact_video(i)


# ---------------------------------------------------------------- 一覧の入れ物

def section(*items, header=None, identifier=None):
    """itemSectionRenderer。items は (番号, bytes)。"""
    head = enc((61393757, enc((1, runs(header))))) if header else None
    return (ITEM_SECTION, enc(*[(1, enc(i)) for i in items], (5, head), (7, identifier)))


def section_list(sections, token=""):
    return enc(*[(1, enc(s)) for s in sections], (2, continuation(token)))


def sections_of(items, card):
    # 大きいカードは1枚ずつ別の区画にする（間に区切りが入る）
    if card == "context":
        return [section(item(i, card)) for i in items]
    return [section(*[item(i) for i in items])] if items else []


# ---------------------------------------------------------------- browse / search

def tab(title, browse_id, content, selected=False, identifier=None):
    return enc((58174010, enc(
        (1, go_browse(browse_id)), (2, title), (3, selected),
        (4, enc((SECTION_LIST, content))), (11, identifier))))


def browse(visitor, tabs, header=None):
    return enc((1, context(visitor)), (9, enc((58173949, enc(*[(1, t) for t in tabs])))),
               (13, header))


def browse_more(visitor, content):
    return enc((1, context(visitor)), (10, enc((SECTION_LIST, content))))


def title_header(title):
    return enc((50236216, enc((1, runs(title)))))


def subscribe_button(cid, subs=""):
    return enc((1, runs("チャンネル登録")), (3, 0), (4, 1), (6, 0), (7, cid), (8, 0),
               (12, runs("登録済み")), (13, runs("チャンネル登録")), (16, runs("登録解除")),
               (20, runs(subs)), (23, runs(subs)))


def channel_header(c):
    return enc((46407682, enc(
        (5, c["id"]), (6, c["title"]), (7, go_browse(c["id"])), (9, pics(c["avatar"])),
        (10, pics(c["banner"])), (18, enc((55419609, subscribe_button(c["id"])))),
        (22, runs(c["subs"])), (24, pics(c["banner"])), (25, pics(c["banner"])), (60, 2))))


def playlist_header(p):
    return enc((53272665, enc(
        (1, p["id"]), (3, runs(p["title"])), (5, runs(p["count"])), (6, runs(p["description"])),
        (7, byline(p["channel"], p["channel_id"])), (8, runs(p["views"])), (12, 0), (16, 1))))


def playlist_videos(pid, videos, start=0):
    """再生リストの中身。タップすると続けて再生されるよう、位置も渡す。"""
    out = []
    for n, v in enumerate(videos, start):
        out.append((1, enc((53330184, enc(
            (1, v["id"]), (2, pics(v["thumbs"])), (3, runs(v["title"])), (4, runs(str(n + 1))),
            (5, byline(v["channel"], v["channel_id"])), (6, runs(v["length"])),
            (7, go_watch(v["id"], pid, n)), (11, 1))))))
    return enc(*out, (2, pid))


def search(visitor, items, token):
    body = section_list([section(*[item(i) for i in items])] if items
                        else [section(message("見つかりませんでした"))], token)
    return enc((1, context(visitor)), (4, enc((SECTION_LIST, body))))


def search_more(visitor, items, token):
    return enc((1, context(visitor)),
               (7, enc((SECTION_LIST, section_list(sections_of(items, "compact"), token)))))


# ---------------------------------------------------------------- guide（下のタブバー）

TABS = (("FEwhat_to_watch", "ホーム", HOME), ("FEtrending", "急上昇", TRENDING),
        ("FEsubscriptions", "登録チャンネル", SUBSCRIPTIONS), ("FElibrary", "ライブラリ", LIBRARY))


def guide(visitor):
    entries = [(50982577, enc((1, go_browse(b)), (7, enc((1, icon))), (10, runs(t))))
               for b, t, icon in TABS]
    pivots = [(1, enc((117501096, enc((1, b), (2, go_browse(b)), (3, runs(t)),
                                      (5, enc((1, icon)))))))
              for b, t, icon in TABS]
    return enc((1, context(visitor)),
               (4, enc((46887524, enc(*[(3, enc(e)) for e in entries])))),
               (4, enc((117866661, enc(*pivots)))))


# ---------------------------------------------------------------- 再生ページ

def _rate_button(vid, like, text):
    target = enc((1, vid))

    def rate(status):
        return enc((63158558, enc((1, status), (2, target))))
    toggle = enc((3, 0), (5, enc((1, LIKE if like else DISLIKE))), (6, runs(text)),
                 (7, rate(0 if like else 1)), (8, enc((1, LIKED if like else DISLIKED))),
                 (9, runs(text)), (10, rate(2)))
    return enc((124608045, enc((17, target), (20 if like else 21, 1),
                               (26, enc((TOGGLE, toggle))))))


def _share_button(vid, title):
    url = "https://youtu.be/" + vid
    extras = [(1, enc((1, "android.intent.extra.TEXT"), (2, url))),
              (1, enc((1, "android.intent.extra.SUBJECT"), (2, title)))]
    endpoint = enc((106983893, enc(*extras, (2, "text/plain"), (4, "共有"))))
    button = enc((5, runs("共有")), (7, endpoint), (8, enc((1, SHARE))), (9, endpoint))
    return enc((124608017, enc((22, enc((BUTTON, button))))))


def _slim_metadata(w):
    owner = enc((119170535, enc(
        (1, pics(w["avatar"])), (2, runs(w["channel"])), (3, go_browse(w["channel_id"])),
        (4, enc((55419609, subscribe_button(w["channel_id"], w["subs"])))))))
    expanded = " · ".join(filter(None, (w["views"], w["date"])))
    return (119167901, enc(
        (3, runs(w["title"])), (4, runs(w["short_views"])), (5, runs(expanded)),
        (6, _rate_button(w["id"], True, w["likes"] or "高評価")),
        (6, _rate_button(w["id"], False, "低評価")),
        (6, _share_button(w["id"], w["title"])),
        (8, owner), (9, runs(w["description"])), (14, w["id"])))


def _up_next(related):
    videos = enc(*[(1, enc(compact_video(v))) for v in related])
    toggle = enc((TOGGLE, enc((9, runs("自動再生")))))
    return (SHELF, enc((1, runs("次の動画")), (5, enc((57988071, videos))), (30, toggle)))


def _queue(q):
    entries = [(2, enc((51779701, enc(
        (1, runs(v["title"])), (3, pics(v["thumbs"])), (4, runs(v["channel"])),
        (6, n == q["index"]), (7, go_watch(v["id"], q["id"], n)), (9, runs(v["length"])),
        (10, v["id"]))))) for n, v in enumerate(q["videos"])]
    return enc((50631000, enc((1, q["title"]), *entries, (3, q["index"]), (5, q["id"]),
                              (6, len(q["videos"])), (7, runs(q["title"])),
                              (16, runs(q["channel"])), (17, runs(q["channel"])))))


def _autoplay(related, q):
    prev = after = None
    if q and q["videos"]:
        def at(n):
            return go_watch(q["videos"][n]["id"], q["id"], n) if 0 <= n < len(q["videos"]) else None
        after, prev = at(q["index"] + 1), at(q["index"] - 1)
        auto = after
    else:
        auto = go_watch(related[0]["id"]) if related else None
    if not auto:
        return None
    one = enc((1, 1), (2, auto), (3, after), (4, prev),
              (5, enc((111631903, enc((1, auto))))))
    return enc((46659098, enc((1, one), (3, 8))))


def watch(visitor, w, related, queue, token):
    sections = [section(_slim_metadata(w))]
    if related:
        sections.append(_up_next(related))
    if token:
        sections.append(section(message("コメント"), identifier="comment-item-section"))
    results = enc((1, enc((SECTION_LIST, section_list(sections, token)))),
                  (2, _queue(queue) if queue else None), (3, _autoplay(related, queue)))
    return enc((1, context(visitor)), (7, enc((51779735, results))), (9, go_watch(w["id"])))


def comments_more(visitor, comments, token):
    out = []
    for c in comments:
        who = "%s  👍 %s" % (c["author"], c["likes"]) if c["likes"] not in ("", "0") else c["author"]
        comment = enc((1, runs(who)), (2, pics([(c["avatar"], 88, 88)]) if c["avatar"] else None),
                      (3, go_browse(c["channel_id"])), (4, runs(c["text"])), (9, c["id"]),
                      (28, runs(c["published"])))
        out.append((62285833, enc((1, enc((62285947, comment))))))
    sections = [section(*out)] if out else []
    return enc((1, context(visitor)), (8, enc((SECTION_LIST, section_list(sections, token)))))


# ---------------------------------------------------------------- player

def player_error(visitor, reason):
    return enc((1, context(visitor)), (2, enc((1, 1), (2, reason))))


def _split_format(f):
    """映像だけ、または音声だけのファイル1つ分。"""
    def span(pair):   # 1と2は旧、3と4は新しい位置の番号。どちらを読む版でも通るよう両方入れる
        return enc((1, pair[0]), (2, pair[1]), (3, pair[0]), (4, pair[1]))
    video = f["height"] is not None
    return enc((1, f["itag"]), (2, f["url"]), (5, f["mime"]), (6, f["bitrate"]), (7, f["width"]),
               (8, f["height"]), (9, span(f["init"])), (10, span(f["index"])), (11, f["modified"]),
               (12, f["size"]), (16, f["quality"]), (25, f["fps"]), (26, f["label"]),
               (27, 1 if video else None), (31, f["bitrate"]))


def player(visitor, p):
    """p: id,title,seconds,channel,channel_id,description,views,live,thumbs,hls,menu,split,captions"""
    # 映像と音声が一緒の形式。2つ以上あると、アプリの画質の一覧に並ぶ
    formats = [(2, enc((1, m["itag"]), (2, m["url"]), (5, m["mime"]), (6, m["bitrate"]), (7, m["width"]),
                       (8, m["height"]), (16, m["quality"]), (25, m["fps"]), (26, m["label"]),
                       (31, m["bitrate"]))) for m in p["menu"]]
    streaming = enc((1, 14400), *formats, *[(3, _split_format(f)) for f in p["split"]],
                    (5, p["hls"] or None))
    captions = None
    if p["captions"]:
        tracks = [(1, enc((1, c["url"]), (2, runs(c["name"])), (3, c["vss"]), (4, c["lang"]),
                          (7, 0))) for c in p["captions"]]
        # 音声トラックに字幕の番号を結び付けないと、アプリが字幕一覧を見つけられない
        audio = enc(*[(2, n) for n in range(len(tracks))])
        captions = enc((51621377, enc(*tracks, (2, audio), (4, 0))))
    details = enc((1, p["id"]), (15, p["title"]), (16, p["seconds"]), (19, p["channel_id"]),
                  (20, 0), (21, p["description"]), (22, 1), (25, pics(p["thumbs"])), (31, 1),
                  (32, str(p["views"])), (33, p["channel"]), (37, 0), (41, p["live"]))
    return enc((1, context(visitor)), (2, enc((1, 0), (9, 1))), (4, streaming),
               (10, captions), (11, details))


# ---------------------------------------------------------------- navigation/resolve_url

def resolve(visitor, vid="", browse_id="", query=""):
    target = go_watch(vid) if vid else go_browse(browse_id) if browse_id \
        else enc((SEARCH, enc((1, query))))
    return enc((1, context(visitor)), (2, target))
