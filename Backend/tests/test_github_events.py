import pytest
from app.github_events import github_summary


def test_bounded_summary_and_unsafe_link():
    result = github_summary('pull_request', {'repository': {'full_name': '@all'}, 'pull_request': {'title': '@all ' * 500, 'html_url': 'javascript:alert(1)'}})
    assert '@all' not in result
    assert 'javascript:' not in result
    assert len(result) < 700


def test_unknown_events_are_ignored():
    assert github_summary('ping', {}) is None


def test_invalid_payload_is_rejected():
    with pytest.raises(ValueError):
        github_summary('pull_request', [])


@pytest.mark.parametrize("event,item,expected", [
    ("workflow_run", {"name": "Tests", "conclusion": "success"}, "CI · Tests · success"),
    ("release", {"tag_name": "v2.0"}, "Release · v2.0"),
])
def test_ci_and_release_events(event, item, expected):
    item["html_url"] = "https://github.com/acme/project/actions/runs/1"
    result = github_summary(event, {event: item})
    assert expected in result
    assert item["html_url"] in result


@pytest.mark.parametrize("payload", [{"pull_request": []}, {"repository": "bad", "pull_request": {}}, {}])
def test_malformed_event_is_rejected(payload):
    with pytest.raises(ValueError):
        github_summary("pull_request", payload)
