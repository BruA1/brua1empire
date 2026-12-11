"""Build or check the video sitemap from canonical watch-page VideoObject metadata."""
import argparse
import datetime as dt
import json
import pathlib
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from html import escape

ROOT = pathlib.Path(__file__).resolve().parents[1]
ORIGIN = "https://brua1.com"
SITEMAP = "http://www.sitemaps.org/schemas/sitemap/0.9"
VIDEO = "http://www.google.com/schemas/sitemap-video/1.1"
TARGET = "video-sitemap.xml"
NS = {"s": SITEMAP, "v": VIDEO}

def read_local(path):
    return (ROOT / path).read_text(encoding="utf-8")

def read_live(path):
    # Use the same HTTP client as the existing successful production smoke checks.
    # No redirects or changes to the site's access controls.
    with tempfile.TemporaryDirectory() as directory:
        body = pathlib.Path(directory) / "body"
        headers = pathlib.Path(directory) / "headers"
        result = subprocess.run([
            "curl", "--fail", "--silent", "--show-error", "--retry", "2",
            "--max-time", "25", "--dump-header", str(headers), "--output", str(body),
            "--write-out", "%{http_code}\\n%{content_type}", ORIGIN + "/" + path
        ], check=True, capture_output=True, text=True)
        status, content_type = result.stdout.splitlines()
        assert status == "200", (path, status)
        assert not re.search(r"^x-robots-tag:[^\r\n]*noindex", headers.read_text(encoding="iso-8859-1"), re.I | re.M), path
        if path == TARGET:
            assert content_type.split(";")[0].strip() in ("application/xml", "text/xml"), (path, content_type)
        return body.read_text(encoding="utf-8")

def generate(read, live=False):
    root = ET.fromstring(read("sitemap.xml"))
    assert root.tag == "{" + SITEMAP + "}urlset"
    all_urls = [n.text for n in root.findall("s:url/s:loc", NS)]
    assert len(all_urls) == len(set(all_urls))
    urls = [u for u in all_urls if u and re.fullmatch(ORIGIN.replace(".", r"\.") + r"/lesson-[a-z0-9-]+", u)]
    assert urls, "No public watch pages"
    chunks = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="' + SITEMAP + '" xmlns:video="' + VIDEO + '">']
    ids = set()
    for url in urls:
        slug = url.removeprefix(ORIGIN + "/")
        page = read(slug if live else slug + ".html")
        assert '<link rel="canonical" href="' + url + '">' in page
        assert not re.search(r'<meta[^>]+name=["\']robots["\'][^>]*noindex', page, re.I)
        match = re.search(r'<script type="application/ld\+json">([\s\S]*?)</script>', page)
        assert match, slug
        v = json.loads(match.group(1))
        assert v["@type"] == "VideoObject" and v["url"] == url
        embed = v["embedUrl"]
        found = re.fullmatch(r"https://www\.youtube-nocookie\.com/embed/([A-Za-z0-9_-]{11})", embed)
        assert found and found.group(1) not in ids
        ids.add(found.group(1))
        assert len(re.findall(r"<iframe\b", page)) == 1 and 'src="' + embed + '"' in page
        assert v["thumbnailUrl"] == ["https://i.ytimg.com/vi/" + found.group(1) + "/default.jpg"]
        assert 0 < len(v["name"]) <= 100 and 0 < len(v["description"]) <= 2048
        d = re.fullmatch(r"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", v["duration"])
        assert d
        hours, minutes, seconds = (int(x or 0) for x in d.groups())
        duration = hours*3600 + minutes*60 + seconds
        assert 1 <= duration <= 28800
        published = dt.datetime.fromisoformat(v["uploadDate"].replace("Z", "+00:00"))
        assert published.tzinfo is not None
        fields = [("thumbnail_loc", v["thumbnailUrl"][0]), ("title", v["name"]), ("description", v["description"]), ("player_loc", embed), ("duration", str(duration)), ("publication_date", v["uploadDate"])]
        chunks.extend(["  <url>", "    <loc>" + escape(url, quote=False) + "</loc>", "    <video:video>"])
        chunks.extend("      <video:" + k + ">" + escape(value, quote=False) + "</video:" + k + ">" for k,value in fields)
        chunks.extend(["    </video:video>", "  </url>"])
    chunks.append("</urlset>")
    return "\n".join(chunks) + "\n", urls

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    assert not (args.write and args.live)
    read = read_live if args.live else read_local
    expected, urls = generate(read, live=args.live)
    if args.write:
        (ROOT / TARGET).write_text(expected, encoding="utf-8")
    actual = read(TARGET)
    assert actual == expected, "Video sitemap differs from canonical watch-page metadata; run --write locally"
    parsed = ET.fromstring(actual)
    assert parsed.tag == "{" + SITEMAP + "}urlset"
    assert [u.findtext("s:loc", namespaces=NS) for u in parsed] == urls
    assert all(len(u.findall("v:video", NS)) == 1 for u in parsed)
    assert "Sitemap: " + ORIGIN + "/" + TARGET in read("robots.txt").splitlines()
    assert "!" + TARGET in read_local(".assetsignore").splitlines()
    assert not any("/api/" in u for u in urls)
    print(f"PASS: {len(urls)} canonical video sitemap entries match exact watch-page metadata and robots.txt" + (" (live)" if args.live else ""))

if __name__ == "__main__":
    main()
