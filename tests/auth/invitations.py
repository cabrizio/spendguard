"""Local Mailpit and Chromium checks for owner and recipient flows."""
import re
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from browser import launch
from households import create
from session import APP, MAIL, read_link, sign_in
from step_up import step_up


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def send(page, email, previous=None):
    page.get_by_label("Email address").fill(email)
    button(page, "Send invitation").click()
    expect(page.get_by_text("Invitation sent.")).to_be_visible()
    expect(button(page, f"Revoke {email}")).to_be_visible()
    return read_invitation(page, email, previous)


def read_invitation(page, email, previous=None):
    for _ in range(40):
        inbox = page.request.get(f"{MAIL}/search", params={"query": f"to:{email}"}).json()
        for item in inbox["messages"]:
            if item["ID"] == previous or item["Subject"] != "Your SpendGuard household invitation":
                continue
            message = page.request.get(f"{MAIL}/message/{item['ID']}").json()
            link = re.search(re.escape(APP) + r"/invitations/join#[0-9a-f]{64}", message["Text"])
            assert link, "Local invitation is missing a link"
            assert "Maple" not in message["Text"]
            return item["ID"], link.group(0)
        page.wait_for_timeout(250)
    raise AssertionError("Invitation did not arrive")


def follow(page, url):
    try:
        page.goto(url)
    except Exception:
        raise AssertionError("Could not open the local email link") from None


def exercise(browser):
    owner = browser.new_page(viewport={"width": 320, "height": 780})
    guest = browser.new_context(viewport={"width": 320, "height": 780}).new_page()
    owner_email = f"owner-{uuid4().hex}@example.test"
    sign_in(owner, owner_email)
    address = create(owner, "Maple", "Asia/Tokyo")
    target = parse_qs(urlparse(address).query)["household"][0]
    owner.get_by_role("link", name="Household access").click()
    expect(owner.get_by_text("No pending invitations.")).to_be_visible()
    management = owner.url
    email = f"guest-{uuid4().hex}@example.test"
    payload = {"action": "invite", "household": target, "email": email}
    endpoint = f"{APP}/invitations/action"
    assert owner.request.post(endpoint, headers={"Origin": "https://example.test"}, data=payload).status == 403
    previous, revoked = send(owner, email)
    assert owner.evaluate("document.documentElement.scrollWidth <= innerWidth")
    # 003: revoking and removing need an emailed code. One grant lasts ten
    # minutes on this session and covers both (dialog covered in access.py).
    step_up(owner, owner_email)
    button(owner, f"Revoke {email}").click()
    button(owner, "Cancel").click()
    button(owner, f"Revoke {email}").click()
    button(owner, "Revoke invitation").click()
    expect(owner.get_by_text("No pending invitations.")).to_be_visible()

    # Start signed out. The invitation must survive PKCE in the same browser.
    follow(guest, revoked)
    expect(guest).to_have_url(f"{APP}/auth")
    guest.get_by_label("Email address").fill(email)
    button(guest, "Send sign-in link").click()
    expect(guest.get_by_role("status")).to_contain_text("Open it in this browser")
    _, magic = read_link(guest, email, previous)
    follow(guest, magic)
    expect(guest).to_have_url(f"{APP}/invitations/accept")
    button(guest, "Accept invitation").click()
    expect(guest.get_by_text("This invitation is unavailable", exact=False)).to_be_visible()
    expect(guest.get_by_text("Maple")).to_have_count(0)

    # A stale tab must never accept a newer invitation from the shared cookie.
    stale = guest.context.new_page()
    follow(stale, revoked)
    expect(button(stale, "Accept invitation")).to_be_visible()
    _, valid = send(owner, email, previous)
    follow(guest, valid)
    expect(guest).to_have_url(f"{APP}/invitations/accept")
    button(stale, "Accept invitation").click()
    expect(stale.get_by_text("This invitation is unavailable", exact=False)).to_be_visible()
    stale.close()
    assert guest.evaluate("document.documentElement.scrollWidth <= innerWidth")
    button(guest, "Accept invitation").click()
    expect(guest).to_have_url(address)
    expect(guest.get_by_text("Member", exact=True)).to_be_visible()
    expect(guest.get_by_role("link", name="Household access")).to_have_count(0)
    assert guest.request.post(endpoint, headers={"Origin": APP}, data=payload).status == 403
    guest.goto(management)
    expect(guest.get_by_text("Household access is unavailable", exact=False)).to_be_visible()
    expect(guest.get_by_text("Maple")).to_have_count(0)

    guest.goto(address)
    guest.get_by_role("link", name="View expenses").click()
    button(guest, "Add expense").click()
    guest.get_by_label("Payee").fill("Market")
    guest.get_by_label("Amount (USD)").fill("1.23")
    button(guest, "Save expense").click()
    expect(guest.get_by_role("listitem")).to_contain_text("Market")
    ledger = guest.url
    owner.reload()
    button(owner, f"Remove {email}").click()
    button(owner, "Cancel").click()
    button(owner, f"Remove {email}").click()
    button(owner, "Remove member").click()
    expect(button(owner, f"Remove {email}")).to_have_count(0)
    guest.reload()
    expect(guest.get_by_text("This ledger is unavailable", exact=False)).to_be_visible()
    expect(guest.get_by_text("Market")).to_have_count(0)
    owner.goto(ledger)
    expect(owner.get_by_role("listitem")).to_contain_text("Market")
    follow(guest, valid)
    button(guest, "Accept invitation").click()
    expect(guest.get_by_text("This invitation is unavailable", exact=False)).to_be_visible()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = launch(playwright)
        expect.set_options(timeout=15000)
        exercise(browser)
        browser.close()
        print("Email sign-in, revocation, acceptance, member restrictions, removal and replay passed.")
