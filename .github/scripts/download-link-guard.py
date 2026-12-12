"""Second unattended agent, one real job: guard the store's download links.

Walk a rotating slice of the store's app pages, check every download link on
them, and write a single row to the office board through the keyed agent path.

The slice cursor is stored, not derived from the date: it is read back from the
`next=N` field of this agent's newest row, so a late or skipped run never jumps
ahead. The run fails closed and writes nothing when the cursor cannot be read.

Environment:
  OFFICE_URL        base URL of the office app
  OFFICE_AGENT_KEY  the machine key for the agent path
  STORE             store site to guard (default: the store)
  AGENT_CODE        seat that does the work (default E02)
  SLICE             pages per run (default 40)
  MAX_LINKS         safety cap on links checked per run (default 400)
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
STORE = os.environ.get("STORE", "https://technolobia-store.pages.dev").rstrip("/")
AGENT = os.environ.get("AGENT_CODE", "E02")
SLICE = int(os.environ.get("SLICE", "40"))
MAX_LINKS = int(os.environ.get("MAX_LINKS", "400"))

UA = "technolobia-office-agent/1"
HREF_RE = re.compile(r'href="([^"]+)"')
LOC_RE = re.compile(r"<loc>\s*([^<\s]+)\s*</loc>")
DOWNLOAD_HINTS = ("/apk/", ".apk", "apps.apple.com", "play.google.com", ".exe", ".dmg", "/download")
BLOCKED = (401, 403, 429)


def get(url: str, limit: int = 400_000) -> tuple[int, str]:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as response:
        return response.status, response.read(limit).decode("utf-8", "ignore")


def office_rows() -> list:
    req = urllib.request.Request(
        f"{OFFICE}/auth/login-agent-read?agent={AGENT}&limit=20",
        headers={"x-office-agent-key": KEY, "User-Agent": UA},
    )
    with urllib.request.urlopen(req, timeout=30) as response:
        return json.loads(response.read().decode()).get("rows") or []


def _request(url: str, method: str, extra: dict, hops: int = 4) -> int:
    """Status for one request, following redirects urllib refuses to follow.

    urllib follows 301/302/303/307 but not 308, so a permanent redirect looked
    like a failure. Any 3xx here is followed by hand before it is judged.
    """
    while hops > 0:
        hops -= 1
        req = urllib.request.Request(url, method=method, headers={"User-Agent": UA, **extra})
        try:
            with urllib.request.urlopen(req, timeout=25) as response:
                return response.status
        except urllib.error.HTTPError as error:
            location = error.headers.get("Location") if error.headers else None
            if 300 <= error.code < 400 and location:
                url = urllib.parse.urljoin(url, location)
                continue
            return error.code
    return 0


def link_status(url: str) -> int:
    """Status for one download link, retried once.

    A single network blip must never be reported as a dead link: the whole
    point of this seat is that its numbers are true. 0 means every attempt
    failed, which the caller reports as unknown, not as broken.
    """
    attempts = 0
    last = 0
    while attempts < 2:
        attempts += 1
        status = _request(url, "HEAD", {})
        if status in (405, 501):
            status = _request(url, "GET", {"Range": "bytes=0-0"})
        if status == 0:
            status = _request(url, "GET", {})
        last = status
        if status not in (0, 429, 500, 502, 503, 504):
            return status
    return last


def download_links(html: str, base: str) -> list:
    """Download targets on one page.

    The store sends downloads through /go?u=<url-encoded target>, so the real
    target is inside the query string; checking the raw href would check the
    redirector and miss a dead download.
    """
    found = []
    for href in HREF_RE.findall(html):
        link = href.strip()
        if not link or link.startswith("#") or link.startswith("mailto:"):
            continue
        low = link.lower()
        if "/go?u=" in low:
            raw = link.split("/go?u=", 1)[1].split("&", 1)[0]
            target = urllib.parse.unquote(raw)
            if target.startswith("http"):
                found.append(target)
            continue
        if any(hint in low for hint in DOWNLOAD_HINTS):
            found.append(urllib.parse.urljoin(base, link))
    return found


def main() -> int:
    if not KEY:
        print("::error::OFFICE_AGENT_KEY is not set")
        return 1

    try:
        rows = office_rows()
    except Exception as error:  # noqa: BLE001 - without the cursor we must not write
        print(f"::error::could not read the stored cursor: {error}")
        return 1

    # Only this agent's own rows carry the cursor; other work on the same seat
    # must not be mistaken for one.
    ours = [row for row in rows if str(row.get("source_url") or "").startswith("agent-downloads")]
    cursor = 0
    if ours:
        match = re.search(r"next=(\d+)", ours[0].get("source_url") or "")
        if not match:
            print(f"::error::newest guard row has no next= cursor: {ours[0].get('source_url')!r}")
            return 1
        cursor = int(match.group(1))
    else:
        print("no earlier guard row; starting the slice at the beginning")

    try:
        _, sitemap = get(f"{STORE}/sitemap.xml")
    except Exception as error:  # noqa: BLE001
        print(f"::error::sitemap fetch failed: {error}")
        return 1

    apps = sorted({url for url in LOC_RE.findall(sitemap) if "/app/" in url})
    if not apps:
        print("::error::sitemap has no app pages")
        return 1

    start = cursor % len(apps)
    pages = [apps[(start + i) % len(apps)] for i in range(min(SLICE, len(apps)))]
    next_cursor = (start + len(pages)) % len(apps)

    links = {}
    page_errors = 0
    for page in pages:
        try:
            _, html = get(page, 300_000)
        except Exception as error:  # noqa: BLE001
            page_errors += 1
            print(f"page error {page}: {error}")
            continue
        for link in download_links(html, page):
            links.setdefault(link, page)

    checked = list(links)[:MAX_LINKS]
    if not checked:
        # Zero links found is a detection failure, not a clean result. Never
        # write a green row for it.
        print(f"::error::found no download links on {len(pages)} app pages; not writing a row")
        return 1
    broken, blocked, unknown = [], [], []
    for link in checked:
        status = link_status(link)
        if status in (404, 410):
            broken.append(link)
            print(f"broken {status} {link}")
        elif status == 0:
            unknown.append(link)
            print(f"unknown 0 {link}")
        elif status in BLOCKED or status >= 500:
            blocked.append(link)

    today = datetime.datetime.now(datetime.timezone.utc).strftime("%m-%d")
    pages_ok = len(pages) - page_errors
    # "40 of 40" is the point: a slice that half-loaded must not read as a clean
    # pass over the whole slice.
    title = (
        f"روابط التحميل {today} · {pages_ok}/{len(pages)} صفحة · "
        f"{len(checked)} رابط · {len(broken)} مكسورة · {len(unknown)} مش معروف"
    )

    detail = (
        f"agent-downloads store pages={len(pages)} links={len(checked)} broken={len(broken)} unknown={len(unknown)} "
        f"blocked={len(blocked)} page_errors={page_errors} cursor={start} next={next_cursor} total={len(apps)}"
    )
    if broken:
        detail += " broken_urls=" + " ".join(broken[:6])

    payload = json.dumps(
        {"title": title, "assignedAgent": AGENT, "status": "Done", "source": detail, "metric": "download_links_broken", "measuredNumber": len(broken)}
    ).encode()

    req = urllib.request.Request(
        f"{OFFICE}/auth/login-agent-tasks",
        data=payload,
        method="POST",
        headers={"Content-Type": "application/json", "x-office-agent-key": KEY},
    )
    with urllib.request.urlopen(req, timeout=30) as response:
        answer = response.read().decode()

    print(f"pages={len(pages)} links={len(checked)} broken={len(broken)} blocked={len(blocked)} next={next_cursor}")
    print(f"office answer: {answer}")

    data = json.loads(answer)
    if not data.get("ok") or not data.get("verified"):
        print("::error::the office did not confirm the row")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
