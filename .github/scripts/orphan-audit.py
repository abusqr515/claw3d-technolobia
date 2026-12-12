"""Seat W02: find orphan pages — pages no other page links to.

A page is an orphan when it is in the site's sitemap and no other page on the
same site links to it. Search engines reach orphans only by the sitemap, which
is exactly the case this guards against.

Output is one row: orphans found, pages scanned, and the change since yesterday.
"""

import datetime
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

OFFICE = os.environ.get("OFFICE_URL", "https://technolobia-office.onrender.com").rstrip("/")
KEY = os.environ.get("OFFICE_AGENT_KEY", "")
AGENT = os.environ.get("AGENT_CODE", "W02")
SITES = [s.strip() for s in os.environ.get(
    "SITES",
    "https://technolobia-hub.pages.dev,https://technolobia-services.pages.dev,"
    "https://technolobia-tools.pages.dev,https://technolobia-store.pages.dev",
).split(",") if s.strip()]
MAX_PAGES = int(os.environ.get("MAX_PAGES", "1500"))

UA = "technolobia-office-agent/1"
LOC_RE = re.compile(r"<loc>\s*([^<\s]+)\s*</loc>")
HREF_RE = re.compile(r'href="([^"#]+)"')


def get(url: str, limit: int = 400_000) -> tuple:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as response:
        return response.status, response.read(limit).decode("utf-8", "ignore")


def previous() -> dict:
    req = urllib.request.Request(
        f"{OFFICE}/auth/login-agent-read?agent={AGENT}&limit=20",
        headers={"x-office-agent-key": KEY, "User-Agent": UA},
    )
    with urllib.request.urlopen(req, timeout=30) as response:
        rows = json.loads(response.read().decode()).get("rows") or []
    ours = [r for r in rows if str(r.get("source_url") or "").startswith("agent-orphans")]
    if not ours:
        return {}
    return {k: int(v) for k, v in re.findall(r"(\w+)=(-?\d+)", str(ours[0].get("source_url") or ""))}


def norm(url: str) -> str:
    parsed = urllib.parse.urlsplit(url)
    path = parsed.path.rstrip("/") or "/"
    return f"{parsed.scheme}://{parsed.netloc}{path}"


def main() -> int:
    if not KEY:
        print("::error::OFFICE_AGENT_KEY is not set")
        return 1

    try:
        before = previous()
    except Exception as error:  # noqa: BLE001
        print(f"::error::could not read yesterday's row: {error}")
        return 1

    pages = []
    for site in SITES:
        try:
            _, sitemap = get(f"{site}/sitemap.xml")
        except Exception as error:  # noqa: BLE001
            print(f"::error::sitemap failed for {site}: {error}")
            return 1
        urls = [norm(u) for u in LOC_RE.findall(sitemap) if u.startswith("http")]
        print(f"{site}: {len(urls)} urls")
        pages.extend(urls)

    total_pages = len(pages)
    partial = total_pages > MAX_PAGES
    pages = pages[:MAX_PAGES]
    known = set(pages)

    inbound = {url: 0 for url in pages}
    errors = 0
    for page in pages:
        try:
            _, html = get(page)
        except Exception:  # noqa: BLE001
            errors += 1
            continue
        seen = set()
        for href in HREF_RE.findall(html):
            target = norm(urllib.parse.urljoin(page, href))
            if target in known and target != page and target not in seen:
                seen.add(target)
                inbound[target] += 1

    orphans = sorted(url for url, count in inbound.items() if count == 0)
    if errors and errors == len(pages):
        print("::error::every page failed to load; that is not a clean result")
        return 1

    delta = ""
    if before:
        delta = f" · الفرق {len(orphans) - before.get('orphans', 0):+d}"
    today = datetime.datetime.now(datetime.timezone.utc).strftime("%m-%d")
    scope = f"جزئي {len(pages)}/{total_pages}" if partial else f"{len(pages)} صفحة"
    title = f"صفحات يتيمة {today} · {len(orphans)} من {scope}{delta}"

    detail = f"agent-orphans orphans={len(orphans)} scanned={len(pages)} errors={errors} partial={str(partial).lower()}"
    if orphans:
        detail += " sample=" + " ".join(o.split("://", 1)[1] for o in orphans[:6])

    payload = json.dumps({"title": title, "assignedAgent": AGENT, "status": "Done", "source": detail, "metric": "orphan_pages", "measuredNumber": len(orphans)}).encode()
    req = urllib.request.Request(
        f"{OFFICE}/auth/login-agent-tasks",
        data=payload,
        method="POST",
        headers={"Content-Type": "application/json", "x-office-agent-key": KEY},
    )
    with urllib.request.urlopen(req, timeout=30) as response:
        answer = response.read().decode()

    print(f"orphans={len(orphans)} scanned={len(pages)} errors={errors}")
    for url in orphans[:10]:
        print(f"orphan {url}")
    print(f"office answer: {answer}")

    data = json.loads(answer)
    if not data.get("ok") or not data.get("verified"):
        print("::error::the office did not confirm the row")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
