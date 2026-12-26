"""サーバーなしで遊べる1つのHTMLファイル midnight2.html を、web/ の部品から作る。"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))


def read(name):
    with open(os.path.join(HERE, "web", name), encoding="utf-8") as f:
        return f.read()


def build():
    page = read("duo.html")
    for tag, names in (("net.js", ("engine.js", "peer.js", "net.js")), ("explore.js", ("explore.js",)), ("world.js", ("world.js",))):
        old = '<script src="/%s"></script>' % tag
        assert page.count(old) == 1, tag
        page = page.replace(old, "".join("<script>\n%s</script>\n" % read(n) for n in names).rstrip("\n"))
    return page


if __name__ == "__main__":
    with open(os.path.join(HERE, "midnight2.html"), "w", encoding="utf-8", newline="\n") as f:
        f.write(build())
    print("midnight2.html を作りました")
