"""自宅のPCで小さなサーバーを動かすための共通部品（NetPhoneと真夜中オペレーターで使う）。

LANの中だけで使うか、--public でCloudflare Tunnelを使って外にも公開する（ポート解放は不要）。
"""
import argparse
import asyncio
import ipaddress
import logging
import re
import shutil
import socket
import sys
from urllib.parse import urlsplit

from aiohttp import web

log = logging.getLogger("hosting")


def allowed(request):
    """LANかトンネルからの接続だけを受ける。ほかのサイトのページからの接続も断る。"""
    ip = ipaddress.ip_address(request.remote.split("%")[0])
    if not (ip.is_private or ip.is_loopback or ip.is_link_local):
        return False
    origin = request.headers.get("Origin")
    return not origin or urlsplit(origin).netloc == request.headers.get("Host")


class Discovery(asyncio.DatagramProtocol):
    """iPhoneがLANに流す「サーバーはどこ?」に答える。name="NETPHONE" なら NETPHONE? に NETPHONE!8020 を返す。"""

    def __init__(self, name, port):
        self.question, self.answer = name.encode() + b"?", b"%s!%d" % (name.encode(), port)

    def connection_made(self, transport):
        self.transport = transport

    def datagram_received(self, data, addr):
        if data == self.question and ipaddress.ip_address(addr[0]).is_private:
            self.transport.sendto(self.answer, addr)


def lan_address():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("8.8.8.8", 53))   # UDPなので実際には何も送信されない
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


async def tunnel(port, path=""):
    """cloudflaredを動かし、発行された公開URLを表示する。"""
    process = await asyncio.create_subprocess_exec(
        "cloudflared", "tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:%d" % port,
        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE)
    shown = False
    try:
        async for raw in process.stderr:
            line = raw.decode("utf-8", "replace").strip()
            found = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
            if found and not shown and "api." not in found.group():
                shown = True
                print("\n  ★ 友達に送るURL: %s%s\n    （起動するたびに変わります。知っている人だけが使えるので、公開の場に書かないでください）\n"
                      % (found.group(), path), flush=True)
            elif " ERR " in line:
                log.warning("トンネル: %s", line[:200])
        log.warning("トンネルが終了しました。起動し直してください")
    finally:
        if process.returncode is None:
            process.terminate()


async def _serve(app, title, name, notes, args):
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    try:
        await web.TCPSite(runner, args.host, args.port).start()
        await asyncio.get_running_loop().create_datagram_endpoint(
            lambda: Discovery(name, args.port), local_addr=(args.host, args.port))
    except OSError as e:
        raise SystemExit("ポート %d を使えません。すでに起動していませんか? (%s)" % (args.port, e))
    print("=" * 60)
    print("  %s（止めるには Ctrl+C）" % title)
    for line in notes(args.port, lan_address()):
        print("  " + line)
    print("=" * 60, flush=True)
    if args.public:
        print("  公開URLを準備しています...", flush=True)
        await tunnel(args.port)
    await asyncio.Event().wait()


def main(make_app, title, name, port, notes):
    """notes(port, address) は、起動時に表示する案内の行を返す関数。"""
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--public", action="store_true", help="Cloudflare Tunnelで公開する")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=port)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    if args.public and not shutil.which("cloudflared"):
        raise SystemExit("cloudflared が見つかりません。次のコマンドで入れてください:\n"
                         "  winget install Cloudflare.cloudflared")
    try:
        asyncio.run(_serve(make_app(), title, name, notes, args))
    except KeyboardInterrupt:
        print("終了しました")
