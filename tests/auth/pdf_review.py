"""US2 browser scenarios. Use only locally generated T025 PDFs and test sessions."""
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect

from account import cash
from account_contract import AccountFixture, APRIL, fixture_sql, uid
from budget import share_fixture
from expenses import button
from session import APP, sign_in
from spending import purchase

ROOT = Path(__file__).resolve().parents[2]
MATCH = "/account/matches"
CONFIRM = "/account/import/confirm"
KEYS = {"rowId", "sourceToken", "date", "direction", "cents"}
SCOPE = {"household", "pageUserId"}
# Spec 003 adds the review currency, which the route checks and strips.
BATCH = SCOPE | {"requestId", "today", "revision", "currency", "candidateCount", "rows"}
FIELDS = {"id", "sourceToken", "date", "cents", "kind", "distinct"}
RAW = ("%PDF-", "JVBERi0", "Synthetic bank statement", "Synthetic receipt", "Total paid",
       "Produce", "Subtotal", "Opening balance", "statement.pdf", "receipt.pdf")
PRIVATE = ("Market", "Payroll", "Freelance", "Bus", "25.05", "2,000.00")


def contains(text, markers):
    value = unquote(text).casefold()
    # Avoid mistaking a substring of a random session cookie for the short payee.
    return any(re.search(r"\bbus\b", value) if marker == "Bus" else marker.casefold() in value
               for marker in markers)


def reviewed_only(body):
    if not isinstance(body, dict) or set(body) != BATCH or not isinstance(body["rows"], list):
        return False
    for row in body["rows"]:
        if not isinstance(row, dict):
            return False
        if row.get("kind") == "expense":
            if set(row) != FIELDS | {"category", "payee"}:
                return False
        elif row.get("kind") not in ("salary", "extra") or set(row) - {"description"} != FIELDS:
            return False
    return True


class ReviewTraffic:
    """Retain only counters and failure categories, never documents or request bodies."""
    def __init__(self, page, scope):
        self.scope = scope
        self.failures = set()
        self.matches = self.confirms = 0
        self.workers = self.closed = 0
        page.context.on("request", self.request)
        page.on("worker", self.worker)
        page.on("console", lambda message: self.check_text(message.text, "console"))
        page.on("pageerror", lambda error: self.check_text(str(error), "page error"))

    def check_text(self, text, source):
        if contains(text, RAW + PRIVATE):
            self.failures.add(source)

    def worker(self, worker):
        self.workers += 1
        if not worker.url.startswith(APP + "/"):
            self.failures.add("worker origin")
        worker.on("close", self.worker_closed)

    def worker_closed(self, _worker):
        self.closed += 1

    def request(self, request):
        if not request.url.startswith(APP + "/"):
            self.failures.add("request origin")
            return
        path = urlsplit(request.url).path
        self.check_text(request.url, "URL")
        self.check_text(str(request.headers), "headers")
        payload = request.post_data_buffer or b""
        text = payload.decode("latin1")
        if contains(text, RAW):
            self.failures.add("document bytes or raw fields")
        if path not in (MATCH, CONFIRM):
            self.check_text(text, "unexpected payload")
            return
        try:
            body = request.post_data_json
            if request.method != "POST" or not all(body[k] == v for k, v in self.scope.items()):
                self.failures.add("scope")
            if path == MATCH:
                self.matches += 1
                if contains(text, PRIVATE):
                    self.failures.add("unconfirmed details")
                if set(body) != SCOPE | {"candidates"} or not body["candidates"]:
                    self.failures.add("match fields")
                for key in body["candidates"]:
                    if set(key) != KEYS or not re.fullmatch("[0-9a-f]{64}", key["sourceToken"]):
                        self.failures.add("candidate fields")
            else:
                self.confirms += 1
                if not reviewed_only(body):
                    self.failures.add("unreviewed fields")
        except (KeyError, ValueError, TypeError):
            self.failures.add("unreadable request")


