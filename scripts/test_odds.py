"""
Checks which bookies have NBA player props on RapidOddsAPI, before paying for anything.
Run it with test-odds.bat. Uses up to about 16 of the 250 free credits.

Your key stays in odds-key.txt on this computer. That file and the saved sample are never uploaded.
"""

import json
import os
import sys
from collections import defaultdict

import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEY_FILE = os.path.join(ROOT, "odds-key.txt")
SAMPLE = os.path.join(ROOT, "odds-sample.json")
API = os.environ.get("ODDS_API_URL", "https://api.rapidoddsapi.com")
BOOKS = ["Sportsbet", "Bet365", "Ladbrokes", "Dabble", "TAB"]
STATS = [("PTS", "player_points"), ("REB", "player_rebounds"), ("AST", "player_assists"),
         ("3PM", "player_made_threes"), ("PRA", "player_points_rebounds_assists"),
         ("PR", "player_points_rebounds"), ("PA", "player_points_assists"), ("RA", "player_rebounds_assists")]
PROBLEMS = {401: "The key was not accepted. Delete odds-key.txt, run this again and paste the key again.",
            403: "The account is not active. Check it on the RapidOddsAPI website.",
            429: "Out of credits, or too many requests. Check your credits on the RapidOddsAPI website."}


def get_key():
    if os.path.exists(KEY_FILE):
        with open(KEY_FILE, encoding="utf-8-sig") as f:
            key = f.read().strip()
        if key:
            return key
    print("Paste your RapidOddsAPI key and press Enter (right-click pastes in this window).")
    key = input("Key: ").strip()
    if not key:
        sys.exit("No key entered.")
    with open(KEY_FILE, "w", encoding="utf-8") as f:
        f.write(key)
    print("Saved to odds-key.txt on this computer only.\n")
    return key


def get(path, key, **params):
    # never print the raw exception: it contains the web address, which contains the key
    try:
        r = requests.get(API + path, params={"api_key": key, **params}, timeout=60,
                         headers={"Origin": "https://elin1705.github.io"})
    except requests.RequestException as e:
        sys.exit(f"Could not reach RapidOddsAPI ({type(e).__name__}). Check your internet and try again.")
    if r.status_code != 200:
        sys.exit(PROBLEMS.get(r.status_code, f"RapidOddsAPI returned error {r.status_code}: "
                                             f"{r.text[:300].replace(key, '[key]')}"))
    return r


def all_strings(x):
    if isinstance(x, dict):
        for k, v in x.items():
            yield k
            yield from all_strings(v)
    elif isinstance(x, list):
        for v in x:
            yield from all_strings(v)
    elif isinstance(x, str):
        yield x


def main():
    key = get_key()
    known = {s for s in all_strings(get("/sports", key, sport="NBA", markets="true").json()) if s.startswith("player_") and s != "player_props"}
    wanted = [m + suffix for _, m in STATS for suffix in ("", "_milestones")]
    ask = [m for m in wanted if m in known]
    if not ask:
        print("None of the expected names matched. NBA player markets they list:")
        print("  " + "\n  ".join(sorted(known) or ["(none)"]))
        sys.exit(1)
    print(f"Asking for {len(ask)} markets from {len(BOOKS)} bookies. Cost: about {len(ask)} credits.\n")
    r = get("/sports/NBA/markets", key, market_type=ask, bookmaker=BOOKS)
    data = r.json()
    with open(SAMPLE, "w", encoding="utf-8") as f:
        json.dump(data, f)

    games = data.get("games") or []
    if not games:
        sys.exit("No NBA games with odds right now, so this cost nothing. Try again closer to game time.")
    sides, players, updated = defaultdict(set), defaultdict(set), {}
    for g in games:
        for b in g.get("bookmakers") or []:
            updated[b.get("name")] = max(updated.get(b.get("name"), ""), b.get("last_update") or "")
            for m in b.get("markets") or []:
                for o in m.get("outcomes") or []:
                    if o.get("player_name"):
                        k = (b["name"], m["key"])
                        players[k].add(o["player_name"])
                        sides[(k, o["player_name"], o.get("point"))].add(o.get("name"))
    both = defaultdict(set)  # players with an over AND an under at the same line
    for (k, player, _), s in sides.items():
        if {"Over", "Under"} <= s:
            both[k].add(player)

    print(f"{len(games)} games. Number of players each bookie has:")
    print("  first number = over/under lines, second = X+ milestones (e.g. 20+ points)\n")
    print("  " + "Stat".ljust(6) + "".join(b.rjust(12) for b in BOOKS))
    for label, m in STATS:
        cells = []
        for b in BOOKS:
            a, c = len(both[(b, m)]), len(players[(b, m + "_milestones")])
            cells.append(("-" if not a and not c else f"{a} / {c}").rjust(12))
        print("  " + label.ljust(6) + "".join(cells))
    missing = [b for b in BOOKS if not any(names for k, names in players.items() if k[0] == b)]
    print("\n" + (f"NO player props from: {', '.join(missing)}" if missing else "All five bookies have NBA player props."))
    print("Last updated (their clock): " + ", ".join(f"{b} {updated[b]}" for b in BOOKS if updated.get(b)))
    extra = sorted(known - set(wanted))
    if extra:
        print("Other NBA player markets available: " + ", ".join(extra))
    print("Can the website load odds directly: " + ("yes" if r.headers.get("Access-Control-Allow-Origin") else "no"))
    print("\nTake a screenshot of this window and send it to Claude. Your key is not shown.")


if __name__ == "__main__":
    main()
