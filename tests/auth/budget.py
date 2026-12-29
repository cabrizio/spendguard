"""Exercise monthly budgets with synthetic users on the local Supabase stack."""
import re
import subprocess
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from households import create
from session import APP, sign_in


def share_fixture(home, email):
    # Add only this test account to its local fixture.
    subprocess.run(
        ["docker", "exec", "-i", "supabase_db_spendguard", "psql", "-X",
         "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1",
         "-v", f"home={home}", "-v", f"email={email}"],
        input="""insert into household_members(household_id, user_id)
                 values (:'home', (select id from auth.users where email = :'email'));""",
        text=True, check=True, capture_output=True,
    )


def total(page, amount):
    expect(page.locator('[aria-live="polite"]').filter(has_text="Monthly budget")).to_contain_text(amount)


def edit(page, category, amount):
    button = page.get_by_role("button", name=re.compile(f"^(Set|Edit) {category} limit$"))
    button.click()
    page.get_by_label(f"{category} limit (USD)").fill(amount)
    page.get_by_role("button", name="Save limit").click()
    expect(button).to_be_visible()
    # The control stays beside its category even on a narrow phone.
    box = button.bounding_box()
    label = page.get_by_role("list", name="Category limits").get_by_text(category, exact=True).bounding_box()
    assert box["y"] < label["y"] + label["height"]


def exercise(browser):
    owner = browser.new_page(viewport={"width": 320, "height": 800})
    member = browser.new_page()
    sign_in(owner, f"planner-{uuid4().hex}@example.test")
    address = create(owner, "Maple", "Asia/Tokyo")
    home = parse_qs(urlparse(address).query)["household"][0]
    owner.get_by_role("link", name="Manage limits").click()
    total(owner, "$0.00")
    expect(owner.get_by_text("Not set", exact=True)).to_have_count(5)
    current = parse_qs(urlparse(owner.url).query)["month"][0]
    edit(owner, "Housing", "0")
    expect(owner.get_by_text("Not set", exact=True)).to_have_count(4)
    edit(owner, "Groceries", "5.01")
    owner.get_by_role("link", name="Households", exact=True).click()
    expect(owner).to_have_url(address)
    expect(owner.locator("dd").filter(has_text="$5.01")).to_be_visible()

    april = f"{APP}/budget?household={home}&month=2026-04"
    owner.goto(april)
    expect(owner.get_by_role("heading", name="April 2026")).to_be_visible()
    edit(owner, "Groceries", "600")
    edit(owner, "Transport", "100")
    total(owner, "$700.00")
    owner.get_by_role("button", name="Edit Transport limit").click()
    field = owner.get_by_label("Transport limit (USD)")
    for invalid in ["", "-1", "1.234", "10000000"]:
        field.fill(invalid)
        owner.get_by_role("button", name="Save limit").click()
        expect(owner.get_by_text("Enter $0 to", exact=False)).to_be_visible()
        expect(field).to_be_editable()
        total(owner, "$700.00")
    owner.get_by_role("button", name="Cancel").click()
    edit(owner, "Transport", "120")
    total(owner, "$720.00")
    assert owner.evaluate("document.documentElement.scrollWidth <= innerWidth")
    owner.get_by_role("link", name="Previous month").click()
    expect(owner.get_by_role("heading", name="March 2026")).to_be_visible()
    total(owner, "$5.01" if current == "2026-03" else "$0.00")
    owner.get_by_role("link", name="Next month").click()
    expect(owner).to_have_url(april)
    owner.reload()
    total(owner, "$720.00")

    email = f"viewer-{uuid4().hex}@example.test"
    sign_in(member, email)
    member.goto(april)
    expect(member.get_by_text("This budget is unavailable.", exact=False)).to_be_visible()
    expect(member.get_by_text("Maple")).to_have_count(0)
    share_fixture(home, email)
    member.reload()
    total(member, "$720.00")
    expect(member.get_by_text("Only the household owner", exact=False)).to_be_visible()
    expect(member.get_by_role("button", name=re.compile("^(Edit|Set) .* limit$"))).to_have_count(0)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path="/usr/bin/chromium")
        expect.set_options(timeout=12000)
        exercise(browser)
        browser.close()
        print("Limit validation, totals, month isolation and read-only membership passed.")
