"""Feature 002 T041. Salary expectations and the forecast through HTTP and two browsers.

Run via scripts/run-browser.py against the local stack with npm run dev:local.

POST /account/write {action: "setExpectation", requestId, month, cents, expectedVersion}
  Owner only. Returns {key: month, requestId, version}. "0" is a saved estimate.

POST /account/snapshot statement views add `forecast`, independent of the selected month:
  current, target            {month, start, end}
  sources                    three {month, start, end, complete, cents}, oldest first
  expectations               {current, next}: {month, cents, version}, cents null when unset
  actuals                    {salaryCents, expensesCents} for the current month through today
  spending, net, salaryDue, spendingLeft, opening, closing
                             {cents, missing}: cents null with ordered reasons when withheld

The Account page shows a "Next month forecast" region with the source months,
target month and closing date, labelled estimates, missing-input guidance and
shortfall text. Only the owner gets "Set expected salary for <Month YYYY>".
"""
from datetime import date
import re
import unittest

from playwright.sync_api import expect

from account_contract import AccountFixture, SUMMARY, known, uid
from session import APP

STATEMENT = {"view": "statement"}
REASONS = ("history", "currentSalary", "nextSalary")


def ok(cents):
    return {"cents": cents, "missing": []}


def gap(*missing):
    return {"cents": None, "missing": list(missing)}


def shift(month, offset):
    year, index = map(int, month.split("-"))
    index += offset - 1
    return f"{year + index // 12:04d}-{index % 12 + 1:02d}"


def label(month):
    return date.fromisoformat(month + "-01").strftime("%B %Y")


def period(month):
    following = date.fromisoformat(shift(month, 1) + "-01")
    end = date.fromordinal(following.toordinal() - 1)
    return {"month": month, "start": month + "-01", "end": end.isoformat()}


def money(cents):
    value = int(cents)
    sign = "-" if value < 0 else ""
    return f"{sign}${abs(value) // 100:,}.{abs(value) % 100:02d}"


def forecast_region(page):
    return page.get_by_role("region", name="Next month forecast", exact=True)


def estimate(region, term, value, timeout=None):
    # A filter's inner locator resolves inside each row, so root it at the page.
    pair = region.locator("dl > div").filter(has=region.page.get_by_text(term, exact=True))
    expect(pair.locator("dd").first).to_have_text(value, timeout=timeout)


