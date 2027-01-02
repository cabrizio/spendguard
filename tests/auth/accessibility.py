"""Live WCAG checks and keyboard walkthrough on isolated local fixtures."""
from datetime import date, datetime, timezone
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from browser import launch
from households import budget_remaining
from invitations import button, follow, read_invitation
from session import APP, read_link

ROOT = Path(__file__).resolve().parents[2]
AXE = ROOT / "node_modules/axe-core/axe.min.js"


def shift(month, offset):
    index = month.year * 12 + month.month - 1 + offset
    return date(index // 12, index % 12 + 1, 1)


def month_name(month):
    return month.strftime("%B %Y")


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
    page.keyboard.press("ControlOrMeta+a")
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
                // Measure settled colors, not a control mid-way through a fade.
                await Promise.all(document.getAnimations().map(a => a.finished.catch(() => {})));
                const {violations, incomplete} = await axe.run(document, {
                    runOnly: {type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]},
                    resultTypes:["violations","incomplete"]
                });
                return {
                    // Name the failing elements and axe's reason, never their text.
                    issues: violations.map(v => v.id + " (" + v.nodes.length + "): " +
                        v.nodes.map(n => n.target.join(" ") + " " +
                            (n.any[0]?.data?.contrastRatio ? "ratio " + n.any[0].data.contrastRatio +
                             " " + n.any[0].data.fgColor + " on " + n.any[0].data.bgColor : ""))
                        .join("; ")),
                    // Undecided checks, with element and axe's reason only.
                    manual: incomplete.map(v => v.id + ": " + v.nodes.map(n =>
                        n.target.join(" ") + " [" + (n.any[0]?.data?.messageKey ?? n.any[0]?.id ?? "?") + "]")
                        .join("; ")),
                    fits: document.documentElement.scrollWidth <= innerWidth &&
                        [...document.querySelectorAll("dialog[open]")].every(d => d.scrollWidth <= d.clientWidth)
                };
            }""")
            self.count += 1
            self.incomplete.update(f"{state} at {width}px: {item}" for item in result["manual"])
            self.check(result["fits"], f"{state} at {width}px overflowed")
            for issue in result["issues"]:
                self.failures.append(f"{state} at {width}px: {issue}")
        print(f"Checked {state}", flush=True)

    def finish(self):
        print(f"{self.count} scans. Incomplete results:", *sorted(self.incomplete), sep="\n  ")
        self.check(not self.incomplete, "Review incomplete axe results before release")
        if self.failures:
            raise AssertionError("\n".join(self.failures))
        print("Keyboard workflow, reflow and automated WCAG checks passed.")


def forecast_journey(page, audit):
    """US3. Owner keyboard editor, validation, focus return and shortfall text."""
    household = parse_qs(urlparse(page.url).query)["household"][0]
    current = datetime.now(timezone.utc).date().replace(day=1)
    following = shift(current, 1)
    forecast = page.get_by_role("region", name="Next month forecast", exact=True)
    expect(forecast).to_contain_text("incomplete")
    audit.scan(page, "forecast missing inputs")

    name = f"Set expected salary for {month_name(following)}"
    activate(page, name)
    dialog = page.get_by_role("dialog")
    enter(page, "Expected salary (USD)", "1.001")
    activate(page, "Save expected salary")
    salary = dialog.get_by_label("Expected salary (USD)")
    expect(salary).to_be_focused()
    expect(salary).to_have_attribute("aria-invalid", "true")
    audit.scan(page, "expectation validation")
    enter(page, "Expected salary (USD)", "200")
    activate(page, "Save expected salary")
    expect(dialog).to_have_count(0)
    expect(button(page, name)).to_be_focused()
    expect(page.get_by_role("status").filter(has_text="Expected salary saved.")).to_have_count(1)

    # Three complete months of synthetic history reveal the full breakdown.
    for offset in (-3, -2, -1):
        response = page.request.post(
            f"{APP}/expenses/write", headers={"Origin": APP}, max_redirects=0,
            data={"household": household, "action": "create", "id": str(uuid4()),
                  "category": "Groceries", "date": shift(current, offset).isoformat(),
                  "amount": "1000.00", "payee": "Market"})
        assert response.status == 204, "Could not prepare forecast history"
    activate(page, f"Set expected salary for {month_name(current)}")
    enter(page, "Expected salary (USD)", "0")
    activate(page, "Save expected salary")
    expect(dialog).to_have_count(0)
    # $100.00 received minus $3,000.00 spent, less $1,000.00 still to spend,
    # then $200.00 salary against $1,000.00 average spending.
    expect(forecast.get_by_role("note")).to_have_text(
        re.compile(r"^Projected shortfall of \$4,700\.00 by "))
    audit.scan(page, "forecast shortfall")


# Every "amount U+00A0 €" keeps its last digit, the space and the sign on one line.
EURO_UNBROKEN = """() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let count = 0;
    for (let node; (node = walker.nextNode());) {
        for (let i = node.data.indexOf("\u00a0\u20ac"); i > 0; i = node.data.indexOf("\u00a0\u20ac", i + 1)) {
            const range = document.createRange();
            range.setStart(node, i - 1);
            range.setEnd(node, i + 2);
            const tops = new Set([...range.getClientRects()].map(r => Math.round(r.top)));
            if (tops.size > 1) return -1;
            count++;
        }
    }
    return count;
}"""


def eur_journey(page, audit):
    """Spec 003. Create a EUR household by keyboard and scan its money screens."""
    activate(page, "Households", "link")
    activate(page, "New household", "link")
    enter(page, "Household name", "Olive")
    usd = page.get_by_label("US dollar (USD)", exact=True)
    tab_to(page, usd)
    expect(usd).to_be_checked()
    # Arrow keys move the selection within the radio group.
    page.keyboard.press("ArrowRight")
    expect(page.get_by_label("Euro (EUR)", exact=True)).to_be_checked()
    expect(page.get_by_label("Euro (EUR)", exact=True)).to_be_focused()
    audit.scan(page, "currency choice")
    activate(page, "Create household")
    expect(page.get_by_text("Currency · EUR (fixed)", exact=True)).to_be_visible()
    for state, link, path in [("EUR household", None, "/households"),
                              ("EUR budget", "Manage limits", "/budget"),
                              ("EUR expenses", "View expenses", "/expenses"),
                              ("EUR account", "View statement", "/account"),
                              ("EUR import", "Import PDF", "/account/import")]:
        if state == "EUR expenses":
            activate(page, "Households", "link")
            expect(page).to_have_url(re.compile(r"/households\?"))
        if link:
            activate(page, link, "link")
        expect(page).to_have_url(re.compile(re.escape(path) + r"\?"))
        # Wait for a rendered euro amount, not text left from the last page.
        expect(page.get_by_role("main").get_by_text(re.compile("\u00a0€")).first).to_be_visible()
        audit.scan(page, state)
        page.set_viewport_size({"width": 320, "height": 800})
        found = page.evaluate(EURO_UNBROKEN)
        audit.check(found > 0, f"{state}: no euro amount found")
        audit.check(found != -1, f"{state} at 320px: a euro amount wrapped before its sign")
    # Finish on the account page, where the access journey continues.
    activate(page, "Account", "link")


def pdf_journey(page, audit, files):
    """US2. Reach each review control by keyboard and scan review and rejection."""
    activate(page, "Import PDF", "link")
    upload = page.get_by_label("PDF file", exact=True)
    expect(upload).to_be_enabled()
    audit.scan(page, "pdf import")
    tab_to(page, page.get_by_label("Document type", exact=True))
    tab_to(page, upload)
    # Browsers open the operating system picker here. Supply the file directly.
    upload.set_input_files(files / "statement.pdf")
    rows = page.get_by_role("list", name="Review entries").get_by_role("listitem")
    expect(rows).to_have_count(3)
    first = rows.first
    category = first.get_by_label("Category", exact=True)
    tab_to(page, category)
    # Include stays disabled until each entry has a classification and the
    # background match check has answered. Wait for both, not a fixed delay.
    category.select_option(label="Groceries")
    expect(first.get_by_label("Include", exact=True)).to_be_enabled()
    tab_to(page, first.get_by_label("Include", exact=True))
    page.keyboard.press("Space")
    expect(first.get_by_label("Include", exact=True)).to_be_checked()
    audit.scan(page, "pdf review")
    activate(page, "Cancel review")
    expect(rows).to_have_count(0)
    upload.set_input_files(files / "malformed.pdf")
    expect(page.get_by_role("main").get_by_role("alert")).to_be_visible()
    audit.scan(page, "pdf rejection")
    activate(page, "Account", "link")
    expect(page.get_by_role("region", name="Monthly statement")).to_be_visible()


def exercise(browser):
    audit = Audit()
    directory = TemporaryDirectory()
    files = Path(directory.name)
    subprocess.run(["node", str(ROOT / "tests/fixtures/cash-flow/generate.mjs"), str(files)],
                   check=True, capture_output=True)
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
    forecast_journey(page, audit)
    pdf_journey(page, audit, files)
    eur_journey(page, audit)

    # 003 T051: vaults, their dialogs and the step-up dialog. The journey
    # continues in the EUR household eur_journey created, so vault amounts are
    # scanned in euros too.
    activate(page, "Goal vaults", "link")
    expect(button(page, "New vault")).to_be_visible()
    audit.scan(page, "vaults")
    activate(page, "New vault")
    enter(page, "Name", "Summer holiday")
    enter(page, "Target (EUR)", "1.200")
    audit.scan(page, "vault form")
    activate(page, "Create vault")
    activate(page, "Summer holiday", "link")
    expect(button(page, "Move in")).to_be_visible()
    audit.scan(page, "vault detail")
    activate(page, "Move in")
    audit.scan(page, "move dialog")
    page.keyboard.press("Escape")
    activate(page, "Close vault")
    audit.scan(page, "close dialog")
    page.keyboard.press("Escape")

    activate(page, "Households", "link")
    activate(page, "Household access", "link")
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
    activate(page, "Revoke invitation")
    step_up = page.get_by_role("dialog", name="Confirm it’s you")
    # Scan the settled dialog: the code is sent and Confirm is enabled.
    expect(step_up).to_contain_text("We emailed you a 6-digit code")
    expect(step_up.get_by_role("button", name="Confirm")).to_be_enabled()
    audit.scan(page, "step-up dialog")
    # One modal at a time: Escape closes the code dialog and nothing else.
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    follow(page, invitation)
    expect(button(page, "Accept invitation")).to_be_visible()
    audit.scan(page, "invitation confirmation")
    activate(page, "Not now")
    # "Not now" replaces the document. Tab only once the new page has loaded,
    # or focus can land on the next page's control without :focus-visible.
    expect(page).to_have_url(re.compile(r"/households"))
    page.wait_for_load_state("load")
    activate(page, "Sign out")
    expect(page).to_have_url(f"{APP}/auth")
    directory.cleanup()
    audit.finish()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = launch(playwright)
        expect.set_options(timeout=12000)
        exercise(browser)
        browser.close()
