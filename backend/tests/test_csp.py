import pytest
from pydantic import ValidationError

from app import main
from app.config import Settings

DEFAULT_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' data: https://fonts.gstatic.com; "
    "img-src 'self' data: blob: https: http:; "
    "media-src 'self' blob:; "
    "connect-src 'self'; "
    "frame-src https://embed.diagrams.net; "
    "worker-src 'self' blob:; "
    "object-src 'none'; "
    "base-uri 'self'; "
    "form-action 'self'; "
    "frame-ancestors 'none'"
)


def test_policy_is_unchanged_without_extra_script_sources():
    assert main.build_csp(Settings(CSP_EXTRA_SCRIPT_SRC="")) == DEFAULT_CSP


def test_extra_script_sources_are_appended_to_script_src_only():
    settings = Settings(
        CSP_EXTRA_SCRIPT_SRC="https://static.cloudflareinsights.com  https://cdn.example.com/js/"
    )

    csp = main.build_csp(settings)

    assert (
        "script-src 'self' https://static.cloudflareinsights.com https://cdn.example.com/js/;"
        in csp
    )
    assert csp.replace(
        " https://static.cloudflareinsights.com https://cdn.example.com/js/", ""
    ) == DEFAULT_CSP


@pytest.mark.parametrize(
    "value",
    [
        "http://static.cloudflareinsights.com",
        "static.cloudflareinsights.com",
        "'unsafe-inline'",
        "https://a.example.com; script-src *",
        "https://a.example.com,https://b.example.com",
        "https://*.example.com",
        "*",
        "data:",
    ],
)
def test_rejects_values_that_are_not_plain_https_sources(value):
    with pytest.raises(ValidationError):
        Settings(CSP_EXTRA_SCRIPT_SRC=value)
