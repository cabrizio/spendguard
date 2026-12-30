"""Live WCAG checks and keyboard walkthrough on isolated local fixtures."""
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from browser import launch
from households import budget_remaining
from invitations import button, follow, read_invitation
from session import APP, read_link

AXE = Path(__file__).resolve().parents[2] / "node_modules/axe-core/axe.min.js"


def tab_to(page, target):
    """Use actual sequential focus navigation, including native date controls."""
    expect(target).to_be_visible()
    for _ in range(50):
        if target.evaluate("el => el === document.activeElement"):
            assert target.evaluate("""el => {
                const style = getComputedStyle(el);
                return el.matches(':focus-visible') && style.outlineStyle !== 'none'
                    && parseFloat(style.outlineWidth) >= 2;
            }"""), "Keyboard focus indicator missing"
            return
        page.keyboard.press("Tab")
    raise AssertionError("Control is unreachable by Tab")


def activate(page, name, role="button"):
    tab_to(page, page.get_by_role(role, name=name, exact=True))
    page.keyboard.press("Enter")


def enter(page, label, value):
    tab_to(page, page.get_by_label(label, exact=True))
    page.keyboard.press("Control+a")
    page.keyboard.type(value)


class Audit:
    def __init__(self):
        self.failures = []
        self.incomplete = set()
        self.count = 0

    def check(self, condition, message):
        if not condition:
            self.failures.append(message)

    def scan(self, page, state):
        if not page.evaluate("Boolean(window.axe)"):
            page.add_script_tag(path=str(AXE))
        for width in (1280, 320):
            page.set_viewport_size({"width": width, "height": 800})
            result = page.evaluate("""async () => {
                await document.fonts.ready;
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const {violations, incomplete} = await axe.run(document, {
                    runOnly: {type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]},
                    resultTypes:["violations","incomplete"]
                });
                return {
                    issues: violations.map(v => v.id + " (" + v.nodes.length + ")"),
                    manual: incomplete.map(v => v.id),
                    fits: document.documentElement.scrollWidth <= innerWidth &&
                        [...document.querySelectorAll("dialog[open]")].every(d => d.scrollWidth <= d.clientWidth)
                };
            }""")
            self.count += 1
            self.incomplete.update(result["manual"])
            self.check(result["fits"], f"{state} at {width}px overflowed")
            for issue in result["issues"]:
                self.failures.append(f"{state} at {width}px: {issue}")
        print(f"Checked {state}", flush=True)

    def finish(self):
        print(f"{self.count} scans. Rules with incomplete results:", sorted(self.incomplete))
        self.check(not self.incomplete, "Review incomplete axe results before release")
        if self.failures:
            raise AssertionError("\n".join(self.failures))
        print("Keyboard workflow, reflow and automated WCAG checks passed.")


