"""debからCydiaリポジトリ(静的ファイル一式)を作る。標準ライブラリだけで動く。

使い方: python repo/build_repo.py 入力フォルダ [出力フォルダ]
"""
import bz2
import email.utils
import gzip
import hashlib
import html
import io
import os
import shutil
import sys
import tarfile

HERE = os.path.dirname(os.path.abspath(__file__))
RELEASE = """Origin: YT13 Revive
Label: YT13 Revive
Suite: stable
Version: 1.0
Codename: ios
Architectures: iphoneos-arm
Components: main
Description: YouTube 13.42.6 revival for iOS 9
"""


def ar_members(data):
    if data[:8] != b"!<arch>\n":
        raise ValueError("debファイルではありません")
    pos = 8
    while pos + 60 <= len(data):
        name = data[pos:pos + 16].decode("ascii").strip().rstrip("/")
        size = int(data[pos + 48:pos + 58])
        yield name, data[pos + 60:pos + 60 + size]
        pos += 60 + size + size % 2


def control_of(data):
    for name, body in ar_members(data):
        if name.startswith("control.tar"):
            with tarfile.open(fileobj=io.BytesIO(body)) as tar:
                for member in tar:
                    if os.path.basename(member.name) == "control":
                        return tar.extractfile(member).read().decode("utf-8").strip()
    raise ValueError("controlが見つかりません")


def field(control, name):
    for line in control.splitlines():
        if line.lower().startswith(name.lower() + ":"):
            return line.split(":", 1)[1].strip()
    return ""


def build(source, out):
    debs = sorted(f for f in os.listdir(source) if f.endswith(".deb"))
    if not debs:
        raise SystemExit("%s にdebがありません" % source)
    os.makedirs(os.path.join(out, "debs"), exist_ok=True)
    entries, rows = [], []
    for name in debs:
        with open(os.path.join(source, name), "rb") as f:
            data = f.read()
        control = control_of(data)
        entries.append("%s\nFilename: ./debs/%s\nSize: %d\nMD5sum: %s\nSHA1: %s\nSHA256: %s\n" % (
            control, name, len(data), hashlib.md5(data).hexdigest(),
            hashlib.sha1(data).hexdigest(), hashlib.sha256(data).hexdigest()))
        rows.append('<li><a href="debs/%s">%s %s</a></li>' % (
            html.escape(name, True), html.escape(field(control, "Name")),
            html.escape(field(control, "Version"))))
        shutil.copyfile(os.path.join(source, name), os.path.join(out, "debs", name))
    packages = "\n".join(entries).encode("utf-8")
    files = {"Packages": packages, "Packages.bz2": bz2.compress(packages),
             "Packages.gz": gzip.compress(packages, mtime=0)}
    release = RELEASE + "Date: %s\n" % email.utils.formatdate(usegmt=True)
    for title, algorithm in (("MD5Sum", "md5"), ("SHA256", "sha256")):
        release += title + ":\n" + "".join(" %s %d %s\n" % (
            hashlib.new(algorithm, body).hexdigest(), len(body), name) for name, body in files.items())
    files["Release"] = release.encode("utf-8")
    files["index.html"] = (
        "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>"
        "<title>YT13 Revive</title><body style='font-family:sans-serif;margin:2em'>"
        "<h1>YT13 Revive</h1><p>Cydiaのソースとして追加してください。iOS 9では、"
        "PCの中継サーバーの <b>http://PCのアドレス:8013/repo/</b> を使います。</p>"
        "<ul>%s</ul>" % "".join(rows)).encode("utf-8")
    for name, body in files.items():
        with open(os.path.join(out, name), "wb") as f:
            f.write(body)
    icon = os.path.join(HERE, "CydiaIcon.png")
    if os.path.exists(icon):
        shutil.copyfile(icon, os.path.join(out, "CydiaIcon.png"))
    return len(debs)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    target = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, "public")
    print("%d個のdebから %s を作りました" % (build(sys.argv[1], target), target))
