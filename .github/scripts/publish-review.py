"""Seat E05: review a page before it publishes, and write the verdict as a row.

One verdict per page: pass, or reject with the reasons. Nothing here says
"reviewed" — a page either clears the written checks or it does not, and the
row carries the numbers so anyone can re-measure.

Checks (decided by the owner, 2026-12-12):
  1. prices outside prices.json      -> reject
  2. any link answering 404/410      -> reject
  3. any em dash (U+2014)            -> reject
  4. brand misspelling               -> reject
  5. mobile overflow                 -> measured in the browser, reported as
                                        unchecked by this script
Warnings (logged, never block):
  - Latin digits inside Arabic text (the site's own convention)
  - numbers with no nearby source link

Links answering 403/429/5xx are reported as blocked, not broken: a single
transient answer must never reject a page.
"""

import datetime
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

OFFICE = os.environ.get("OFFICE_URL", "https://technolobia-office.onrender.com").rstrip("/")
KEY = os.environ.get("OFFICE_AGENT_KEY", "")
AGENT = os.environ.get("AGENT_CODE", "E05")
TARGETS = [t.strip() for t in os.environ.get("TARGETS", "").split(",") if t.strip()]
PRICES_URL = os.environ.get("PRICES_URL", "https://technolobia-services.pages.dev/prices.json")
SITEMAP = os.environ.get("SITEMAP", "https://technolobia-hub.pages.dev/sitemap.xml")
STATE_FILE = os.environ.get("STATE_FILE", ".review-state.json")
MAX_TARGETS = int(os.environ.get("MAX_TARGETS", "5"))

UA = "technolobia-office-agent/1"
HREF_RE = re.compile(r'href="([^"#]+)"')
TAG_RE = re.compile(r"<[^>]+>")
BRAND_BAD_RE = re.compile(r"تكنولوبا(?!يا)|تكنلوبيا|تكنولوبياء|Technolobi(?!a)|Technolobiaa")
EM_DASH = "\u2014"
PRICE_WORDS = ("سعر", "باقة", "باقات", "يبدأ من", "تبدأ من", "تبدأ بـ", "يبدأ بـ", "تكلفة", "السعر", "جنيه", "ج.م")


def fetch(url: str, limit: int = 500_000, hops: int = 4) -> tuple:
    """Status and body, following redirects urllib refuses to follow (308)."""
    while hops > 0:
        hops -= 1
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=25) as response:
                return response.status, response.read(limit).decode("utf-8", "ignore")
        except urllib.error.HTTPError as error:
            location = error.headers.get("Location") if error.headers else None
            if 300 <= error.code < 400 and location:
                url = urllib.parse.urljoin(url, location)
                continue
            return error.code, ""
        except Exception:  # noqa: BLE001
            return 0, ""
    return 0, ""


def link_status(url: str) -> int:
    status, _ = fetch(url, limit=2048)
    return status


def known_prices() -> set:
    status, body = fetch(PRICES_URL)
    if status != 200:
        return set()
    values = set()

    def walk(node):
        if isinstance(node, dict):
            for key, value in node.items():
                if key in ("price", "from", "short", "medium", "large", "extra_slide") and isinstance(value, (int, float)):
                    values.add(int(value))
                walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    try:
        walk(json.loads(body))
    except Exception:  # noqa: BLE001
        return set()
    return values


def review(url: str, prices: set) -> dict:
    status, html = fetch(url)
    if status != 200:
        return {"url": url, "verdict": "reject", "reasons": [f"الصفحة نفسها بترد {status}"], "numbers": {}}

    # Strip script and style bodies first: a CSS comment is not published text,
    # and counting it would send someone to fix something a reader never sees.
    visible = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", html)
    text = re.sub(r"\s+", " ", TAG_RE.sub(" ", visible))
    hrefs = sorted({urllib.parse.urljoin(url, h.strip()) for h in HREF_RE.findall(html)})
    links = [h for h in hrefs if not h.startswith(("mailto:", "tel:", "javascript:"))]

    broken, blocked = [], []
    for link in links:
        answer = link_status(link)
        if answer in (404, 410):
            broken.append(f"{answer} {link}")
        elif answer in (0, 401, 403, 429) or answer >= 500:
            blocked.append(f"{answer} {link}")

    em_dashes = text.count(EM_DASH)
    brand = sorted({m.group(0) for m in BRAND_BAD_RE.finditer(text)})
    latin_in_arabic = len(re.findall(r"[\u0600-\u06FF][^0-9\n]{0,14}[0-9]+", text))

    stray_prices = []
    if prices:
        # Thousands separators are part of the number: "2,799 يوان" is one
        # price, not the price 799. And a foreign-currency price is not one of
        # our service prices, so it is never a stray.
        for match in re.finditer(r"\d{1,3}(?:[,\u066C]\d{3})+|\d{1,6}", text):
            value = int(re.sub(r"[,\u066C]", "", match.group(0)))
            window = text[max(0, match.start() - 90): match.end() + 90]
            if not any(word in window for word in PRICE_WORDS):
                continue
            if any(currency in window for currency in ("يوان", "دولار", "ريال", "درهم", "$")):
                continue
            tail = text[match.end(): match.end() + 8]
            if 1900 <= value <= 2100 and not re.match(r"\s*(ج\.م|جنيه)", tail):
                continue
            if value not in prices and 50 <= value <= 5000:
                stray_prices.append(f"{value} «{window.strip()[:60]}»")

    reasons = []
    if broken:
        reasons.append(f"{len(broken)} لينك مكسور ({broken[0]})")
    if em_dashes:
        reasons.append(f"{em_dashes} شرطة طويلة (—) في النص الظاهر")
    if brand:
        reasons.append(f"تهجئة براند: {' · '.join(brand)}")
    if stray_prices:
        reasons.append(f"{len(stray_prices)} سعر بره prices.json ({stray_prices[0]})")

    warnings = []
    if latin_in_arabic:
        warnings.append(f"{latin_in_arabic} رقم لاتيني جوه نص عربي")
    if blocked:
        warnings.append(f"{len(blocked)} لينك محجوب/مش معروف ({blocked[0]})")

    return {
        "url": url,
        "verdict": "reject" if reasons else "pass",
        "reasons": reasons,
        "warnings": warnings,
        "numbers": {
            "links": len(links),
            "broken": len(broken),
            "blocked": len(blocked),
            "em_dash": em_dashes,
            "brand": len(brand),
            "latin_in_arabic": latin_in_arabic,
            "stray_prices": len(stray_prices),
        },
    }