class ForecastContract(AccountFixture):
    def setUp(self):
        super().setUp()
        start = self.snapshot(self.owner, self.scope | SUMMARY)
        self.today = start["today"]
        self.month = self.today[:7]
        self.next = shift(self.month, 1)
        self.months = [shift(self.month, n) for n in (-3, -2, -1)]
        # AccountFixture.snapshot checks an explicit statement selection.
        self.current = STATEMENT | {"month": self.month, "page": 1}

    # Fixture writes use the app's own routes so revisions and order apply.
    def purchase(self, page, scope, day, dollars, payee="Market"):
        entry = uid()
        response = page.request.post(
            f"{APP}/expenses/write", headers={"Origin": APP}, max_redirects=0,
            data={"household": scope["household"], "action": "create", "id": entry,
                  "category": "Groceries", "date": day, "amount": dollars, "payee": payee},
        )
        self.assertEqual(response.status, 204)
        return entry

    def pay(self, page, scope, day, kind, cents):
        command = {"action": "createIncome", "requestId": uid(), "id": uid(),
                   "kind": kind, "date": day, "cents": cents}
        self.receipt(page, scope | command, command["id"], 1)

    def open_account(self, day, cents):
        proposal = {"date": day, "cents": cents}
        preview = self.post(self.owner, "write", self.scope | proposal | {"action": "previewOpening"})
        command = {"action": "setOpening", "requestId": uid(),
                   "expectedVersion": preview["version"],
                   "revision": preview["revision"], "today": preview["today"]} | proposal
        self.receipt(self.owner, self.scope | command, self.home, 1)

    def expectation(self, month, cents, version=0, page=None, scope=None, status=200):
        command = {"action": "setExpectation", "requestId": uid(), "month": month,
                   "cents": cents, "expectedVersion": version}
        page, scope = page or self.owner, scope or self.scope
        if status != 200:
            return self.post(page, "write", scope | command, status)
        return self.receipt(page, scope | command, month, version + 1)

    def forecast(self, page=None, scope=None, query=STATEMENT):
        body = self.post(page or self.owner, "snapshot", (scope or self.scope) | query)
        self.assertTrue(body["household"] == self.home)
        result = body["forecast"]
        self.assertTrue(result.keys() == {
            "current", "target", "sources", "expectations", "actuals",
            "spending", "net", "salaryDue", "spendingLeft", "opening", "closing"})
        for output in ("spending", "net", "salaryDue", "spendingLeft", "opening", "closing"):
            value = result[output]
            self.assertTrue(value.keys() == {"cents", "missing"})
            self.assertTrue(list(value["missing"]) == [r for r in REASONS if r in value["missing"]])
            self.assertTrue((value["cents"] is None) == bool(value["missing"]))
            if value["cents"] is not None:
                self.assertRegex(value["cents"], r"^(0|-?[1-9][0-9]*)$")
        return result

    def story(self):
        # Story 3 history before a Story 1 month: $500.00 opening on the 1st,
        # Market $25.05, Salary $2,000.00, Extra $150.00 and Bus $40.00 today.
        # Months before the opening show no statement rows, so keep the IDs.
        self.history = [self.purchase(self.member, self.shared, month + "-01", dollars)
                        for month, dollars in zip(self.months, ("1200.00", "1500.00", "1800.00"))]
        self.open_account(self.month + "-01", "50000")
        self.purchase(self.owner, self.scope, self.today, "25.05")
        self.pay(self.owner, self.scope, self.today, "salary", "200000")
        self.pay(self.member, self.shared, self.today, "extra", "15000")
        self.purchase(self.member, self.shared, self.today, "40.00", "Bus")
        self.expectation(self.month, "200000")
        self.expectation(self.next, "200000")

    # HTTP contracts

    def test_set_expectation_guard(self):
        self.check_request_guard("write", {
            "action": "setExpectation", "requestId": uid(), "month": self.next,
            "cents": "200000", "expectedVersion": 0})
        self.assertTrue(self.forecast()["expectations"]["next"] ==
                        {"month": self.next, "cents": None, "version": 0})

    def test_owner_only_versioned_expectations_including_zero(self):
        before = self.snapshot(self.owner, self.scope | self.current)
        command = {"action": "setExpectation", "requestId": uid(), "month": self.next,
                   "cents": "200000", "expectedVersion": 0}
        self.receipt(self.owner, self.scope | command, self.next, 1)
        self.receipt(self.owner, self.scope | command, self.next, 1)
        self.post(self.owner, "write", self.scope | command | {"cents": "200001"}, 409)
        self.post(self.owner, "write", self.scope | command | {"requestId": uid()}, 409)
        self.expectation(self.next, "0", 1)
        self.expectation(self.next, "1", 1, status=409)
        # Members cannot set a new estimate or replay the owner's request.
        self.expectation(self.next, "1", 2, page=self.member, scope=self.shared, status=403)
        self.post(self.member, "write", self.shared | command, 403)
        after = self.snapshot(self.owner, self.scope | self.current)
        # Expectations change the revision but never the ledger or statement.
        self.assertGreater(int(after["revision"]), int(before["revision"]))
        self.assertTrue(after["cashCents"] == before["cashCents"])
        self.assertTrue(after["statement"] == before["statement"])
        shared = self.forecast(self.member, self.shared)
        self.assertTrue(shared["expectations"] == {
            "current": {"month": self.month, "cents": None, "version": 0},
            "next": {"month": self.next, "cents": "0", "version": 2}})

    def test_invalid_expectations_save_nothing(self):
        valid = {"action": "setExpectation", "requestId": uid(), "month": self.next,
                 "cents": "200000", "expectedVersion": 0}
        for patch in [{"month": "2026-13"}, {"month": self.next + "-01"}, {"month": 202601},
                      {"cents": "-1"}, {"cents": "1.5"}, {"cents": "2000.00"},
                      {"cents": 200000}, {"cents": "1000000000"}, {"cents": None},
                      {"expectedVersion": -1}, {"expectedVersion": "0"},
                      {"id": uid()}, {"amount": "2000.00"}, {"role": "owner"}]:
            with self.subTest(patch=patch):
                self.post(self.owner, "write", self.scope | valid | patch, 400)
        for field in ("requestId", "month", "cents", "expectedVersion"):
            missing = {k: v for k, v in valid.items() if k != field}
            self.post(self.owner, "write", self.scope | missing, 400)
        self.assertTrue(self.forecast()["expectations"]["next"]["version"] == 0)

    def test_omitted_inputs_are_withheld_with_reasons(self):
        empty = self.forecast()
        self.assertTrue(empty["current"] == period(self.month))
        self.assertTrue(empty["target"] == period(self.next))
        self.assertTrue(empty["sources"] == [
            period(m) | {"complete": False, "cents": None} for m in self.months])
        self.assertTrue(empty["actuals"] == {"salaryCents": "0", "expensesCents": "0"})
        self.assertTrue({k: empty[k] for k in ("spending", "net", "salaryDue",
                                               "spendingLeft", "opening", "closing")} == {
            "spending": gap("history"), "net": gap("history", "nextSalary"),
            "salaryDue": gap("currentSalary"), "spendingLeft": gap("history"),
            "opening": gap("history", "currentSalary"),
            "closing": gap("history", "currentSalary", "nextSalary")})
        self.assertTrue("forecast" not in self.snapshot(self.owner, self.scope | SUMMARY))

        # Two complete months: identify the partial one and withhold the average.
        self.purchase(self.owner, self.scope, self.months[0] + "-02", "1200.00")
        self.purchase(self.owner, self.scope, self.months[1] + "-01", "1500.00")
        partial = self.forecast()
        self.assertTrue([(s["complete"], s["cents"]) for s in partial["sources"]] ==
                        [(False, None), (True, "150000"), (True, "0")])
        self.assertTrue(partial["spending"] == gap("history"))
        # Earlier history completes the window. The older month itself never counts.
        self.purchase(self.owner, self.scope, shift(self.month, -4) + "-01", "999.00")
        tracked = self.forecast()
        self.assertTrue([s["complete"] for s in tracked["sources"]] == [True, True, True])
        self.assertTrue(tracked["spending"] == ok("90000"))

    def test_story_figures_shortfall_and_filter_independence(self):
        self.story()
        account = self.snapshot(self.owner, self.scope | self.current)
        self.assertTrue(account["cashCents"] == "258495")
        result = self.forecast()
        self.assertTrue(result["sources"] == [
            period(m) | {"complete": True, "cents": c}
            for m, c in zip(self.months, ("120000", "150000", "180000"))])
        self.assertTrue(result["actuals"] == {"salaryCents": "200000", "expensesCents": "6505"})
        self.assertTrue(result["expectations"] == {
            "current": {"month": self.month, "cents": "200000", "version": 1},
            "next": {"month": self.next, "cents": "200000", "version": 1}})
        outputs = {k: result[k] for k in ("spending", "net", "salaryDue",
                                          "spendingLeft", "opening", "closing")}
        self.assertTrue(outputs == {
            "spending": ok("150000"), "net": ok("50000"), "salaryDue": ok("0"),
            "spendingLeft": ok("143495"), "opening": ok("115000"), "closing": ok("165000")})
        for month in (self.months[0], self.months[2]):
            query = STATEMENT | {"month": month, "page": 1}
            self.assertTrue(self.forecast(query=query) == result)
            self.assertTrue(self.forecast(self.member, self.shared, query) == result)

        self.expectation(self.next, "20000", 1)
        lowered = self.forecast(self.member, self.shared)
        self.assertTrue(lowered["net"] == ok("-130000") and lowered["closing"] == ok("-15000"))
        self.assertTrue(lowered["opening"] == ok("115000"))
        self.assertTrue(self.snapshot(self.member, self.shared | SUMMARY)["cashCents"] == "258495")

    def test_live_correction_and_partial_salary(self):
        self.story()
        query = self.scope | self.current
        previous = known(query, self.snapshot(self.owner, query))
        self.post(self.owner, "snapshot", query | {"known": previous}, 204)

        # The member corrects the latest source month up by $30.00.
        response = self.member.request.post(
            f"{APP}/expenses/write", headers={"Origin": APP}, max_redirects=0,
            data={"household": self.home, "action": "update", "id": self.history[2],
                  "version": 1, "date": self.months[2] + "-01", "amount": "1830.00",
                  "category": "Groceries", "payee": "Market"})
        self.assertEqual(response.status, 204)
        changed = self.post(self.owner, "snapshot", query | {"known": previous})
        self.assertTrue(changed["forecast"]["spending"] == ok("151000"))
        self.assertTrue(changed["cashCents"] == "258495")

        # Raising this month's estimate to $3,200.00 leaves $1,200.00 due. Paying
        # it keeps the opening estimate; $50.00 of extra income raises it.
        self.expectation(self.month, "320000", 1)
        due = self.forecast()
        self.assertTrue(due["salaryDue"] == ok("120000") and due["opening"] == ok("234000"))
        self.pay(self.member, self.shared, self.today, "salary", "120000")
        paid = self.forecast()
        self.assertTrue(paid["salaryDue"] == ok("0") and paid["opening"] == ok("234000"))
        self.pay(self.member, self.shared, self.today, "extra", "5000")
        self.assertTrue(self.forecast()["opening"] == ok("239000"))

    def test_revocation_hides_the_forecast(self):
        self.story()
        self.forecast(self.member, self.shared)
        self.remove_member()
        self.post(self.member, "snapshot", self.shared | STATEMENT, 403)
        self.expectation(self.next, "1", 1, page=self.member, scope=self.shared, status=403)

    # Two browsers

    def account(self, page, month=None):
        url = f"{APP}/account?household={self.home}&month={month or self.month}&page=1"
        self.assertEqual(page.goto(url).status, 200)
        region = forecast_region(page)
        expect(region).to_be_visible()
        return region

    def test_browser_labels_missing_guidance_and_owner_controls(self):
        owner = self.account(self.owner)
        member = self.account(self.member)
        for region in (owner, member):
            for month in self.months:
                expect(region).to_contain_text(label(month))
            expect(region).to_contain_text(label(self.next))
            expect(region).to_contain_text(re.compile(r"incomplete|missing|not enough", re.IGNORECASE))
            expect(region).to_contain_text(re.compile(r"expected salary", re.IGNORECASE))
        set_next = f"Set expected salary for {label(self.next)}"
        expect(owner.get_by_role("button", name=set_next)).to_be_visible()
        expect(member.get_by_role("button", name=re.compile("Set expected salary"))).to_have_count(0)

    def test_browser_live_estimates_and_shortfall(self):
        self.story()
        owner = self.account(self.owner)
        member = self.account(self.member, self.months[0])
        target_end = date.fromisoformat(period(self.next)["end"])
        closing_date = f"{target_end:%B} {target_end.day}, {target_end.year}"
        for region in (owner, member):
            expect(region).to_contain_text(closing_date)
            for month, cents in zip(self.months, ("120000", "150000", "180000")):
                item = region.get_by_role("listitem").filter(has_text=label(month))
                expect(item).to_contain_text(money(cents))
            estimate(region, "Estimated spending", "$1,500.00")
            estimate(region, "Net change", re.compile(r"^\+?\$500\.00$"))
            estimate(region, "Salary still due", "$0.00")
            estimate(region, "Spending still to come", "$1,434.95")
            estimate(region, "Estimated opening balance", "$1,150.00")
            estimate(region, "Estimated closing balance", "$1,650.00")
            expect(region).not_to_contain_text(re.compile(r"shortfall", re.IGNORECASE))

        # The owner lowers next month's salary; the member sees it within five seconds.
        owner.get_by_role("button", name=f"Set expected salary for {label(self.next)}").click()
        dialog = self.owner.get_by_role("dialog")
        dialog.get_by_label("Expected salary (USD)").fill("200.00")
        dialog.get_by_role("button", name="Save expected salary").click()
        expect(dialog).to_have_count(0)
        for region in (owner, member):
            # Shared changes reach the other session within five seconds.
            estimate(region, "Net change", re.compile(r"^[-−]\$1,300\.00$"), timeout=5000)
            estimate(region, "Estimated closing balance", re.compile(r"^[-−]\$150\.00$"))
            expect(region).to_contain_text(re.compile(r"shortfall of \$150\.00", re.IGNORECASE))
        # Cash itself never changes with an estimate.
        total = self.member.get_by_role("region", name="Account total", exact=True)
        expect(total.get_by_text("$2,584.95", exact=True)).to_be_visible()

        # Browsing another statement month leaves the forecast where it is.
        self.member.get_by_role("link", name="Next month").click()
        estimate(forecast_region(self.member), "Estimated spending", "$1,500.00")


if __name__ == "__main__":
    unittest.main(verbosity=2)
