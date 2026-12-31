"""Prepare one isolated SC-004 trial for feature 002. Never records a human outcome.

The household reproduces Stories 1-3 relative to today's UTC month: three
complete months of spending ($1,200, $1,500, $1,800), a $500 opening on the
1st, Market $25.05, Salary $2,000, Extra income $150 and Bus $40 this month,
$600 Groceries and $100 Transport limits, and a $2,000 salary expectation for
this month. Next month's expectation is left unset for the participant.
"""
import argparse
from datetime import date, datetime, timezone
import re
from uuid import UUID, uuid4

from playwright.sync_api import expect, sync_playwright

from account_contract import fixture_sql
from browser import launch
from budget import edit
from households import create, monthly_budget
from session import APP, sign_in

CASH = "$2,584.95"
BUDGET = "$634.95"
CLOSING = "$1,650.00"


def shift(month, offset):
    index = month.year * 12 + month.month - 1 + offset
    return date(index // 12, index % 12 + 1, 1)


def month_name(month):
    return month.strftime("%B %Y")


def post(page, route, body, status):
    response = page.request.post(f"{APP}/{route}", headers={"Origin": APP},
                                 data=body, max_redirects=0)
    if response.status != status:
        raise RuntimeError(f"Trial setup failed at /{route} ({response.status})")
    return response.json() if status == 200 else None


def snapshot(page, scope):
    return post(page, "account/snapshot", scope | {"view": "statement"}, 200)


def prepare(browser, current):
    context = browser.new_context()
    page = context.new_page()
    email = f"cash-trial-{uuid4().hex}@example.test"
    sign_in(page, email)
    address = create(page, "Maple", "UTC")
    page.get_by_role("link", name="Manage limits").click()
    edit(page, "Groceries", "600")
    edit(page, "Transport", "100")
    household = re.search(r"household=([0-9a-f-]{36})", address).group(1)
    user = str(UUID(fixture_sql(
        "select id from auth.users where email=:'email' and email_confirmed_at is not null;",
        email=email)))
    scope = {"household": household, "pageUserId": user}
    first = current.isoformat()

    def purchase(day, amount, payee, category="Groceries"):
        post(page, "expenses/write", {"household": household, "action": "create", "id": str(uuid4()),
                                      "category": category, "date": day, "amount": amount,
                                      "payee": payee}, 204)

    def write(command):
        post(page, "account/write", scope | {"requestId": str(uuid4())} | command, 200)

    for offset, amount in ((-3, "1200.00"), (-2, "1500.00"), (-1, "1800.00")):
        purchase(shift(current, offset).isoformat(), amount, "Market")
    preview = post(page, "account/write", scope | {"action": "previewOpening", "date": first,
                                                   "cents": "50000"}, 200)
    write({"action": "setOpening", "date": first, "cents": "50000",
           "expectedVersion": preview["version"], "revision": preview["revision"],
           "today": preview["today"]})
    purchase(first, "25.05", "Market")
    for kind, cents, note in (("salary", "200000", "Payroll"), ("extra", "15000", "Freelance")):
        write({"action": "createIncome", "id": str(uuid4()), "date": first, "kind": kind,
               "cents": cents, "description": note})
    purchase(first, "40.00", "Bus", "Transport")
    write({"action": "setExpectation", "month": current.strftime("%Y-%m"), "cents": "200000",
           "expectedVersion": 0})
    start = snapshot(page, scope)
    if start["cashCents"] != "258495" or start["forecast"]["closing"]["cents"] is not None:
        raise RuntimeError("Trial household did not reach the expected starting state")
    # Transfer the local session in memory only. Keep setup and mail out of history.
    cookies = context.cookies()
    context.close()
    return address, scope, cookies, start


def run(check):
    current = datetime.now(timezone.utc).date().replace(day=1)
    following = month_name(shift(current, 1))
    with sync_playwright() as playwright:
        setup = launch(playwright)
        address, scope, cookies, start = prepare(setup, current)
        setup.close()
        browser = launch(playwright, headless=check)
        context = browser.new_context(no_viewport=True)
        context.add_cookies(cookies)
        page = context.new_page()
        page.goto(address)
        # Households shows spent and budget. Expenses shows budget remaining.
        expect(monthly_budget(page).locator("dd")).to_have_text(["$65.05", "$700.00"])
        expect(page.get_by_role("region", name="Account total", exact=True)).to_contain_text(CASH)
        print("Fresh cash flow trial household ready.", flush=True)
        print(f"Moderator only. Expected answers: today's cash {CASH}, budget remaining "
              f"{BUDGET}, closing cash at the end of {following} {CLOSING}.", flush=True)
        if check:
            # Exercise the fixture and verifier only. Never count automation as a person.
            page.get_by_role("link", name="View statement").click()
            region = page.get_by_role("region", name="Next month forecast", exact=True)
            region.get_by_role("button", name=f"Set expected salary for {following}").click()
            page.get_by_role("dialog").get_by_label("Expected salary (USD)").fill("2000")
            page.get_by_role("button", name="Save expected salary").click()
            expect(region).to_contain_text(CLOSING)
        else:
            input("Run the timed task. Press Enter here only after stopping the timer. ")

        # Inspect persisted data independently of the participant's answers.
        after = snapshot(page, scope)
        expected = after["forecast"]["expectations"]["next"]
        salary = expected["cents"] == "200000"
        ledger = (after["cashCents"] == start["cashCents"]
                  and after["statement"]["rows"] == start["statement"]["rows"])
        closing = after["forecast"]["closing"]["cents"] == "165000"
        if check:
            assert salary and ledger and closing, "Synthetic fixture verification failed"
            print("Synthetic rehearsal passed. No human observation recorded.")
        else:
            print(f"Expected salary for {following}: "
                  + ("saved as $2,000.00." if salary else "not saved as $2,000.00."))
            print("Ledger unchanged." if ledger else "Entries or cash changed during the task.")
            print("Record salaryCorrect from these lines and the explanations you heard.")
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true",
                        help="Verify setup headlessly without a participant")
    expect.set_options(timeout=15000)
    run(parser.parse_args().check)
