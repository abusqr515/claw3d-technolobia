"""Seat E03: audit hand-written prices across the sites.

Counts a price as: a number followed by a price unit, present in the raw HTML
of a page (not the rendered text, not prices.json). Paths that carry numbers
that are not prices (calculators, converters, gold pages, samples) are exempt,
the same way the publish gate exempts them.

Output is one row: pages scanned, pages with a price, total price mentions, and
the change since yesterday's row.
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
AGENT = os.environ.get("AGENT_CODE", "E03")
SITES = [s.strip() for s in os.environ.get(
    "SITES",
    "https://technolobia-hub.pages.dev,https://technolobia-services.pages.dev,"
    "https://technolobia-tools.pages.dev,https://technolobia-store.pages.dev",
).split(",") if s.strip()]
MAX_PAGES = int(os.environ.get("MAX_PAGES", "1200"))

UA = "technolobia-office-agent/1"
LOC_RE = re.compile(r"<loc>\s*([^<\s]+)\s*</loc>")
# A price is a number plus one of these units, in the raw HTML.
PRICE_RE = re.compile(r"\d+\s*(?:ج\.م|جنيه|جنية|EGP)")
# Paths whose numbers are not hand-written prices.
EXEMPT_RE = re.compile(r"/(gold|samples)(/|$)|calc|convert|محول|حاسب")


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
    ours = [r for r in rows if str(r.get("source_url") or "").startswith("agent-prices")]
    if not ours:
        return {}
    body = str(ours[0].get("source_url") or "")
    found = dict(re.findall(r"(\w+)=(-?\d+)", body))
    return {k: int(v) for k, v in found.items()}


def main() -> int:
    if not KEY:
        print("::error::OFFICE_AGENT_KEY is not set")
        return 1

    try:
        before = previous()
    except Exception as error:  # noqa: BLE001 - no baseline means no honest delta
        print(f"::error::could not read yesterday's row: {error}")
        return 1

    pages = []
    for site in SITES:
        try:
            _, sitemap = get(f"{site}/sitemap.xml")
        except Exception as error:  # noqa: BLE001
            print(f"::error::sitemap failed for {site}: {error}")
            return 1
        urls = [u for u in LOC_RE.findall(sitemap) if u.startswith("http")]
        kept = [u for u in urls if not EXEMPT_RE.search(u)]
        print(f"{site}: {len(urls)} urls, {len(kept)} after exemptions")
        pages.extend(kept)

    total_pages = len(pages)
    partial = total_pages > MAX_PAGES
    pages = pages[:MAX_PAGES]
    if not pages:
        print("::error::no pages to scan")
        return 1

    with_price = 0
    mentions = 0
    errors = 0
    for page in pages:
        try:
            _, html = get(page, 400_000)
        except Exception as error:  # noqa: BLE001
            errors += 1
            print(f"page error {page}: {error}")
            continue
        found = PRICE_RE.findall(html)
        if found:
            with_price += 1
            mentions += len(found)

    if with_price == 0:
        print("::error::zero pages carried a price; that is a detection failure, not a clean result")
        return 1

    delta = ""
    if before:
        delta = f" · الفرق {with_price - before.get('pages', 0):+d}"
    today = datetime.datetime.now(datetime.timezone.utc).strftime("%m-%d")
    scope = f"جزئي {len(pages)}/{total_pages}" if partial else f"{len(pages)} صفحة"
    title = f"تدقيق الأسعار {today} · {scope} · {with_price} فيها سعر · {mentions} سعر{delta}"

    detail = (
        f"agent-prices pages={with_price} mentions={mentions} scanned={len(pages)} "
        f"errors={errors} exempt=1 partial={str(partial).lower()}"
    )

    payload = json.dumps(
        {"title": title, "assignedAgent": AGENT, "status": "Done", "source": detail}
    ).encode()

    req = urllib.request.Request(
        f"{OFFICE}/auth/login-agent-tasks",
        data=payload,
        method="POST",
        headers={"Content-Type": "application/json", "x-office-agent-key": KEY},
    )
    with urllib.request.urlopen(req, timeout=30) as response:
        answer = response.read().decode()

    print(f"pages={len(pages)} with_price={with_price} mentions={mentions} errors={errors}")
    print(f"office answer: {answer}")

    data = json.loads(answer)
    if not data.get("ok") or not data.get("verified"):
        print("::error::the office did not confirm the row")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
