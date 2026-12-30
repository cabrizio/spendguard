"""Two independent browser sessions against local Supabase and Mailpit."""
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from browser import launch
from session import APP, sign_in


def monthly_budget(page):
    # The budget stays on screen behind an open native purchase dialog.
    return page.get_by_role("region", name="Monthly budget", exact=True, include_hidden=True)


def budget_remaining(page):
    return monthly_budget(page).locator("dl > div").filter(
        has=page.get_by_text("Budget remaining", exact=True)
    ).locator("dd").first


def create(page, name, zone):
    page.get_by_label("Household name").fill(name)
    page.get_by_label("Time zone").select_option(zone)
    page.get_by_role("button", name="Create household").click()
    expect(page.get_by_role("heading", name=name.strip(), exact=True)).to_be_visible()
    expect(page.get_by_text(zone, exact=True)).to_be_visible()
    expect(page.get_by_text("Owner", exact=True)).to_be_visible()
    expect(monthly_budget(page).get_by_text("$0.00", exact=True)).to_have_count(2)
    expect(page.get_by_text("Set category limits", exact=False)).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    return page.url


def exercise(browser):
    owner = browser.new_page(viewport={"width": 320, "height": 780})
    other = browser.new_page()
    sign_in(owner, f"owner-{uuid4().hex}@example.test")
    assert owner.evaluate("document.documentElement.scrollWidth <= innerWidth")
    owner.get_by_label("Household name").fill("   ")
    owner.get_by_role("button", name="Create household").click()
    expect(owner.get_by_text("Enter a household name", exact=False)).to_be_visible()
    # Exercise server validation even when a client bypasses the select options.
    owner.get_by_label("Household name").fill("Maple")
    zones = owner.get_by_label("Time zone")
    zones.evaluate("el => el.add(new Option('Invalid', 'Mars/Olympus'))")
    zones.select_option("Mars/Olympus")
    owner.get_by_role("button", name="Create household").click()
    expect(owner.get_by_text("Check the name", exact=False)).to_be_visible()
    expect(owner.get_by_label("Household name")).to_have_value("Maple")
    maple = create(owner, "  Maple  ", "America/New_York")
    owner.get_by_role("link", name="New household").click()
    cedar = create(owner, "Cedar", "Asia/Tokyo")
    assert maple != cedar
    owner.get_by_role("link", name="Maple").click()
    expect(owner).to_have_url(maple)
    expect(owner.get_by_text("America/New_York")).to_be_visible()
    owner.reload()
    expect(owner.get_by_role("heading", name="Maple")).to_be_visible()
    expect(owner.get_by_role("link", name="Maple")).to_have_attribute("aria-current", "page")

    sign_in(other, f"other-{uuid4().hex}@example.test")
    for address in [maple, cedar, f"{APP}/households?household=invalid"]:
        other.goto(address)
        expect(other.get_by_text("This household is unavailable.", exact=False)).to_be_visible()
        expect(other.get_by_text("Maple")).to_have_count(0)
        expect(other.get_by_text("Cedar")).to_have_count(0)
        expect(monthly_budget(other)).to_have_count(0)
        expect(other.get_by_role("region", name="Account total")).to_have_count(0)
        expect(other.get_by_text("$0.00")).to_have_count(0)


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = launch(playwright)
        expect.set_options(timeout=12000)
        exercise(browser)
        browser.close()
        print("Household creation, switching, reload and second-account isolation passed.")
