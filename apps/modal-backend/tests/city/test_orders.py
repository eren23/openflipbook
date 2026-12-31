"""The rules that protect the money. All answers are fake: no network."""

import json
import threading
from decimal import Decimal

import httpx
import pytest
from PIL import Image

from city import reader
from city.orders import LimitReached, NoAnswer, Orders, Refused


@pytest.fixture(autouse=True)
def keys(monkeypatch):
    monkeypatch.setenv("FAL_KEY", "test")
    monkeypatch.setenv("OPENROUTER_API_KEY", "test")


class Service:
    """A fake OpenRouter: each call takes the next status, and the real cost comes with the answer."""

    def __init__(self, *statuses, cost="0.07"):
        self.statuses, self.cost, self.calls = list(statuses), cost, 0

    def __call__(self, request):
        self.calls += 1
        status = self.statuses.pop(0) if self.statuses else 200
        if status != 200:
            return httpx.Response(status, text="no")
        usage = {"cost": float(self.cost), "prompt_tokens": 1, "completion_tokens": 1}
        return httpx.Response(
            200, json={"choices": [{"message": {"content": "yes"}}], "usage": usage}
        )


def make(tmp_path, service, limit="1.00"):
    return Orders(tmp_path, limit, httpx.Client(transport=httpx.MockTransport(service)))


def test_the_real_cost_counts_and_a_name_is_sent_once(tmp_path):
    service = Service()
    orders = make(tmp_path, service)
    assert orders.ask("a", "m", "q", reserve_usd="0.5") == "yes"
    assert orders.spent() == Decimal("0.07")
    assert orders.ask("a", "m", "q", reserve_usd="0.5") == "yes" and service.calls == 1


@pytest.mark.parametrize(
    ("provider", "address", "host"),
    [
        ("", "", "openrouter.ai"),
        ("", "https://fal.run/openrouter/router/openai/v1/", "fal.run"),
        ("custom", "http://localhost:11434/v1", "openrouter.ai"),
    ],
)
def test_the_questions_go_to_the_service_of_the_settings(
    tmp_path, monkeypatch, provider, address, host
):
    """A server on this computer has no model that can read a map, so that setting does not count here."""
    monkeypatch.setenv("LLM_PROVIDER", provider)
    monkeypatch.setenv("LLM_BASE_URL", address)
    service, urls = Service(), []

    def listen(request):
        urls.append(request.url)
        return service(request)

    make(tmp_path, listen).ask("a", "m", "q")
    assert urls[0].host == host and urls[0].path.endswith("/v1/chat/completions")
    assert "//" not in urls[0].path


def test_an_order_past_the_limit_is_not_sent(tmp_path):
    service = Service(cost="0.6")
    orders = make(tmp_path, service)
    orders.ask("a", "m", "q", reserve_usd="0.6")
    with pytest.raises(LimitReached):
        orders.ask("b", "m", "q", reserve_usd="0.5")
    assert service.calls == 1 and not (orders.dir / "b.reserve").exists()


def test_a_reserve_without_an_answer_is_never_sent_again(tmp_path):
    service = Service()
    orders = make(tmp_path, service)
    orders.reserve("a", "m", Decimal("0.1"), "test", "x")
    with pytest.raises(NoAnswer):
        orders.ask("a", "m", "q")
    with pytest.raises(NoAnswer):
        orders.order("a", "m", {}, units=1)
    assert service.calls == 0 and orders.spent() == Decimal("0.1")


def test_a_refusal_frees_the_name_and_keeps_a_record(tmp_path):
    orders = make(tmp_path, Service(402))
    with pytest.raises(Refused, match=r"no money left at openrouter\.ai"):
        orders.ask("a", "m", "q")
    assert orders.spent() == 0 and (orders.dir / "a.refused-1").exists()
    assert orders.ask("a", "m", "q") == "yes"


