"""test_net の相手をするHTTPとHTTPS(自己署名)のサーバーを立て、引数のプログラムを実行する。"""
import http.server
import os
import ssl
import subprocess
import sys
import tempfile
import threading

BODY = bytes(i % 251 for i in range(300000))


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.close_connection = True
        self.send_response(200)
        if self.path == "/chunked":
            self.send_header("Transfer-Encoding", "chunked")
        elif self.path != "/close":
            self.send_header("Content-Length", str(len(BODY)))
        self.end_headers()
        if self.path == "/chunked":
            at, size = 0, 1
            while at < len(BODY):
                part = BODY[at:at + size]
                self.wfile.write(b"%x\r\n%s\r\n" % (len(part), part))
                at, size = at + size, size * 3 % 40009 + 1
            self.wfile.write(b"0\r\n\r\n")
        else:
            self.wfile.write(BODY[:1000] if self.path == "/cut" else BODY)


class Server(http.server.ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        pass   # 証明書を断られた接続は、ここでは失敗して当然


def start(context=None):
    server = Server(("127.0.0.1", 0), Handler)
    if context:
        server.socket = context.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return str(server.server_address[1])


with tempfile.TemporaryDirectory() as folder:
    key, cert = os.path.join(folder, "key.pem"), os.path.join(folder, "cert.pem")
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert,
                    "-days", "2", "-subj", "/CN=localhost"], check=True, stderr=subprocess.DEVNULL)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    sys.exit(subprocess.run([sys.argv[1], start(), start(context)], timeout=120).returncode)
