"""iPhoneの画面を、このPCのブラウザに映す（PC Mirror 9用）。

最後の1枚だけをメモリに置き、ファイルには保存しない。見られるのはこのPCの中からだけ。
"""
import threading
import time

MAX_FRAME = 3 * 1024 * 1024
LOST = 12          # これだけ届かなければ、止まったとみなす秒数

PAGE = """<!doctype html><html lang=ja><meta charset=utf-8><meta name=viewport content="width=device-width">
<title>iPhoneの画面</title>
<style>
body{margin:0;height:100vh;display:flex;flex-direction:column;background:#15171c;color:#e8eaf0;
font:15px system-ui,"Yu Gothic UI",sans-serif}
header{display:flex;gap:12px;align-items:center;padding:8px 14px;background:#20232b}
#state{flex:1}button{font:inherit;color:inherit;background:#343945;border:0;border-radius:6px;padding:6px 12px;cursor:pointer}
button:focus-visible{outline:2px solid #7ab8ff}
main{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden}
img{max-width:100%;max-height:100%;border-radius:6px}img[hidden]{display:none}
</style>
<header><span id=state>待っています</span><button id=turn>回転</button><button id=save>この画面を保存</button></header>
<main><p id=help>4sで「PCに映す」を開き、「開始」を押してください。</p><img id=view alt="iPhoneの画面" hidden></main>
<script>
const view=document.getElementById("view"),state=document.getElementById("state"),help=document.getElementById("help");
let angle=0,number=0,last="";
function fit(){const box=document.querySelector("main"),side=angle%180!==0;
view.style.maxWidth=(side?box.clientHeight:box.clientWidth)+"px";view.style.maxHeight=(side?box.clientWidth:box.clientHeight)+"px";
view.style.transform="rotate("+angle+"deg)"}
addEventListener("resize",fit);
document.getElementById("turn").onclick=()=>{angle=(angle+90)%360;fit()};
document.getElementById("save").onclick=()=>{if(!last)return;const a=document.createElement("a");a.href=last;
a.download="iphone-"+new Date().toISOString().slice(0,19).replace(/[:T]/g,"-")+".jpg";a.click()};
(async()=>{for(;;){try{
const r=await fetch("/screen/next?after="+number,{cache:"no-store"});
if(r.status===200){const old=last;number=+r.headers.get("X-Number");last=URL.createObjectURL(await r.blob());
view.src=last;view.hidden=false;help.hidden=true;if(old)setTimeout(()=>URL.revokeObjectURL(old),1000);state.textContent="● 表示中";fit()}
else if(r.headers.get("X-Live")!=="1"){view.hidden=true;help.hidden=false;state.textContent="待っています";number=0}
}catch(e){state.textContent="サーバーにつながりません";await new Promise(f=>setTimeout(f,2000))}}})();
</script></html>"""


class Screen:
    def __init__(self):
        self._changed = threading.Condition()
        self._image, self._number, self._time = None, 0, 0.0

    def put(self, image):
        """1枚受け取る。新しく始まったときだけTrue。"""
        if not image.startswith(b"\xff\xd8") or len(image) > MAX_FRAME:
            raise ValueError("画面の画像ではありません")
        with self._changed:
            started = not self.live()
            self._image, self._time = image, time.monotonic()
            self._number += 1
            self._changed.notify_all()
            return started

    def stop(self):
        with self._changed:
            self._image = None
            self._changed.notify_all()

    def live(self):
        return self._image is not None and time.monotonic() - self._time < LOST

    def after(self, number, wait=5):
        """number より新しい1枚を (番号, 画像, 表示中か) で返す。なければ少し待つ。"""
        with self._changed:
            self._changed.wait_for(lambda: self.live() and self._number != number, wait)
            live = self.live()
            fresh = live and self._number != number
            return self._number, self._image if fresh else None, live


def is_local_viewer(address, headers):
    """見てよい相手か。このPCのブラウザで、このページ自身から開いたときだけ。"""
    host = headers.get("Host", "").rsplit(":", 1)[0]
    return address in ("127.0.0.1", "::1") and host in ("127.0.0.1", "localhost") \
        and headers.get("Sec-Fetch-Site", "none") in ("none", "same-origin")
