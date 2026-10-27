from shazlo.core.exceptions import ApplicationError


def test_extensions_carry_the_code_and_extra() -> None:
    error = ApplicationError("Out of stock", {"code": "stock_unavailable", "lines": ["a"]})
    assert error.extensions == {
        "code": "stock_unavailable",
        "extra": {"code": "stock_unavailable", "lines": ["a"]},
    }


def test_a_missing_code_falls_back_to_a_generic_one() -> None:
    assert ApplicationError("Something expected").extensions["code"] == "application_error"