def exercise(browser):
    audit = Audit()
    page = browser.new_page(viewport={"width": 320, "height": 800})
    page.goto(APP)
    demo_button = button(page, "Add expense")
    expect(demo_button).to_be_visible()
    demo_title = page.title()
    audit.scan(page, "demo")
    activate(page, "Add expense")
    expect(page.get_by_role("dialog")).to_be_visible()
    audit.scan(page, "demo dialog")
    page.keyboard.press("Escape")
    expect(demo_button).to_be_focused()

    activate(page, "Sign in", "link")
    expect(page.get_by_label("Email address")).to_be_visible()
    audit.check(page.title() != demo_title, "Sign-in and demo titles are identical")
    audit.scan(page, "sign in")
    email = f"access-{uuid4().hex}@example.test"
    enter(page, "Email address", email)
    activate(page, "Send sign-in link")
    expect(page.get_by_role("status")).to_contain_text("Open it in this browser")
    audit.scan(page, "email sent")
    _, magic = read_link(page, email, None)
    follow(page, magic)
    expect(page.get_by_label("Household name")).to_be_visible()
    audit.scan(page, "new household")
    enter(page, "Household name", "Maple")
    activate(page, "Create household")
    expect(page.get_by_role("link", name="Manage limits")).to_be_visible()
    home_title = page.title()
    audit.scan(page, "households")

    activate(page, "Manage limits", "link")
    expect(button(page, "Set Groceries limit")).to_be_visible()
    budget_title = page.title()
    activate(page, "Set Groceries limit")
    expect(page.get_by_label("Groceries limit (USD)")).to_be_focused()
    enter(page, "Groceries limit (USD)", "700")
    audit.scan(page, "limit editor")
    activate(page, "Save limit")
    saved = button(page, "Edit Groceries limit")
    expect(saved).to_be_visible()
    audit.check(saved.evaluate("el => el === document.activeElement"), "Lost focus after saving a limit")
    activate(page, "Edit Groceries limit")
    activate(page, "Cancel")
    expect(saved).to_be_focused()
    audit.scan(page, "budget")

    activate(page, "View expenses", "link")
    expect(button(page, "Add expense")).to_be_visible()
    audit.check(len({home_title, budget_title, page.title()}) == 3, "Private route titles are identical")
    activate(page, "Add expense")
    dialog = page.get_by_role("dialog")
    expect(dialog.get_by_label("Payee")).to_be_focused()
    enter(page, "Payee", "Market")
    enter(page, "Amount (USD)", "0")
    activate(page, "Save expense")
    expect(dialog.get_by_role("alert")).to_be_visible()
    expect(dialog.get_by_label("Amount (USD)")).to_be_focused()
    expect(dialog.get_by_label("Amount (USD)")).to_have_attribute("aria-invalid", "true")
    audit.scan(page, "expense validation")
    enter(page, "Amount (USD)", "25.05")
    activate(page, "Save expense")
    expect(budget_remaining(page)).to_have_text("$674.95")
    audit.scan(page, "expenses")
    activate(page, "Groceries", "link")
    expect(page.get_by_role("link", name="Clear filter")).to_be_visible()
    audit.scan(page, "category filter")
    activate(page, "Clear filter", "link")
    expect(page.get_by_role("link", name="Clear filter")).to_have_count(0)
    activate(page, "Edit Market")
    activate(page, "Delete")
    expect(button(page, "Confirm deletion")).to_be_visible()
    audit.check(button(page, "Cancel").evaluate("el => el === document.activeElement"),
                "Deletion confirmation did not focus Cancel")
    audit.scan(page, "deletion confirmation")
    page.keyboard.press("Escape")
    expect(button(page, "Edit Market")).to_be_focused()
    activate(page, "Edit Market")
    enter(page, "Amount (USD)", "26")
    activate(page, "Save changes")
    expect(budget_remaining(page)).to_have_text("$674.00")
    activate(page, "Edit Market")
    activate(page, "Delete")
    activate(page, "Confirm deletion")
    expect(budget_remaining(page)).to_have_text("$700.00")

    activate(page, "View statement", "link")
    expect(page.get_by_role("region", name="Monthly statement")).to_be_visible()
    audit.scan(page, "account")
    activate(page, "Set opening balance")
    enter(page, "Amount (USD)", "-5")
    activate(page, "Preview")
    expect(button(page, "Confirm opening balance")).to_be_visible()
    audit.scan(page, "opening preview")
    page.keyboard.press("Escape")
    expect(button(page, "Set opening balance")).to_be_focused()
    activate(page, "Add income")
    enter(page, "Amount (USD)", "1.001")
    activate(page, "Save income")
    expect(dialog.get_by_label("Amount (USD)")).to_be_focused()
    expect(dialog.get_by_label("Amount (USD)")).to_have_attribute("aria-invalid", "true")
    audit.scan(page, "income validation")
    enter(page, "Amount (USD)", "100")
    enter(page, "Description", "Payroll")
    activate(page, "Save income")
    expect(button(page, "Edit Payroll")).to_be_visible()
    expect(button(page, "Add income")).to_be_focused()
    audit.scan(page, "statement entries")
    activate(page, "Edit Payroll")
    activate(page, "Delete")
    expect(button(page, "Cancel")).to_be_focused()
    audit.scan(page, "income deletion")
    page.keyboard.press("Escape")
    expect(button(page, "Edit Payroll")).to_be_focused()

    activate(page, "Households", "link")
    activate(page, "Manage access", "link")
    expect(page.get_by_label("Email address")).to_be_visible()
    audit.scan(page, "access management")
    recipient = f"guest-{uuid4().hex}@example.test"
    enter(page, "Email address", recipient)
    activate(page, "Send invitation")
    expect(page.get_by_text("Invitation sent.")).to_be_visible()
    _, invitation = read_invitation(page, recipient)
    activate(page, f"Revoke {recipient}")
    expect(button(page, "Revoke invitation")).to_be_visible()
    audit.scan(page, "revocation confirmation")
    page.keyboard.press("Escape")
    follow(page, invitation)
    expect(button(page, "Accept invitation")).to_be_visible()
    audit.scan(page, "invitation confirmation")
    activate(page, "Not now")
    activate(page, "Sign out")
    expect(page).to_have_url(f"{APP}/auth")
    audit.finish()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = launch(playwright)
        expect.set_options(timeout=12000)
        exercise(browser)
        browser.close()
