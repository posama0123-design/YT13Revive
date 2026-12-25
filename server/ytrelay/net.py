"""YouTubeへの接続。動画URLは取得時のIPに紐づくので、全通信をIPv4に揃える。"""
import http.client
import ssl
import urllib.request

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36")
IPV4 = ("0.0.0.0", 0)


class _HTTPS(urllib.request.HTTPSHandler):
    def https_open(self, req):
        def connect(host, **kw):
            return http.client.HTTPSConnection(host, source_address=IPV4, **kw)
        return self.do_open(connect, req, context=_CTX)


_CTX = ssl.create_default_context()
_opener = urllib.request.build_opener(_HTTPS)


def open_url(url, data=None, headers=None, timeout=20):
    """成功時は応答オブジェクト、失敗時は urllib.error.* を送出する。"""
    h = {"User-Agent": UA, "Accept-Language": "ja,en;q=0.8"}
    h.update(headers or {})
    return _opener.open(urllib.request.Request(url, data=data, headers=h), timeout=timeout)


def fetch(url, data=None, headers=None, timeout=20):
    with open_url(url, data, headers, timeout) as r:
        return r.read()
