"""protobufの最小エンコーダー/デコーダー（スキーマ不要、標準ライブラリのみ）。

enc((番号, 値), ...) はメッセージ1個分のbytesを返す。入れ子は enc の結果をそのまま値に渡す。
値が None の項目は書き出さない。空文字列や0は「明示的に設定された値」として書き出す。
"""


def _varint(n):
    if n < 0:
        n += 1 << 64
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def enc(*fields):
    out = bytearray()
    for field in fields:
        if field is None:
            continue
        num, val = field
        if val is None:
            continue
        if isinstance(val, int):  # boolも含む
            out += _varint(num << 3) + _varint(int(val))
        else:
            if isinstance(val, str):
                val = val.encode("utf-8")
            out += _varint(num << 3 | 2) + _varint(len(val)) + val
    return bytes(out)


def _read_varint(buf, pos):
    shift = result = 0
    while True:
        if pos >= len(buf) or shift > 63:
            raise ValueError("壊れたvarint")
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if not b & 0x80:
            return result, pos
        shift += 7


def dec(buf):
    """{番号: [値, ...]} を返す。値は int か bytes。"""
    out, pos = {}, 0
    while pos < len(buf):
        key, pos = _read_varint(buf, pos)
        num, wire = key >> 3, key & 7
        if num == 0:
            raise ValueError("不正なフィールド番号")
        if wire == 0:
            val, pos = _read_varint(buf, pos)
        elif wire in (1, 5):
            size = 8 if wire == 1 else 4
            if pos + size > len(buf):
                raise ValueError("データが途中で切れている")
            val, pos = int.from_bytes(buf[pos:pos + size], "little"), pos + size
        elif wire == 2:
            size, pos = _read_varint(buf, pos)
            if pos + size > len(buf):
                raise ValueError("データが途中で切れている")
            val, pos = bytes(buf[pos:pos + size]), pos + size
        else:
            raise ValueError("未対応のワイヤ型 %d" % wire)
        out.setdefault(num, []).append(val)
    return out


def get(msg, *path, default=None):
    """入れ子をたどって最後の値を返す。無ければ default。"""
    for i, num in enumerate(path):
        vals = msg.get(num)
        if not vals:
            return default
        val = vals[-1]
        if i == len(path) - 1:
            return val
        if not isinstance(val, bytes):
            return default
        try:
            msg = dec(val)
        except ValueError:
            return default
    return default


def text(msg, *path):
    val = get(msg, *path)
    return val.decode("utf-8", "replace") if isinstance(val, bytes) else ""
