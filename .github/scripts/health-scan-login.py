"""One unattended agent, one real job.

Read a site's sitemap, open every URL in it, count what came back, and write a
single row to the office board through the keyed agent path.

The row title is kept short because the owner reads the board on a phone; the
full counts go in the row's source field.

Environment:
  OFFICE_URL        base URL of the office app
  OFFICE_AGENT_KEY  the machine key for the agent path
  SITE              site to scan (default: the hub)
  MAX_URLS          safety cap on URLs to open (default 500)
"""

import datetime
import json
import os
import re
import sys
import urllib.error
import urllib.request

OFFICE = os.environ.get("OFFICE_URL", "https://technolobia-office.onrender.com").rstrip("/")
KEY = os.environ.get("OFFICE_AGENT_KEY", "")
SITE = os.environ.get("SITE", "https://technolobia-hub.pages.dev").rstrip("/")
MAX_URLS = int(os.environ.get("MAX_URLS", "500"))


def fetch(url: str, limit: int = 400_000):
    request = urllib.request.Request(url, headers={"User-Agent": "technolobia-office-agent/1"})
    with urllib.request.urlopen(request, timeout=25) as response:
        return response.status, response.read(limit).decode("utf-8", "ignore")


def main() -> int:
    if not KEY:
        print("::error::OFFICE_AGENT_KEY is not set")
        return 1

    try:
        _, sitemap = fetch(f"{SITE}/sitemap.xml")
    except Exception as error:  # noqa: BLE001 - report and write the row anyway
        print(f"sitemap fetch failed: {error}")
        sitemap = ""

    all_urls = [u for u in re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", sitemap) if u.startswith("http")]
    urls = all_urls[:MAX_URLS]
    partial = len(urls) < len(all_urls)

    ok = bad = no_canonical = no_title = 0
    for url in urls:
        try:
            status, html = fetch(url, 250_000)
        except urllib.error.HTTPError as error:
            bad += 1
            print(f"{error.code} {url}")
            continue
        except Exception as error:  # noqa: BLE001 - a dead page is a finding
            bad += 1
            print(f"error {url}: {error}")
            continue

        if status == 200:
            ok += 1
        else:
            bad += 1

        head = html[:200_000]
        if not re.search(r"<link[^>]+rel=[\"']canonical[\"']", head, re.I):
            no_canonical += 1
        title = re.search(r"<title[^>]*>(.*?)</title>", head, re.I | re.S)
        if not title or not title.group(1).strip():
            no_title += 1

    today = datetime.datetime.now(datetime.timezone.utc).strftime("%m-%d")
    # Short enough to read on a phone; the numbers live in the source field.
    if partial:
        title = f"مسح صحة {today} · جزئي {ok + bad}/{len(all_urls)} · {bad} أخطاء"
    else:
        title = f"مسح صحة {today} · {ok + bad}/{len(all_urls)} · {bad} أخطاء"

    detail = (
        f"agent-scan hub urls={len(all_urls)} scanned={len(urls)} ok={ok} bad={bad} "
        f"nocanon={no_canonical} notitle={no_title} partial={str(partial).lower()}"
    )

    payload = json.dumps(
        {"title": title, "assignedAgent": "E01", "status": "Done", "source": detail, "metric": "health_errors", "measuredNumber": bad}
    ).encode()

    request = urllib.request.Request(
        f"{OFFICE}/auth/login-agent-tasks",
        data=payload,
        method="POST",
        headers={"Content-Type": "application/json", "x-office-agent-key": KEY},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        answer = response.read().decode()

    print(f"scanned {len(urls)}/{len(all_urls)} urls of {SITE}: 200={ok} bad={bad} no_canonical={no_canonical} no_title={no_title}")
    print(f"office answer: {answer}")

    data = json.loads(answer)
    if not data.get("ok") or not data.get("verified"):
        print("::error::the office did not confirm the row")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
