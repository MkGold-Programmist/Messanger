"""Small, bounded summaries for signed GitHub webhook payloads."""
from urllib.parse import urlsplit


def github_summary(event, payload):
    if not isinstance(payload, dict):
        raise ValueError('Expected an object')
    repository = payload.get('repository') or {}
    if not isinstance(repository, dict):
        raise ValueError('Invalid repository')
    event_key = {'pull_request': 'pull_request', 'workflow_run': 'workflow_run', 'release': 'release'}.get(event)
    if event_key is None:
        return None
    if not isinstance(payload.get(event_key), dict):
        raise ValueError('Invalid event object')
    repo = str(repository.get('full_name', 'GitHub'))[:160]
    if event == 'pull_request':
        item = payload.get('pull_request') or {}
        action = 'merged' if item.get('merged') else str(payload.get('action', 'updated'))
        title = f"PR #{item.get('number', payload.get('number', ''))}: {item.get('title', '')} · {action}"
    elif event == 'workflow_run':
        item = payload.get('workflow_run') or {}
        title = f"CI · {item.get('name', '')} · {item.get('conclusion') or item.get('status', '')}"
    elif event == 'release':
        item = payload.get('release') or {}
        title = f"Release · {item.get('tag_name', '')} · {payload.get('action', '')}"
    else:
        return None
    if not isinstance(item, dict):
        raise ValueError('Invalid event object')
    url = str(item.get('html_url') or '')
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or parsed.hostname != 'github.com' or parsed.username or parsed.password:
        url = ''
    # Prevent event text from generating mass mentions in the chat renderer.
    title = str(title).replace('@', '＠')[:500]
    return f"{repo.replace('@', '＠')}\n{title}\n{url[:1000]}".strip()
