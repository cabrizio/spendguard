"""Spec 003 US2: EUR PDF review in a EUR household (T029).

Reuses the 002 PdfReview fixture, privacy traffic checks and synthetic PDFs.
Run via scripts/run-browser.py with npm run dev:local.
"""
import re
import unittest

from playwright.sync_api import expect

# Import the module, not the class, so unittest.main() does not also collect
# and rerun the USD PdfReview tests.
import pdf_review
from pdf_review import CONFIRM, reviewed_only
from expenses import button
from session import APP
from spending import purchase

NBSP = " "


def eur(text):
    return text.replace(" €", NBSP + "€")


class EurPdfReview(pdf_review.PdfReview):
    currency = "EUR"

    def alert(self):
        return self.page.get_by_role("main").get_by_role("alert")

    def test_layout_hint_names_the_household_style(self):
        self.open()
        hint = self.page.get_by_role("region", name="PDF review")
        expect(hint).to_contain_text("Use a EUR statement with Date, Description, Debit and Credit")
        expect(hint).to_contain_text("01.04.2024 · 1.234,56")
        expect(hint).to_contain_text("a receipt in EUR")

    # US2-1 and US2-2.
    def test_eur_statement_preview_match_and_confirm(self):
        self.expense(self.owner, self.home)
        before = self.snapshot_now()
        self.load("eur-statement", 3)
        for i, (name, day, amount) in enumerate([
            ("Market", "01", "25,05"), ("Payroll", "05", "2000,00"), ("Bus", "10", "40,00")
        ]):
            expect(self.field(i, "Payee" if name != "Payroll" else "Description")).to_have_value(name)
            expect(self.field(i, "Amount (EUR)")).to_have_value(amount)
            expect(self.field(i, "Date")).to_have_value("2024-04-" + day)
        self.skipped(0)
        self.assertTrue(self.snapshot_now() == before)
        self.include(1, "Salary")
        self.include(2, "Transport")
        expect(self.page.get_by_text(eur("+1.960,00 €")).first).to_be_visible()
        with self.page.expect_request(APP + CONFIRM) as sent:
            result = self.finish(2, 1, 193495)
        self.assertEqual(sent.value.post_data_json["currency"], "EUR")
        self.assertTrue(result["expensesCents"] == "6505" and result["salaryCents"] == "200000")

    # US2-3.
    def test_eur_receipt_excludes_subtotal_and_vat(self):
        self.load("eur-receipt", 1, "Receipt")
        expect(self.field(0, "Payee")).to_have_value("Market")
        expect(self.field(0, "Date")).to_have_value("2024-04-01")
        expect(self.field(0, "Amount (EUR)")).to_have_value("25,05")
        self.include(0, "Groceries")
        self.finish(1, 0, -2505)

    # US2-4, US2-5 and US2-7: rejected before preview, nothing saved.
    def test_cross_currency_mixed_unlabeled_and_local_layouts_are_rejected(self):
        before = self.snapshot_now()
        for name, kind, message in [
            ("statement", "Bank statement", "This document is in USD. Maple uses EUR."),
            ("receipt", "Receipt", "This document is in USD. Maple uses EUR."),
            ("eur-mixed-currency", "Bank statement", "This document mixes currencies."),
            ("eur-unlabeled", "Bank statement", "This document doesn’t state a currency."),
            ("eur-local-headers", "Bank statement", "Could not recognize this layout."),
        ]:
            with self.subTest(fixture=name):
                self.open()
                self.page.get_by_label("Document type", exact=True).select_option(label=kind)
                self.file.set_input_files(self.files / (name + ".pdf"))
                expect(self.alert()).to_contain_text(message)
                expect(self.alert().get_by_role("link", name="enter manually")).to_be_visible()
                expect(self.rows).to_have_count(0)
                self.assertTrue(self.snapshot_now() == before)

    # US2-8: a foreign row needs an explicit currency confirmation.
    def test_foreign_row_needs_confirmation_even_after_correction(self):
        self.load("eur-foreign-payment", 3)
        row = self.rows.nth(1)
        expect(row).to_contain_text("Foreign currency transaction")
        expect(self.rows.nth(0)).not_to_contain_text("Foreign currency")
        self.field(1, "Category").select_option(label="Leisure")
        include = self.field(1, "Include")
        confirm = self.field(1, "Amount is in EUR")
        expect(include).to_be_disabled()
        confirm.check()
        expect(include).to_be_enabled()
        # Correcting the amount keeps the confirmation requirement.
        self.field(1, "Amount (EUR)").fill("9,27")
        expect(confirm).not_to_be_checked()
        expect(include).to_be_disabled()
        confirm.check()
        include.check()
        self.include(2, "Transport")
        expect(self.page.get_by_text(eur("-49,27 €")).first).to_be_visible()
        self.finish(2, 1, -4927)

    # SC-003 in euros: 16 eligible rows confirmed twice add exactly 16.
    def test_twenty_eur_rows_confirmed_twice_add_sixteen(self):
        self.expense(self.owner, self.home)
        purchase(self.owner, self.home, "Transport", "40", "Bus", "10")
        self.load("eur-rows-20", 20)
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
        with self.page.expect_response(APP + CONFIRM) as response:
            retry.click()
        receipt = response.value.json()
        self.assertTrue(receipt["saved"] == 16 and receipt["skipped"] == 4)
        self.assertTrue(len(requests) == 2 and requests[0] == requests[1])
        self.assertTrue(self.snapshot_now()["cashCents"] == "197995")

    # SC-004: a confirmation replayed in another currency saves nothing.
    def test_confirmation_in_another_currency_gets_409(self):
        self.load("eur-receipt", 1, "Receipt")
        self.include(0, "Groceries")
        before = self.snapshot_now()
        captured = []

        def forge(route):
            body = route.request.post_data_json
            captured.append(body)
            route.continue_(post_data=body | {"currency": "USD"})

        self.page.route(APP + CONFIRM, forge)
        with self.page.expect_response(APP + CONFIRM) as response:
            self.confirm.click()
        self.assertEqual(response.value.status, 409)
        self.assertTrue(response.value.json().get("code") == "currency")
        self.assertTrue(reviewed_only(captured[0]))
        expect(self.alert()).to_contain_text(
            "This review no longer matches the household’s currency. Start a new review.")
        expect(self.rows).to_have_count(0)
        self.assertTrue(self.snapshot_now() == before)


for name in dir(pdf_review.PdfReview):
    if name.startswith("test"):
        setattr(EurPdfReview, name, None)


if __name__ == "__main__":
    unittest.main(verbosity=2)