def storage(page):
    # A fresh context per test has no pre-existing cache/database contents.
    return page.evaluate("""async () => ({
        local: {...localStorage}, session: {...sessionStorage},
        databases: await indexedDB.databases(), caches: await caches.keys(),
        cookie: document.cookie
    })""")


class PdfReview(AccountFixture):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        directory = TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        cls.files = Path(directory.name)
        subprocess.run(["node", str(ROOT / "tests/fixtures/cash-flow/generate.mjs"),
                        str(cls.files)], check=True, capture_output=True)

    def setUp(self):
        super().setUp()
        # Copy only this test account's cookies into an empty browser profile.
        context = self.member.context.browser.new_context(
            viewport={"width": 320, "height": 800}, service_workers="block")
        self.addCleanup(context.close)
        context.add_cookies(self.member.context.cookies())
        self.use_page(context.new_page())

    def use_page(self, page):
        self.page = page
        self.page.set_default_timeout(10000)
        self.path = f"{APP}/account/import?household={self.home}"
        self.rows = self.page.get_by_role("list", name="Review entries").get_by_role("listitem")
        self.file = self.page.get_by_label("PDF file", exact=True)
        self.confirm = button(self.page, "Confirm import")
        self.cancel = button(self.page, "Cancel review")

    def snapshot_now(self):
        return self.snapshot(self.owner, self.scope | APRIL)

    def open(self):
        response = self.page.goto(self.path)
        self.assertEqual(response.status, 200, "Expected the protected PDF review page")
        self.assertIn("no-store", response.headers.get("cache-control", ""))
        self.assertTrue(self.page.url == self.path, "Unexpected review destination")
        expect(self.file).to_be_visible()

    def load(self, name, count, kind="Bank statement"):
        self.open()
        self.page.get_by_label("Document type", exact=True).select_option(label=kind)
        self.file.set_input_files(self.files / (name + ".pdf"))
        expect(self.rows).to_have_count(count)
        self.assertTrue(self.page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

    def field(self, index, label):
        return self.rows.nth(index).get_by_label(label, exact=True)

    def include(self, index, classification):
        label = "Income type" if classification in ("Salary", "Extra income") else "Category"
        self.field(index, label).select_option(label=classification)
        self.field(index, "Include").check()

    def skipped(self, index, exact=False):
        row = self.rows.nth(index)
        expect(row).to_contain_text("Already imported" if exact else "Possible match")
        expect(self.field(index, "Include")).not_to_be_checked()
        if exact:
            expect(self.field(index, "Include")).to_be_disabled()
            expect(row.get_by_label("Record as distinct")).to_have_count(0)
        else:
            expect(self.field(index, "Record as distinct")).not_to_be_checked()

    def finish(self, saved, skipped, cash_cents):
        with self.page.expect_response(APP + CONFIRM) as pending:
            self.confirm.click()
        reply = pending.value
        self.assertEqual(reply.status, 200)
        request = reply.request.post_data_json
        self.assertTrue(reviewed_only(request))
        self.assertTrue(reply.json() == {"requestId": request["requestId"],
                                         "saved": saved, "skipped": skipped})
        expect(self.rows).to_have_count(0)
        expect(self.page.get_by_role("status").filter(
            has_text=re.compile(rf"\b{saved} saved\b.*\b{skipped} skipped\b", re.I))).to_be_visible()
        snapshot = self.snapshot_now()
        self.assertTrue(snapshot["cashCents"] == str(cash_cents), "Unexpected confirmed cash")
        return snapshot["statement"]

    def receipt(self):
        self.load("receipt", 1, "Receipt")
        expect(self.field(0, "Payee")).to_have_value("Market")
        expect(self.field(0, "Date")).to_have_value("2024-04-01")
        expect(self.field(0, "Amount (USD)")).to_have_value("25.05")
        expect(self.rows.first).to_contain_text("Debit")

    def statement(self):
        self.load("statement", 3)
        for i, (name, day, direction, amount) in enumerate([
            ("Market", "01", "Debit", "25.05"), ("Payroll", "05", "Credit", "2000.00"),
            ("Bus", "10", "Debit", "40.00")
        ]):
            expect(self.rows.nth(i)).to_contain_text(direction)
            expect(self.rows.nth(i)).to_contain_text("Page 2" if i == 2 else "Page 1")
            expect(self.field(i, "Payee" if direction == "Debit" else "Description")).to_have_value(name)
            expect(self.field(i, "Amount (USD)")).to_have_value(amount)
            expect(self.field(i, "Date")).to_have_value("2024-04-" + day)

    def test_manual_match_preview_cancel_select_and_reload(self):
        self.expense(self.owner, self.home)
        before = self.snapshot_now()
        self.statement()
        self.skipped(0)
        self.assertTrue(self.snapshot_now() == before)
        self.cancel.click()
        expect(self.rows).to_have_count(0)
        self.assertTrue(self.snapshot_now() == before)
        self.statement()
        self.skipped(0)
        self.include(1, "Salary")
        self.include(2, "Transport")
        expect(self.page.get_by_text(re.compile(r"\+?\$1,960\.00")).first).to_be_visible()
        result = self.finish(2, 1, 193495)
        self.assertTrue(result["expensesCents"] == "6505" and result["salaryCents"] == "200000")
        self.assertTrue([r["category"] for r in result["rows"] if r["kind"] == "expense"]
                        == ["Groceries", "Transport"])
        self.page.reload()
        self.statement()
        self.skipped(0)
        self.skipped(1, exact=True)
        self.skipped(2, exact=True)
        expect(self.confirm).to_be_disabled()
        self.assertTrue(self.snapshot_now()["statement"] == result)

    def test_receipt_before_statement_uses_final_paid_total_once(self):
        before = self.snapshot_now()
        self.receipt()
        self.cancel.click()
        expect(self.file).to_have_value("")
        expect(self.rows).to_have_count(0)
        self.assertTrue(self.snapshot_now() == before)
        self.receipt()
        self.include(0, "Groceries")
        result = self.finish(1, 0, -2505)
        self.assertEqual(len(result["rows"]), 1)
        self.statement()
        self.skipped(0)
        self.include(1, "Salary")
        self.include(2, "Transport")
        result = self.finish(2, 1, 193495)
        self.assertEqual(len(result["rows"]), 3)

    def test_statement_before_receipt_and_different_overlapping_statement(self):
        self.statement()
        self.include(0, "Groceries")
        self.include(1, "Salary")
        self.include(2, "Transport")
        before = self.finish(3, 0, 193495)
        self.receipt()
        self.skipped(0)
        expect(self.confirm).to_be_disabled()
        self.cancel.click()
        self.load("overlap", 3)
        self.skipped(0)
        self.skipped(1)
        self.include(2, "Extra income")
        result = self.finish(1, 2, 208495)
        self.assertTrue(result["salaryCents"] == before["salaryCents"] == "200000")
        self.assertTrue(result["extraCents"] == "15000" and len(result["rows"]) == 4)

    def test_unreadable_amount_needs_correction_and_unsupported_credits_stay_out(self):
        self.load("row-issues", 14)
        expect(self.field(2, "Amount (USD)")).to_have_attribute("aria-invalid", "true")
        expect(self.rows.nth(2)).to_contain_text(re.compile("invalid|unreadable|correct|enter", re.I))
        expect(self.field(2, "Include")).not_to_be_checked()
        for index in (11, 12):
            expect(self.field(index, "Include")).to_be_disabled()
            expect(self.rows.nth(index)).to_contain_text(re.compile("unsupported|excluded", re.I))
        self.field(2, "Amount (USD)").fill("8.50")
        self.include(2, "Other")
        result = self.finish(1, 13, -850)
        self.assertEqual(len(result["rows"]), 1)
        self.load("ambiguous-total", 1, "Receipt")
        expect(self.confirm).to_be_disabled()
        self.field(0, "Amount (USD)").fill("25.05")
        self.include(0, "Groceries")
        self.finish(1, 0, -3355)

    def test_identical_purchases_require_two_explicit_decisions(self):
        self.load("identical", 2)
        for index in (0, 1):
            self.skipped(index)
            self.field(index, "Record as distinct").check()
            self.include(index, "Groceries")
        result = self.finish(2, 0, -5010)
        self.assertEqual(len({row["id"] for row in result["rows"]}), 2)
        self.load("identical", 2)
        self.skipped(0, exact=True)
        self.skipped(1, exact=True)

    def test_twenty_rows_lost_confirmation_and_unchanged_retry(self):
        self.expense(self.owner, self.home)
        purchase(self.owner, self.home, "Transport", "40", "Bus", "10")
        self.load("rows-20", 20)
        self.skipped(0)
        self.skipped(3)
        self.include(1, "Salary")
        self.include(2, "Extra income")
        for index in range(4, 18):
            self.include(index, "Other")
        for index in (18, 19):
            expect(self.field(index, "Include")).to_be_disabled()
        requests = []

        def intercept(route):
            requests.append(route.request.post_data_buffer)
            if len(requests) == 1:
                result = route.fetch(max_redirects=0)
                route.abort()
                self.assertEqual(result.status, 200)
            else:
                route.continue_()

        self.page.route(APP + CONFIRM, intercept)
        self.confirm.click()
        retry = button(self.page, "Retry")
        expect(retry).to_be_enabled()
        before = self.snapshot_now()
        self.assertEqual(len(before["statement"]["rows"]), 18)
        with self.page.expect_response(APP + CONFIRM) as response:
            retry.click()
        self.assertEqual(response.value.status, 200)
        receipt = response.value.json()
        self.assertTrue(receipt["saved"] == 16 and receipt["skipped"] == 4)
        self.assertTrue(len(requests) == 2 and requests[0] == requests[1])
        self.page.reload()
        self.assertTrue(self.snapshot_now() == before)
        self.assertTrue(before["cashCents"] == "197995")

    def test_rejected_files_leave_no_entries_or_pending_selection(self):
        before = self.snapshot_now()
        self.open()
        for name in ("locked", "encrypted-empty-password", "image-only", "malformed",
                     "oversized", "pages-51", "rows-501", "eur-in-usd-statement", "missing-column"):
            with self.subTest(fixture=name):
                encrypted = name in ("locked", "encrypted-empty-password")
                self.page.get_by_label("Document type", exact=True).select_option(
                    label="Receipt" if encrypted else "Bank statement")
                self.file.set_input_files(self.files / (name + ".pdf"))
                alert = self.page.get_by_role("main").get_by_role("alert")
                expect(alert).to_be_visible()
                if encrypted:
                    expect(alert).to_contain_text("Encrypted")
                if name == "eur-in-usd-statement":
                    # Spec 003: the message names both currencies.
                    expect(alert).to_contain_text("This document is in EUR.")
                    expect(alert).to_contain_text("uses USD.")
                expect(self.rows).to_have_count(0)
                expect(self.file).to_have_value("")
                expect(self.file).to_be_enabled()
                self.assertTrue(self.snapshot_now() == before)
                self.page.reload()

    def test_match_recheck_after_edits_and_concurrent_purchase(self):
        self.receipt()
        self.include(0, "Groceries")
        expect(self.confirm).to_be_enabled()
        self.expense(self.owner, self.home)
        self.skipped(0)
        self.field(0, "Record as distinct").check()
        self.include(0, "Groceries")
        with self.page.expect_response(APP + MATCH):
            self.field(0, "Amount (USD)").fill("8.50")
        expect(self.field(0, "Record as distinct")).to_have_count(0)
        expect(self.field(0, "Include")).not_to_be_checked()
        self.field(0, "Amount (USD)").fill("25.05")
        self.skipped(0)
        self.cancel.click()
        self.assertTrue(self.snapshot_now()["cashCents"] == "-2505")

    def test_inclusive_limits_keep_the_last_entry(self):
        before = self.snapshot_now()
        for name, count, kind, amount in [
            ("bytes-10mib", 1, "Receipt", "25.05"),
            ("pages-50", 50, "Bank statement", "50.00"),
            ("rows-500", 500, "Bank statement", "500.00"),
        ]:
            with self.subTest(fixture=name):
                with self.page.expect_response(APP + MATCH, timeout=30000) as matched:
                    self.load(name, count, kind)
                self.assertEqual(matched.value.status, 200)
                self.assertEqual(len(matched.value.json()["results"]), count)
                expect(self.field(count - 1, "Amount (USD)")).to_have_value(amount)
                self.cancel.click()
                expect(self.rows).to_have_count(0)
                self.assertTrue(self.snapshot_now() == before)

    def test_cancel_during_worker_startup_discards_late_results(self):
        self.check_stalled_worker(cancel=True)

    def test_stalled_worker_stops_at_time_limit(self):
        self.check_stalled_worker(cancel=False)

    def check_stalled_worker(self, cancel):
        # Hold worker replies to make cancellation independent of host speed.
        self.page.add_init_script("""{
          const NativeWorker = window.Worker;
          window.Worker = class extends NativeWorker {
            constructor(...args) {
              super(...args);
              this.addEventListener('message', event => event.stopImmediatePropagation());
            }
          };
        }""")
        traffic = ReviewTraffic(self.page, self.shared)
        before = self.snapshot_now()
        self.open()
        self.page.get_by_label("Document type", exact=True).select_option(label="Bank statement")
        with self.page.expect_worker(timeout=10000) as opened:
            self.file.set_input_files(self.files / "rows-500.pdf")
        with opened.value.expect_event("close", timeout=35000):
            if cancel:
                self.cancel.click()
            else:
                expect(self.page.get_by_role("main").get_by_role("alert")).to_contain_text(
                    "30 seconds", timeout=35000)

        expect(self.file).to_have_value("")
        expect(self.rows).to_have_count(0)
        self.assertTrue(traffic.workers == traffic.closed > 0)
        self.assertEqual(traffic.matches + traffic.confirms, 0)
        self.assertFalse(traffic.failures)
        self.assertTrue(self.snapshot_now() == before)

    def test_new_household_and_back_navigation_discard_private_review(self):
        fixture_sql("insert into household_members(household_id,user_id) values (:'home',:'member');",
                    home=self.other, member=self.member_id)
        self.receipt()
        self.include(0, "Groceries")
        self.page.goto(f"{APP}/account/import?household={self.other}")
        expect(self.file).to_be_visible()
        expect(self.rows).to_have_count(0)
        expect(self.file).to_have_value("")
        self.page.go_back()
        expect(self.file).to_be_visible()
        expect(self.rows).to_have_count(0)
        expect(self.file).to_have_value("")
        for home in (self.home, self.other):
            snapshot = self.snapshot(self.owner, self.scope | APRIL | {"household": home})
            self.assertFalse(snapshot["statement"]["rows"])

    def test_revocation_clears_review_and_rejects_delayed_confirmation(self):
        self.receipt()
        self.include(0, "Groceries")
        # Capture the pending command before it reaches Next, then remove access.
        def deliver_after_removal(route):
            self.remove_member()
            route.continue_()

        self.page.route(APP + CONFIRM, deliver_after_removal, times=1)
        with self.page.expect_response(APP + CONFIRM) as response:
            self.confirm.click()
        self.assertEqual(response.value.status, 403)
        expect(self.rows).to_have_count(0, timeout=5000)
        expect(self.page.locator('input[value="Market"]')).to_have_count(0)
        expect(self.confirm).to_have_count(0)
        self.assertFalse(self.snapshot_now()["statement"]["rows"])

    def test_revocation_without_a_save_discards_preview(self):
        self.statement()
        self.remove_member()
        expect(self.rows).to_have_count(0, timeout=5000)
        expect(self.confirm).to_have_count(0)
        self.assertFalse(self.snapshot_now()["statement"]["rows"])

    def test_sign_out_in_another_tab_clears_the_preview(self):
        # Sign out a separate test account, keeping the shared test sessions intact.
        context = self.member.context.browser.new_context()
        self.addCleanup(context.close)
        tab = context.new_page()
        email = f"review-{uid()}@example.test"
        sign_in(tab, email)
        share_fixture(self.home, email)
        self.use_page(context.new_page())
        self.receipt()
        entries = self.page.get_by_role("list", name="Review entries", include_hidden=True)
        expect(entries).to_be_visible()
        with tab.expect_response(APP + "/auth/session") as response:
            button(tab, "Sign out").click()
        self.assertEqual(response.value.status, 204)
        expect(entries).to_have_count(0, timeout=5000)
        self.page.reload()
        expect(self.page).to_have_url(APP + "/auth")
        self.assertFalse(self.snapshot_now()["statement"]["rows"])

    def test_worker_requests_and_browser_storage_keep_unselected_data_private(self):
        self.open()
        before = storage(self.page)
        self.assertFalse(before["databases"] or before["caches"])
        traffic = ReviewTraffic(self.page, self.shared)
        self.page.get_by_label("Document type", exact=True).select_option(label="Bank statement")
        self.file.set_input_files(self.files / "statement.pdf")
        expect(self.rows).to_have_count(3)
        self.include(1, "Salary")
        self.assertTrue(traffic.matches > 0 and traffic.confirms == 0)
        self.assertTrue(traffic.workers == traffic.closed > 0, "Worker survived extraction")
        self.assertTrue(storage(self.page) == before, "Review persisted before confirmation")
        self.assertFalse(traffic.failures)
        with self.page.expect_request(APP + CONFIRM) as sent:
            self.finish(1, 2, 200000)
        body = sent.value.post_data_json
        self.assertTrue(len(body["rows"]) == 1 and body["rows"][0]["kind"] == "salary")
        # Compare fields directly. Random UUIDs and tokens can contain any short digit sequence.
        self.assertTrue(body["rows"][0]["cents"] == "200000")
        self.assertTrue(body["rows"][0].get("description") == "Payroll")
        self.assertFalse(contains(str(body), ("Market", "Bus")))
        self.assertEqual(traffic.confirms, 1)
        self.assertTrue(traffic.workers == traffic.closed > 0)
        self.assertFalse(traffic.failures)
        self.assertTrue(storage(self.page) == before, "Review persisted after confirmation")

    def test_storage_and_network_observer_on_existing_account(self):
        # A live control for the instrumentation even before the import page lands.
        traffic = ReviewTraffic(self.page, self.shared)
        url = f"{APP}/account?household={self.home}&month=2024-04"
        with self.page.expect_request(APP + "/account/snapshot"):
            self.page.goto(url)
        cash(self.page, "$0.00")
        initial = storage(self.page)
        self.assertFalse(traffic.failures)
        self.assertFalse(initial["databases"] or initial["caches"])
        self.assertTrue(storage(self.page) == initial)
        self.assertTrue(contains("Synthetic%20bank%20statement", RAW))
        self.assertFalse(reviewed_only({"fileName": "statement.pdf"}))
        # Verify the observer flags a leak without sending anything over the network.
        body = self.shared | {"candidates": [{"rawText": "%PDF-1.6 Market"}]}
        traffic.request(SimpleNamespace(url=APP + MATCH, headers={}, method="POST",
                        post_data_buffer=json.dumps(body).encode(), post_data_json=body))
        self.assertEqual(traffic.failures, {
            "document bytes or raw fields", "unconfirmed details", "candidate fields",
        })


if __name__ == "__main__":
    unittest.main(verbosity=2)
