"""Loopback-only experiment. Request headers select a representation, never access rights."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from xml.sax.saxutils import escape

build = Path(__file__).resolve().parents[2] / 'build'
site = build / 'reader-pilot'
documents = json.loads((build / 'crawler-pilot.json').read_text())
origin = 'http://127.0.0.1:8768'
crawler = re.compile(
    r'\b(Googlebot|Google-InspectionTool|bingbot|OAI-SearchBot|ChatGPT-User|'
    r'Claude-SearchBot|Claude-User|PerplexityBot|Perplexity-User)\b', re.I)
sitemap = ('<?xml version="1.0" encoding="UTF-8"?>'
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
           ''.join(f'<url><loc>{escape(origin + path)}</loc></url>' for path in documents)
           + '</urlset>')


class Pilot(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(site), **kwargs)

    def send_head(self):
        path = urlsplit(self.path).path
        if path == '/sitemap.xml':
            return self.respond('application/xml', sitemap)
        if path == '/robots.txt':
            return self.respond('text/plain', f'Sitemap: {origin}/sitemap.xml\n')
        if path in documents:
            bot = crawler.search(self.headers.get('User-Agent', ''))
            navigation = (self.headers.get('Sec-Fetch-Mode') == 'navigate' and
                          self.headers.get('Sec-Fetch-Dest') in ('document', 'iframe'))
            if navigation and not bot:
                return self.respond('text/html', (site / 'index.html').read_text())
            return self.respond('text/html', documents[path])
        if path.startswith('/read/'):
            self.send_error(404)
            return None
        return super().send_head()

    def respond(self, mime, text):
        data = text.encode()
        self.send_response(200)
        self.send_header('Content-Type', mime + '; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Vary', 'User-Agent, Sec-Fetch-Mode, Sec-Fetch-Dest')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        return io.BytesIO(data)


if __name__ == '__main__':
    ThreadingHTTPServer(('127.0.0.1', 8768), Pilot).serve_forever()