def test_nobody_adds_up_the_orders_while_a_record_is_half_written(tmp_path, monkeypatch):
    """Six questions ran at the same time. One of them read the empty record of another one, and was never sent."""
    orders, write, others, sums = make(tmp_path, Service(200, 429)), json.dump, [], []

    def slow(body, file, **more):
        others.append(threading.Thread(target=lambda: sums.append(orders.spent())))
        others[-1].start()
        others[-1].join(0.2)
        write(body, file, **more)

    monkeypatch.setattr(json, "dump", slow)
    orders.ask("a", "m", "q", reserve_usd="0.5")
    with pytest.raises(Refused):
        orders.ask("b", "m", "q", reserve_usd="0.1")
    for t in others:
        t.join()
    assert len(sums) == len(others) == 4 and orders.spent() == Decimal("0.07")


def test_without_a_key_nothing_is_reserved(tmp_path, monkeypatch):
    monkeypatch.delenv("OPENROUTER_API_KEY")
    orders = make(tmp_path, Service())
    with pytest.raises(Refused, match="OPENROUTER_API_KEY"):
        orders.ask("a", "m", "q")
    assert not list(tmp_path.rglob("*.reserve"))


class Fal:
    """A fake queue of fal: price, order, status, answer, file."""

    def __init__(self, works=True):
        self.ordered, self.works = 0, works

    def __call__(self, request):
        path = request.url.path
        if path.endswith("/pricing"):
            price = {"currency": "USD", "unit": "image", "unit_price": 0.2, **request.url.params}
            return httpx.Response(200, json={"prices": [price]})
        if path == "/m":
            self.ordered += 1
            return httpx.Response(
                200, json={"status_url": "https://q/s", "response_url": "https://q/r"}
            )
        if path == "/s":
            return httpx.Response(200, json={"status": "COMPLETED"})
        if path == "/r" and not self.works:
            return httpx.Response(422, text="no body in this picture")
        if path == "/r":
            return httpx.Response(
                200,
                json={"image": {"url": "https://q/f/a.png"}},
                headers={"x-fal-billable-units": "2"},
            )
        return httpx.Response(200, content=b"png")


class Empty(Fal):
    """A fal account without money: it still gives prices."""

    def __call__(self, request):
        if request.url.path == "/m":
            return httpx.Response(403, text="User is locked. Reason: Exhausted balance.")
        return super().__call__(request)


def test_a_refusal_of_a_picture_names_the_other_account(tmp_path):
    with pytest.raises(Refused, match=r"^fal\.ai did not allow the order\. Check the key and the balance there"):
        make(tmp_path, Empty()).order("a", "m", {}, units=1)


def test_an_order_to_fal_keeps_its_files_and_pays_the_billed_units(tmp_path):
    fal = Fal()
    orders = make(tmp_path, fal)
    body = orders.order("big", "m", {"x": 1}, units=1)
    assert orders.order("big", "m", {"x": 1}, units=1) == body and fal.ordered == 1
    assert (orders.dir / "big" / "a.png").read_bytes() == b"png"
    assert orders.spent() == Decimal("0.4")


def test_the_enlarged_picture_reserves_each_started_megapixel(tmp_path):
    """The service bills them all, so the limit must stop the order before it goes out."""
    fal = Fal()
    Image.new("RGB", (1376, 768)).save(tmp_path / "city.png")
    with pytest.raises(LimitReached):
        reader.enlarge(tmp_path, make(tmp_path, fal, limit="0.30"))
    assert fal.ordered == 0


def test_a_new_run_may_repeat_a_lost_order_and_still_counts_it(tmp_path):
    service = Service(cost="0.07")
    orders = make(tmp_path, service)
    orders.reserve("a", "m", Decimal("0.1"), "test", "x")  # the builder was stopped at this moment
    orders.forget_lost()
    assert orders.ask("a", "m", "q") == "yes"
    assert orders.spent() == Decimal("0.17") and (orders.dir / "a.lost-1").exists()
    orders.forget_lost()  # an answered order is not lost
    assert service.calls == 1 and orders.spent() == Decimal("0.17")


def test_a_job_that_the_service_could_not_do_stays_counted_and_frees_the_name(tmp_path):
    fal = Fal(works=False)
    orders = make(tmp_path, fal)
    with pytest.raises(NoAnswer, match="could not do"):
        orders.order("big", "m", {}, units=1)
    assert orders.spent() == Decimal("0.2")
    fal.works = True
    assert orders.order("big", "m", {}, units=1) and fal.ordered == 2
    assert orders.spent() == Decimal("0.6")