def sitemap_pages(sitemap_url: str) -> list:
    """Every page the sitemap lists. lastmod is not used: the generator stamps
    the whole site with the deploy date, so it cannot tell what changed."""
    status, body = fetch(sitemap_url)
    if status != 200:
        return []
    return [m.group(1).strip() for m in re.finditer(r"(?i)<loc>\s*([^<\s]+)\s*</loc>", body)]


def visible_text(html: str) -> str:
    visible = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", html)
    return re.sub(r"\s+", " ", TAG_RE.sub(" ", visible))


def load_state() -> dict:
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except Exception:  # noqa: BLE001
        return {}


def save_state(state: dict) -> None:
    with open(STATE_FILE, "w", encoding="utf-8") as handle:
        json.dump(state, handle, ensure_ascii=False, indent=0)


def changed_pages(sitemap_url: str, state: dict) -> tuple:
    """Pages whose visible text differs from the stored hash, plus the new state."""
    pages = sitemap_pages(sitemap_url)
    changed = []
    fresh = {}
    for page in pages:
        status, html = fetch(page)
        if status != 200:
            continue
        digest = hashlib.sha1(visible_text(html).encode("utf-8")).hexdigest()[:16]
        fresh[page] = digest
        if state.get(page) != digest:
            changed.append(page)
    return changed, fresh


def already_reviewed() -> set:
    """URLs this seat already wrote a verdict for, read back from its own rows."""
    try:
        req = urllib.request.Request(
            f"{OFFICE}/auth/login-agent-read?agent={AGENT}&limit=20",
            headers={"x-office-agent-key": KEY, "User-Agent": UA},
        )
        with urllib.request.urlopen(req, timeout=30) as response:
            rows = json.loads(response.read().decode()).get("rows") or []
    except Exception:  # noqa: BLE001
        return set()
    seen = set()
    for row in rows:
        match = re.search(r"url=(\S+)", str(row.get("source_url") or ""))
        if match:
            seen.add(match.group(1))
    return seen


def post_row(payload: dict) -> dict:
    req = urllib.request.Request(
        f"{OFFICE}/auth/login-agent-tasks",
        data=json.dumps(payload).encode(),
        method="POST",
        headers={"Content-Type": "application/json", "x-office-agent-key": KEY, "User-Agent": UA},
    )
    with urllib.request.urlopen(req, timeout=30) as response:
        return json.loads(response.read().decode())


def main() -> int:
    if not KEY:
        print("::error::OFFICE_AGENT_KEY is not set")
        return 1
    targets = list(TARGETS)
    if not targets:
        # No hand-written list: take the pages the sitemap says changed today and
        # that have no verdict yet. That is what makes this a gate and not a
        # check somebody remembers to run.
        state = load_state()
        changed, fresh = changed_pages(SITEMAP, state)
        seen = already_reviewed()
        targets = [page for page in changed if page not in seen]
        print(f"pages scanned={len(fresh)} changed={len(changed)} already reviewed={len(seen)} to review={len(targets)}")
        save_state(fresh)
        if not targets:
            print("nothing new to review today; no row written")
            return 0

    prices = known_prices()
    if not prices:
        print("::error::could not read prices.json; refusing to judge prices blind")
        return 1

    written = 0
    failures = 0
    for target in targets[:MAX_TARGETS]:
        result = review(target, prices)
        numbers = result["numbers"]
        path = urllib.parse.urlsplit(target).path or "/"
        head = "عدّى" if result["verdict"] == "pass" else "رفض: " + " · ".join(result["reasons"])
        title = f"مراجعة جودة · {path} · {head}"
        if len(title) > 190:
            title = title[:187] + "..."
        source = (
            f"agent-review url={target} verdict={result['verdict']} "
            f"links={numbers.get('links', 0)} broken={numbers.get('broken', 0)} blocked={numbers.get('blocked', 0)} "
            f"em={numbers.get('em_dash', 0)} brand={numbers.get('brand', 0)} latin={numbers.get('latin_in_arabic', 0)} "
            f"price_stray={numbers.get('stray_prices', 0)} overflow=unchecked numbers_sourced=prices_only "
            f"scope=visible_text_after_strip_script_style location=visible_text"
        )
        if result.get("warnings"):
            source += " warnings=" + " | ".join(result["warnings"])[:200]

        print(f"{result['verdict']} {target} {numbers}")
        answer = post_row({"title": title, "assignedAgent": AGENT, "status": "Done", "source": source, "metric": "review_result", "subjectKey": target, "measuredNumber": 1 if head == "عدّى" else 0})
        print(f"office answer: {answer}")
        if answer.get("ok") and answer.get("verified"):
            written += 1
        else:
            failures += 1

    print(f"rows written={written} failed={failures}")
    if failures or written == 0:
        print("::error::a review that wrote no row did not happen")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
