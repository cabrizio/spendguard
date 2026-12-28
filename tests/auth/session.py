"""Run against the local npm run dev:local server with Python Playwright."""
from html import unescape
import re
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

APP = "http://127.0.0.1:3000"
MAIL = "http://127.0.0.1:54324/api/v1"
EMAIL = f"spendguard-{uuid4().hex}@example.test"


def read_link(page, email, previous):
    for _ in range(40):
        inbox = page.request.get(
            f"{MAIL}/search", params={"query": f"to:{email}"}
        ).json()
        for item in inbox["messages"]:
            if item["ID"] == previous:
                continue
            message = page.request.get(f"{MAIL}/message/{item['ID']}").json()
            link = unescape(re.search(r'href="([^"]+)"', message["HTML"]).group(1))
            assert urlparse(link).netloc == "127.0.0.1:54321"
            return item["ID"], link
        page.wait_for_timeout(250)
    raise AssertionError("Local email was not delivered")


def sign_in(page, email, previous=None):
    page.goto(f"{APP}/households")
    expect(page).to_have_url(f"{APP}/auth")
    page.get_by_label("Email address").fill(email)
    page.get_by_role("button", name="Send sign-in link").click()
    expect(page.get_by_role("status")).to_contain_text("Open it in this browser")
    message_id, link = read_link(page, email, previous)
    try:
        page.goto(link)
    except Exception:
        raise AssertionError("Could not follow the local sign-in link") from None
    expect(page).to_have_url(f"{APP}/households")
    expect(page.get_by_text("No households yet")).to_be_visible()
    return message_id


def exercise(page, previous=None):
    message_id = sign_in(page, EMAIL, previous)
    page.goto(f"{APP}/auth")
    expect(page).to_have_url(f"{APP}/households")
    response = page.reload()
    assert "no-store" in response.headers["cache-control"]
    expect(page.get_by_text(EMAIL)).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    denied = page.request.post(
        f"{APP}/auth/session",
        headers={"Origin": "https://example.test"},
        data={"action": "sign-out"},
    )
    assert denied.status == 403
    page.reload()
    page.get_by_role("button", name="Sign out").click()
    expect(page).to_have_url(f"{APP}/auth")
    page.goto(f"{APP}/households")
    expect(page).to_have_url(f"{APP}/auth")
    return message_id


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path="/usr/bin/chromium")
        page = browser.new_page(viewport={"width": 320, "height": 720})
        expect.set_options(timeout=12000)
        page.goto(f"{APP}/auth/callback")
        expect(page.get_by_text("That link is invalid", exact=False)).to_be_visible()
        first = exercise(page)
        page.wait_for_timeout(1100)  # Local Supabase minimum resend interval.
        exercise(page, first)
        browser.close()
        print("Private route, new and returning sign-in, retry, session, origin and logout checks passed.")
