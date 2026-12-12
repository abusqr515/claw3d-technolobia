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
# The number may carry thousands separators; without this, "1,000 ج.م" counts
# as "000" and every real price looks hand-written.
PRICE_RE = re.compile(r"(?<![\d,\u066c])([\d\u0660-\u0669]+(?:[,\u066c][\d\u0660-\u0669]{3})*)\s*(?:ج\.م|جنيه|جنية|EGP)")
PRICES_JSON = os.environ.get("PRICES_JSON", "https://technolobia-services.pages.dev/prices.json")
ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
# Only real price fields count as "known"; dates and notes in the file are not prices.
PRICE_FIELDS = ("price", "from", "short", "medium", "large", "extra_slide")
# A hand-written price is only a price when it sits in a price sentence.
CONTEXT_RE = re.compile(r"سعر|باقة|باقات|يبدأ من|تبدأ من|تبدأ بـ|يبدأ بـ|تكلفة|السعر")
CONTEXT_WINDOW = 90
# ...and when the number is inside the band of prices we actually charge.
PRICE_MIN = 50
PRICE_MAX = 5000
# Paths whose numbers are not hand-written prices.
# /net-compare compares other companies' internet plans on purpose, and
# /text-diff shows "سعر الشحن 50 جنيه" as a diff example. Neither number is
# our price, so neither belongs in the count.
EXEMPT_RE = re.compile(r"/(gold|samples|articles)(/|$)|/egp/|/net-compare|/text-diff|calc|convert|محول|حاسب")


def get(url: str, limit: int = 400_000) -> tuple:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as response:
        return response.status, response.read(limit).decode("utf-8", "ignore")


def to_int(raw: str) -> int:
    return int(raw.translate(ARABIC_DIGITS).replace(",", "").replace("\u066c", ""))


def known_prices() -> set:
    _, body = get(PRICES_JSON)
    data = json.loads(body)
    known = set()

    def walk(node):
        if isinstance(node, dict):
            for key, value in node.items():
                if key in PRICE_FIELDS and isinstance(value, (int, float)):
                    known.add(int(value))
                elif isinstance(value, (dict, list)):
                    walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(data)
    return known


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

    try:
        known = known_prices()
    except Exception as error:  # noqa: BLE001
        print(f"::error::could not read prices.json: {error}")
        return 1
    print(f"prices.json knows {len(known)} values: {sorted(known)}")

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
        stray = []
        for match in PRICE_RE.finditer(html):
            value = to_int(match.group(1))
            if value in known or not (PRICE_MIN <= value <= PRICE_MAX):
                continue
            start = max(0, match.start() - CONTEXT_WINDOW)
            window = html[start:match.end() + CONTEXT_WINDOW]
            if not CONTEXT_RE.search(window):
                continue
            stray.append(match.group(1))
        if stray:
            with_price += 1
            mentions += len(stray)
            print(f"hand-written {page}: {stray[:5]}")

    if errors and errors == len(pages):
        print("::error::every page failed to load; that is not a clean result")
        return 1
    if with_price == 0:
        print("note: every price on every page matches prices.json (zero hand-written)")

    delta = ""
    if before:
        delta = f" · الفرق {mentions - before.get('stray', 0):+d}"
    today = datetime.datetime.now(datetime.timezone.utc).strftime("%m-%d")
    scope = f"جزئي {len(pages)}/{total_pages}" if partial else f"{len(pages)} صفحة"
    title = f"أسعار بإيد {today} · {mentions} رقم مش في prices.json · على {with_price} صفحة{delta}"

    detail = (
        f"agent-prices stray={mentions} pages={with_price} scanned={len(pages)} "
        f"errors={errors} exempt=1 partial={str(partial).lower()}"
    )

    payload = json.dumps(
        {"title": title, "assignedAgent": AGENT, "status": "Done", "source": detail, "metric": "stray_prices", "measuredNumber": mentions}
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
