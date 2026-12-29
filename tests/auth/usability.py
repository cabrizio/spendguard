"""Prepare one isolated local trial. This script never records a human outcome."""
import argparse
from datetime import datetime, timezone
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from budget import edit
from households import create
from session import sign_in


def prepare(browser):
    context = browser.new_context()
    page = context.new_page()
    sign_in(page, f"trial-{uuid4().hex}@example.test")
    address = create(page, "Maple", "UTC")
    page.get_by_role("link", name="Manage limits").click()
    edit(page, "Groceries", "600")
    edit(page, "Transport", "100")
    expect(page.get_by_text("$700.00", exact=True)).to_be_visible()
    # Transfer the local session in memory only. Keep setup and mail out of history.
    cookies = context.cookies()
    context.close()
    return address, cookies


def run(check):
    with sync_playwright() as playwright:
        chrome = playwright.chromium
        setup = chrome.launch(executable_path="/usr/bin/chromium")
        address, cookies = prepare(setup)
        setup.close()
        browser = chrome.launch(executable_path="/usr/bin/chromium", headless=check)
        context = browser.new_context(no_viewport=True)
        context.add_cookies(cookies)
        page = context.new_page()
        page.goto(address)
        expect(page.get_by_role("heading", name="Maple")).to_be_visible()
        expect(page.locator("dd")).to_have_text(["$0.00", "$700.00"])
        print("Fresh trial household ready.", flush=True)
        today = datetime.now(timezone.utc).date().isoformat()
        if check:
            # Exercise the fixture and verifier only. Never count automation as a person.
            page.get_by_role("link", name="View expenses").click()
            page.get_by_role("button", name="Add expense").click()
            page.get_by_label("Payee").fill("Market")
            page.get_by_label("Amount (USD)").fill("25.05")
            page.get_by_role("button", name="Save expense").click()
            expect(page.locator("dd").first).to_have_text("$674.95")
        else:
            input("Run the timed task. Press Enter here only after stopping the timer. ")

        # Inspect persisted data independently of the participant's answer.
        page.goto(address)
        page.get_by_role("link", name="View expenses").click()
        expect(page.get_by_role("heading", name="Expenses", exact=True)).to_be_visible()
        items = page.get_by_role("list", name="Purchases").get_by_role("listitem")
        correct = (
            items.count() == 1
            and items.get_by_role("heading", name="Market", exact=True).count() == 1
            and items.locator("time").get_attribute("datetime") == today
            and "Groceries" in items.inner_text()
            and items.get_by_text("$25.05", exact=True).count() == 1
            and page.locator("dd").first.inner_text() == "$674.95"
        )
        if check:
            assert correct, "Synthetic fixture verification failed"
            print("Synthetic rehearsal passed. No human observation recorded.")
        else:
            print("Purchase matches the task." if correct else "Purchase did not match the task.")
            print("Record the observed attempt in the anonymous scorecard.")
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="Verify setup headlessly without a participant")
    expect.set_options(timeout=15000)
    run(parser.parse_args().check)
