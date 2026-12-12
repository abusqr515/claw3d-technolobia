"""Seat E04: the daily numbers line — one decision, built on the board's numbers.

Reads the newest board rows, counts what the working seats actually produced
today, and writes exactly one row: the single thing the numbers say needs a
decision. No dashboard, no list of everything. One line.

A day with nothing to decide says so. It never invents a decision to look busy.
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
AGENT = os.environ.get("AGENT_CODE", "E04")

# The seats that are supposed to write a row every day. A seat here with no row
# today is silent, and silence is the decision this seat exists to surface.
WORKING_SEATS = [s.strip() for s in os.environ.get("WORKING_SEATS", "E01,E02,E03,W02").split(",") if s.strip()]

UA = "technolobia-office-agent/1"


def get(url: str) -> dict:
    req = urllib.request.Request(url, headers={"x-office-agent-key": KEY, "User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as response:
        return json.loads(response.read().decode())


def post(payload: dict) -> dict:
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

    try:
        rows = get(f"{OFFICE}/auth/login-agent-read?limit=20").get("rows") or []
    except Exception as error:  # noqa: BLE001
        print(f"::error::could not read the board: {error}")
        return 1

    if not rows:
        print("::error::the board returned no rows at all; that is not a clean day")
        return 1

    today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    todays = [row for row in rows if str(row.get("created_at") or "").startswith(today)]

    wrote = {}
    for row in todays:
        code = str(row.get("assigned_agent") or "?")
        wrote[code] = wrote.get(code, 0) + 1

    silent = [seat for seat in WORKING_SEATS if wrote.get(seat, 0) == 0]

    # One row per seat: the newest. Summing every row of the day would count the
    # same defect once per run and inflate the number the decision rests on.
    newest = {}
    for row in todays:
        code = str(row.get("assigned_agent") or "?")
        if code not in newest:
            newest[code] = row

    broken = 0
    broken_urls = []
    unknown = 0
    for code, row in newest.items():
        # Never read numbers back out of this seat's own row: it would count its
        # own previous answer as a finding and inflate every day after the first.
        if code == AGENT:
            continue
        source = str(row.get("source_url") or "")
        match = re.search(r"broken=(\d+)", source)
        if match:
            broken += int(match.group(1))
            urls = re.search(r"broken_urls=(\S+)", source)
            if urls:
                broken_urls.append(urls.group(1))
        match = re.search(r"unknown=(\d+)", source)
        if match:
            unknown += int(match.group(1))

    # One decision, in the order that matters: a real defect first, then a seat
    # that stopped reporting, then the honest "nothing today".
    if broken > 0:
        target = broken_urls[0] if broken_urls else "رابط في المتجر"
        decision = f"رابط مكسور حقيقي: {target} — يتصلح قبل أي حاجة تانية"
        slug = "fix-broken-link"
    elif silent:
        decision = f"مقعد صامت النهاردة: {' · '.join(silent)} — يا يشتغل يا يتشال"
        slug = "silent-seat"
    elif unknown > 0:
        decision = f"{unknown} رابط مش معروف — القياس نفسه محتاج يتصلح قبل أي قرار"
        slug = "unknown-measurement"
    else:
        decision = "مفيش حاجة محتاجة قرار النهاردة"
        slug = "nothing"

    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%m-%d")
    title = f"أرقام {stamp} · {decision}"
    if len(title) > 190:
        title = title[:187] + "..."

    source = (
        f"agent-numbers rows_today={len(todays)} seats_reported={len(newest)} rows_read={len(rows)} "
        f"seats={','.join(f'{k}:{v}' for k, v in sorted(wrote.items())) or 'none'} "
        f"silent={','.join(silent) or 'none'} broken={broken} unknown={unknown} decision={slug}"
    )

    print(f"rows today={len(todays)} silent={silent} broken={broken} unknown={unknown} decision={slug}")
    answer = post({"title": title, "assignedAgent": AGENT, "status": "Done", "source": source, "metric": "broken_links_reported", "measuredNumber": broken})
    print(f"office answer: {answer}")
    if not answer.get("ok") or not answer.get("verified"):
        print("::error::the office did not confirm the row")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
