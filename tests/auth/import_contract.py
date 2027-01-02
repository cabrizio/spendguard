"""T027. Local JSON contracts for a transient match check and a reviewed batch."""
from datetime import date, timedelta
from secrets import token_hex
import unittest

from account_contract import AccountFixture, APRIL, SUMMARY, uid

MATCH = "matches"
CONFIRM = "import/confirm"


def expense(cents="2505"):
    return {"id": uid(), "sourceToken": token_hex(32), "date": "2024-04-01",
            "kind": "expense", "category": "Groceries", "payee": "Market",
            "cents": cents, "distinct": False}


def salary():
    return {"id": uid(), "sourceToken": token_hex(32), "date": "2024-04-05",
            "kind": "salary", "description": "Payroll", "cents": "200000", "distinct": False}


def key(row):
    return {"rowId": uid(), "sourceToken": row["sourceToken"], "date": row["date"],
            "direction": "debit" if row["kind"] == "expense" else "credit", "cents": row["cents"]}


def selection(review, rows, count=None, currency="USD"):
    # Spec 003: the review states the currency it was parsed in.
    return {"requestId": uid(), "revision": review["revision"], "today": review["today"],
            "currency": currency,
            "candidateCount": len(rows) if count is None else count, "rows": rows}


class ImportContract(AccountFixture):
    def setUp(self):
        super().setUp()
        self.start = self.snapshot(self.owner, self.scope | SUMMARY)

    def review(self, rows, statuses, *, member=False, opening=None):
        keys = [key(row) for row in rows]
        page, scope = (self.member, self.shared) if member else (self.owner, self.scope)
        result = self.post(page, MATCH, scope | {"candidates": keys})
        snapshot = self.snapshot(page, scope | SUMMARY)
        self.assertEqual(len(keys), len(statuses))
        expected = {"today": snapshot["today"], "revision": snapshot["revision"],
                    "openingDate": opening, "results": [
                        {"rowId": candidate["rowId"], "status": status}
                        for candidate, status in zip(keys, statuses)]}
        # Disallow private metadata and echoed input even on a successful match.
        self.assertTrue(result == expected, "Unexpected match response")
        return result

    def confirmed(self, command, *, member=False):
        page, scope = (self.member, self.shared) if member else (self.owner, self.scope)
        result = self.post(page, CONFIRM, scope | command)
        count = len(command["rows"])
        self.assertTrue(result == {"requestId": command["requestId"], "saved": count,
                                   "skipped": command["candidateCount"] - count})
        self.assertTrue(type(result["saved"]) is int and type(result["skipped"]) is int)

    def unchanged(self, before=None):
        current = self.snapshot(self.owner, self.scope | SUMMARY)
        self.assertTrue(current == (before or self.start), "Unexpected ledger change")

    def test_matches_guard(self):
        self.check_request_guard(MATCH, {"candidates": [key(expense())]})
        self.unchanged()

    def test_confirmation_guard(self):
        self.check_request_guard(CONFIRM, selection(self.start, [expense()]))
        self.unchanged()

    def test_minimal_keys_only_and_no_cross_household_matches(self):
        self.expense(self.owner, self.other)
        row = expense()
        self.review([row], ["clear"], member=True)
        self.unchanged()
        self.expense(self.owner, self.home)
        credit = salary() | {"date": row["date"], "cents": row["cents"]}
        self.review([row, credit, expense("2506"), expense() | {"date": "2024-04-02"}],
                    ["possible", "clear", "clear", "clear"], member=True)
        self.review([expense("99"), expense("99")], ["possible", "possible"])

    def test_explicit_opening_date_and_stale_preview(self):
        row = salary()
        prior = self.review([row], ["clear"])
        proposal = {"date": "2024-04-03", "cents": "0"}
        preview = self.post(self.owner, "write", self.scope | proposal | {"action": "previewOpening"})
        self.post(self.owner, "write", self.scope | proposal | {
            "action": "setOpening", "requestId": uid(), "expectedVersion": preview["version"],
            "revision": preview["revision"], "today": preview["today"]})
        self.post(self.owner, CONFIRM, self.scope | selection(prior, [row]), 409)
        self.review([row], ["clear"], opening=proposal["date"])

    def test_candidate_key_validation_and_count_boundary(self):
        keys = [key(expense(str(i + 1))) for i in range(501)]
        body = self.scope | {"candidates": keys[:500]}
        result = self.post(self.owner, MATCH, body)
        self.assertTrue(result["results"] == [
            {"rowId": k["rowId"], "status": "clear"} for k in keys[:500]])
        for candidates in [keys, None, [keys[0], keys[1] | {"rowId": keys[0]["rowId"]}]]:
            self.post(self.owner, MATCH, self.scope | {"candidates": candidates}, 400)
        for field in keys[0]:
            missing = {k: v for k, v in keys[0].items() if k != field}
            self.post(self.owner, MATCH, self.scope | {"candidates": [missing]}, 400)
        for patch in [{"direction": "transfer"}, {"cents": 10}, {"cents": "0"},
                      {"cents": "-1"}, {"cents": "1.5"}, {"date": "2024-02-30"},
                      {"sourceToken": "bad"}, {"rowId": ""}, {"description": "private"},
                      {"category": "Groceries"}, {"payee": "private"}, {"id": uid()}]:
            self.post(self.owner, MATCH, self.scope | {"candidates": [keys[0] | patch]}, 400)
        self.unchanged()

    def test_raw_document_fields_rejected_at_every_level(self):
        row = expense()
        for field in ("pdf", "fileName", "rawText", "pageText", "accountNumber", "metadata"):
            extra = {field: "synthetic-only"}
            for route, fields, nested in [
                (MATCH, {"candidates": [key(row)]}, "candidates"),
                (CONFIRM, selection(self.start, [row]), "rows"),
            ]:
                request = self.scope | fields
                self.post(self.owner, route, request | extra, 400)
                self.post(self.owner, route, request | {nested: [fields[nested][0] | extra]}, 400)
        self.unchanged()

    def test_confirmation_count_boundary(self):
        rows = [expense(str(i + 1)) for i in range(501)]
        command = selection(self.start, rows[:500])
        for patch in [{"candidateCount": x} for x in [0, -1, 499, 501, "500", 500.5, True]] + [
            {"rows": []}, {"rows": rows}, {"rows": None}
        ]:
            self.post(self.owner, CONFIRM, self.scope | command | patch, 400)
        self.unchanged()
        self.confirmed(command)
        self.confirmed(command)
        account = self.snapshot(self.owner, self.scope | APRIL)
        self.assertTrue(account["statement"]["expensesCents"] == "125250")

    def test_invalid_last_row_rolls_back_first_row_and_claims(self):
        a, b = salary(), expense()
        command = selection(self.start, [a, b])
        tomorrow = date.fromisoformat(self.start["today"]) + timedelta(days=1)
        for patch in [{"cents": "1000000000"}, {"cents": "-1"}, {"cents": "0"},
                      {"cents": "1.001"}, {"cents": 2505}, {"date": "2024-02-31"},
                      {"date": tomorrow.isoformat()}, {"distinct": "true"}, {"id": "bad"},
                      {"sourceToken": a["sourceToken"]}, {"sourceToken": "not-a-token"},
                      {"payee": " "}, {"category": "Unknown"}, {"kind": "transfer"},
                      {"kind": "refund"}, {"created_by": self.member_id}]:
            self.post(self.owner, CONFIRM, self.scope | command | {"rows": [a, b | patch]}, 400)
        for row in (a, b):
            for field in row.keys() - {"description"}:
                missing = {k: v for k, v in row.items() if k != field}
                self.post(self.owner, CONFIRM, self.scope | command | {"rows": [missing]}, 400)
        for field in command:
            missing = {k: v for k, v in command.items() if k != field}
            self.post(self.owner, CONFIRM, self.scope | missing, 400)
        self.unchanged()
        self.review([a, b], ["clear", "clear"])
        self.confirmed(command)

    def test_new_revision_or_different_day_requires_another_review(self):
        rows = [salary(), expense()]
        command = selection(self.start, rows)
        yesterday = date.fromisoformat(command["today"]) - timedelta(days=1)
        self.post(self.owner, CONFIRM, self.scope | command | {"today": yesterday.isoformat()}, 409)
        self.unchanged()
        self.expense(self.member, self.home)
        self.post(self.owner, CONFIRM, self.scope | command, 409)
        review = self.review(rows, ["clear", "possible"])
        self.post(self.owner, CONFIRM, self.scope | selection(review, rows), 409)
        self.review(rows, ["clear", "possible"])
        self.confirmed(selection(review, [rows[0], rows[1] | {"distinct": True}]))

    def test_replay_precedes_changed_revision_and_exact_claim_cannot_be_overridden(self):
        rows = [salary(), expense()]
        command = selection(self.start, rows, 3)
        self.confirmed(command, member=True)
        after = self.snapshot(self.owner, self.scope | APRIL)
        self.assertTrue(after["cashCents"] == "197495" and len(after["statement"]["rows"]) == 2)
        self.confirmed(command, member=True)
        for patch in [{"rows": rows[::-1]}, {"candidateCount": 2},
                      {"rows": [rows[0], rows[1] | {"payee": "Changed"}]}]:
            self.post(self.member, CONFIRM, self.shared | command | patch, 409)
        self.post(self.owner, CONFIRM, self.scope | command, 409)
        review = self.review(rows, ["imported", "imported"])
        override = rows[0] | {"id": uid(), "distinct": True}
        self.post(self.owner, CONFIRM, self.scope | selection(review, [override]), 409)
        self.assertTrue(self.snapshot(self.owner, self.scope | APRIL) == after)

    def test_review_in_another_currency_saves_nothing(self):
        rows = [salary(), expense()]
        command = selection(self.start, rows, 3, currency="EUR")
        for page, scope in ((self.owner, self.scope), (self.member, self.shared)):
            body = self.post(page, CONFIRM, scope | command, 409)
            self.assertTrue(body == {"error": "conflict", "code": "currency"})
        self.unchanged()
        self.review(rows, ["clear", "clear"])
        for currency in ("GBP", "usd", None):
            self.post(self.owner, CONFIRM, self.scope | command | {"currency": currency}, 400)
        missing = dict(command)
        del missing["currency"]
        self.post(self.owner, CONFIRM, self.scope | missing, 400)
        self.unchanged()
        # The same request in the household's currency saves once and replays.
        command["currency"] = "USD"
        self.confirmed(command, member=True)
        after = self.snapshot(self.owner, self.scope | APRIL)
        self.confirmed(command, member=True)
        self.assertTrue(self.snapshot(self.owner, self.scope | APRIL) == after)
        # A replay in another currency is refused before any claim is read.
        body = self.post(self.member, CONFIRM, self.shared | command | {"currency": "EUR"}, 409)
        self.assertTrue(body.get("code") == "currency")

    def test_revocation_precedes_matches_and_successful_replay(self):
        row = expense()
        command = selection(self.start, [row])
        self.confirmed(command, member=True)
        self.remove_member()
        self.post(self.member, MATCH, self.shared | {"candidates": [key(row)]}, 403)
        self.post(self.member, CONFIRM, self.shared | command, 403)
        self.post(self.member, CONFIRM, self.shared | selection(self.start, [salary()]), 403)
        self.review([row], ["imported"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
