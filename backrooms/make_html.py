"""サーバーなしで遊べる1つのHTMLファイル backrooms.html を、web/ の部品から作る。"""
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))


def read(name):
    with open(os.path.join(HERE, "web", name), encoding="utf-8") as f:
        return f.read()


def build():
    page, count = re.subn(r'<script src="([\w.]+)"></script>', lambda m: "<script>\n%s</script>\n" % read(m.group(1)), read("index.html"))
    assert count == 8, count
    return page


if __name__ == "__main__":
    with open(os.path.join(HERE, "backrooms.html"), "w", encoding="utf-8", newline="\n") as f:
        f.write(build())
    print("backrooms.html を作りました")
