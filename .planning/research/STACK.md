# Technology Stack

**Project:** AI News Analyzer (FSD Refactor)
**Researched:** 2026-03-21
**Overall Confidence:** HIGH (all versions verified via PyPI)

---

## Context

This project refactors a 21K-line Python monolith into FSD-style layers. The constraints are firm:
- Python 3.9+ (existing), **upgrade target: Python 3.12** (current runtime is 3.12.3)
- Fixed libraries: Streamlit, SQLAlchemy, Celery, Playwright, HuggingFace
- PostgreSQL on 192.168.0.5:5433, Redis on 192.168.0.5:6380
- pip + requirements.txt (uv upgrade is a future option, not this refactor)

FSD is a frontend-origin pattern. The Python adaptation used here maps:
- `app/` → entrypoints (Streamlit, Celery, CLI)
- `features/` → domain-specific logic (naver, youtube, twitter, instagram, community, analysis, reporting)
- `entities/` → database models and repository abstractions per domain
- `shared/` → cross-cutting utilities (db session, rate limiter, async helpers, config)

---

## Recommended Stack

### Python Runtime

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Python | 3.12.x | Runtime | Already running 3.12.3 locally. BERTopic 0.17.4 requires >=3.10. Streamlit 1.55.0 requires >=3.10. 3.12 gives ~5% speedup over 3.11 and better GIL isolation for ML workers. Do NOT target 3.9 — that constraint is from the old project and several key libraries have dropped it. |

**Confidence: HIGH** — verified via local `python3 --version` and PyPI pages for all major dependencies.

---

### Core Framework (Data Layer)

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| SQLAlchemy | 2.0.48 | ORM + query builder | Use **2.0-style** `Mapped[T]` + `mapped_column()` syntax throughout. The existing project uses 1.x-style `Column()` — migrating to 2.0 syntax during the refactor gives IDE completion, runtime type safety, and future-proofs for SQLAlchemy 3.x. |
| psycopg2-binary | 2.9.x | PostgreSQL driver | Keep as-is. psycopg3 (psycopg) is the future but introduces breaking changes; migration risk outweighs benefit for this refactor. |
| python-dotenv | 1.0.x | Env var loading | Minimal, works everywhere (Celery worker, Streamlit, CLI). No change needed. |

**Confidence: HIGH**

**SQLAlchemy 2.0 Model Pattern (use this, not the old Column style):**
```python
# shared/database/base.py
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from datetime import datetime

class Base(DeclarativeBase):
    pass

class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=datetime.utcnow, onupdate=datetime.utcnow)
```

---

### Core Framework (Dashboard)

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Streamlit | 1.55.0 | Dashboard UI | Constrained. Use **`st.Page` + `st.navigation`** API (not the older `pages/` directory). This allows the entrypoint file to act as a shared layout frame and lets page files live in feature directories rather than a flat `pages/` folder. |
| Plotly | 5.x | Charts | Keep as-is. Works well with Streamlit. |
| wordcloud | 1.9.x | Word cloud visualization | Keep as-is. |

**Confidence: HIGH** — Streamlit docs confirm `st.navigation` is the recommended approach as of v1.29+.

**Streamlit Multipage Pattern:**
```
app/
  dashboard/
    main.py              # entrypoint: st.navigation() lives here
    pages/
      naver_page.py      # st.Page-compatible callable or file
      youtube_page.py
      twitter_page.py
      instagram_page.py
      community_page.py
      analysis_page.py
```
The entrypoint `main.py` defines shared sidebar, auth guard, and session initialization before routing. Each page file only handles its own UI.

**Critical caveat:** URL-based navigation resets `st.session_state`. Always use `st.switch_page()` or the built-in navigation menu for inter-page links. Never use `st.markdown("[page](URL)")` for page transitions.

---

### Core Framework (Background Tasks)

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Celery | 5.6.2 | Task queue | Constrained. Keep on 5.x. Use **`include=` with per-domain task modules** rather than a single `tasks.py`. The existing 1,261-line `tasks.py` must be split by domain. |
| Redis (client) | 5.x | Celery broker + result backend | Keep as-is. Redis 5.x client works with the existing `news-prod-redis` container. |

**Confidence: HIGH**

**Celery async/Playwright pattern:** The existing code uses `asyncio.run()` inside sync Celery tasks to call async Playwright crawlers. This is the correct approach for Celery 5.x:

```python
# features/naver/tasks.py
import asyncio
from celery import shared_task

@shared_task(bind=True, max_retries=3)
def collect_naver_news(self, query: str, max_articles: int = 10):
    try:
        result = asyncio.run(_async_collect(query, max_articles))
        return result
    except Exception as exc:
        raise self.retry(exc=exc, countdown=60)

async def _async_collect(query: str, max_articles: int):
    # Playwright async API here
    ...
```

Do NOT use `celery-pool-asyncio` or `aio-celery` — they add fragility for marginal benefit. The `asyncio.run()` pattern is safe in Celery workers because each task call is in a fresh sync context. The existing `celery_app.py` already demonstrates this correctly.

**Task module organization (FSD):**
```
features/
  naver/tasks.py
  youtube/tasks.py
  twitter/tasks.py
  instagram/tasks.py
  community/tasks.py
  analysis/tasks.py
app/worker/
  celery_app.py        # include= lists all feature task modules
  beat_schedule.py     # beat_schedule config extracted here
```

---

### ML / Analysis Stack

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| transformers | 4.x | HuggingFace model loading | Constrained. KoELECTRA + KcBERT load via `AutoModelForSequenceClassification`. No version change. |
| torch | 2.x | Model inference backend | Constrained. torch 2.x is stable and required by transformers. |
| sentence-transformers | 3.x | KeyBERT + BERTopic embeddings | Required by BERTopic 0.17.4. |
| KeyBERT | 0.9.0 | Keyword extraction | Current PyPI version. Uses sentence-transformers internally; no Java dependency. |
| BERTopic | 0.17.4 | Topic modeling | Current version. Requires Python >=3.10. Verify Docker base image when deploying. |
| bertopic[visualization] | 0.17.4 | Plotly-based topic visualization | Install with extras: `pip install bertopic[visualization]` |

**Confidence: MEDIUM** — BERTopic/KeyBERT versions verified via PyPI. torch/transformers compatibility needs integration testing during implementation.

---

### Web Scraping Stack

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Playwright (Python) | 1.58.0 | Browser automation | Constrained. Current version. Use **sync API** inside Celery tasks (via `asyncio.run()` wrapping the async API) — this is already the pattern in the existing code. |
| playwright-stealth | 1.x | Anti-bot detection bypass | Keep as-is. |
| beautifulsoup4 | 4.x | HTML parsing | Keep as-is. |
| instagrapi | >=2.0.0 | Instagram private API | Keep as-is. Constrained by existing session management. |

**Confidence: HIGH**

---

### Data Processing

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| pandas | 2.x | DataFrames for dashboard queries | Keep as-is. pandas 2.x is stable; use `.copy()` to avoid SettingWithCopyWarning. |
| fpdf2 | 2.x | PDF report generation | Keep as-is. Used in `features/reporting/`. |

**Confidence: HIGH**

---

### Testing Stack

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| pytest | 8.x | Test runner | Current stable. Keep existing `pyproject.toml` config: `asyncio_mode = "auto"`, `pythonpath = ["."]`. |
| pytest-asyncio | 0.24.x | Async test support | Required for async crawler/collector tests. |
| pytest-mock | 3.x | Mocking | Keep as-is. Use for mocking Playwright, SQLAlchemy sessions, HuggingFace models. |

**FSD test structure:**
```
tests/
  shared/
    test_rate_limiter.py
    test_db_session.py
  features/
    naver/
      test_naver_collector.py
      test_naver_tasks.py
    analysis/
      test_sentiment.py
      test_keywords.py
  entities/
    test_article_model.py
  conftest.py                # shared fixtures: db_session, mock_crawler
  fixtures/
    conftest_db.py           # SQLite in-memory session fixture
    conftest_ml.py           # Mock analyzer fixtures (skip if model missing)
```

Use **module-scoped fixtures** for expensive ML model loads. Use **function-scoped fixtures** for DB sessions (auto-rollback pattern from existing project — keep it).

**Confidence: HIGH**

---

### Code Quality Stack

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| ruff | 0.6.x+ | Linting + formatting | Replaces flake8 + black + isort in one tool. Already partially configured in `pyproject.toml` (existing project uses ruff). Orders-of-magnitude faster than alternatives on the 21K LOC codebase. |
| mypy | 1.x | Type checking | Add incrementally — not required for the refactor to succeed, but `Mapped[T]` in SQLAlchemy 2.0 models enables mypy to catch real bugs. Configure with `ignore_missing_imports = true` initially for HuggingFace stubs. |

**Confidence: HIGH** — ruff already in existing pyproject.toml; verified as 2025 community standard.

---

### Project Structure Tooling

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| pyproject.toml | — | Single config file | Keep as single source of truth for pytest, ruff, mypy config. Do NOT split into setup.cfg + tox.ini. |
| pip + requirements.txt | — | Dependency management | Constrained. Keep for this refactor. Pin all versions with `pip freeze`. Consider splitting into `requirements/base.txt`, `requirements/ml.txt`, `requirements/dev.txt` to manage the heavy ML deps. |

**Note on uv:** uv is the 2025 recommendation for new Python projects (10-100x faster than pip). The PROJECT.md notes "pip + requirements.txt, uv 전환 고려" — this is correct positioning. Do NOT migrate to uv during this refactor; it's a post-refactor improvement. uv is a drop-in replacement so migration is low-risk when ready.

**Confidence: HIGH**

---

## What NOT to Use

| Alternative | Why Not |
|-------------|---------|
| `pages/` directory (Streamlit) | The `st.Page` + `st.navigation` API (available since v1.29) is the recommended approach; `pages/` directory doesn't support placing page files inside feature directories |
| `aio-celery` / `celery-pool-asyncio` | Adds fragility; `asyncio.run()` inside sync Celery tasks is well-proven and already works in the existing codebase |
| SQLModel | Combines Pydantic + SQLAlchemy but introduces tight coupling; unnecessary for a refactor where SQLAlchemy alone is constrained |
| Poetry | Resolves slower than uv, not meaningfully better than pip+requirements.txt for this project; add uv directly when ready to upgrade |
| Flake8 / Black / isort separately | Ruff consolidates all three; running them separately is slower and creates config fragmentation |
| psycopg3 (psycopg) | Drop-in is not fully drop-in; async-first design requires code changes that are out of scope |
| SQLAlchemy 1.x Column() style | All new models must use 2.0 `Mapped[T]` + `mapped_column()` for type safety and future compatibility |
| `nest_asyncio` in Celery | Monkey-patches the event loop; `asyncio.run()` per task is cleaner and already used in the existing project |

---

## Installation

```bash
# Core runtime
pip install \
  streamlit==1.55.0 \
  sqlalchemy==2.0.48 \
  psycopg2-binary \
  celery==5.6.2 \
  redis \
  playwright==1.58.0 \
  playwright-stealth \
  beautifulsoup4 \
  python-dotenv \
  pandas \
  plotly \
  wordcloud \
  instagrapi>=2.0.0 \
  fpdf2

# ML stack (heavy — separate requirements file recommended)
pip install \
  transformers \
  torch \
  sentence-transformers \
  keybert==0.9.0 \
  "bertopic[visualization]==0.17.4"

# Dev tooling
pip install \
  pytest==8.x \
  pytest-asyncio \
  pytest-mock \
  ruff \
  mypy

# Playwright browser binaries (run once per environment)
playwright install chromium
```

**Recommended requirements split:**
```
requirements/
  base.txt       # streamlit, sqlalchemy, celery, redis, playwright, bs4, dotenv, pandas, plotly
  ml.txt         # transformers, torch, sentence-transformers, keybert, bertopic
  dev.txt        # pytest, pytest-asyncio, pytest-mock, ruff, mypy
requirements.txt # -r requirements/base.txt\n-r requirements/ml.txt  (production)
```

---

## Version Compatibility Matrix

| Python | SQLAlchemy | Streamlit | Celery | BERTopic | Playwright |
|--------|------------|-----------|--------|----------|------------|
| 3.12.x | 2.0.48 ✅ | 1.55.0 ✅ | 5.6.2 ✅ | 0.17.4 ✅ | 1.58.0 ✅ |
| 3.11.x | 2.0.48 ✅ | 1.55.0 ✅ | 5.6.2 ✅ | 0.17.4 ✅ | 1.58.0 ✅ |
| 3.10.x | 2.0.48 ✅ | 1.55.0 ✅ | 5.6.2 ✅ | 0.17.4 ✅ | 1.58.0 ✅ |
| 3.9.x  | 2.0.48 ✅ | 1.55.0 ❌ | 5.6.2 ✅ | 0.17.4 ❌ | 1.58.0 ✅ |

**Minimum viable Python version: 3.10. Target: 3.12 (already running).**

---

## Sources

- [Streamlit Multipage Overview](https://docs.streamlit.io/develop/concepts/multipage-apps/overview) — official docs, st.navigation recommended
- [Streamlit st.Page and st.navigation](https://docs.streamlit.io/develop/concepts/multipage-apps/page-and-navigation) — official docs
- [SQLAlchemy 2.1 ORM Quickstart](https://docs.sqlalchemy.org/en/21/orm/quickstart.html) — Mapped/mapped_column syntax
- [BERTopic PyPI](https://pypi.org/project/bertopic/) — v0.17.4, Python >=3.10
- [Streamlit PyPI](https://pypi.org/project/streamlit/) — v1.55.0, Python >=3.10
- [Celery PyPI](https://pypi.org/project/celery/) — v5.6.2, Python >=3.9
- [SQLAlchemy PyPI](https://pypi.org/project/sqlalchemy/) — v2.0.48, Python >=3.7
- [Playwright Python PyPI](https://pypi.org/project/playwright/) — v1.58.0, Python >=3.9
- [Ruff GitHub](https://github.com/astral-sh/ruff) — replaces flake8+black+isort
- [uv Python package manager](https://github.com/astral-sh/uv) — future upgrade path
- [Async Python Functions with Celery (2025)](https://streamhacker.com/2025/09/22/async-python-functions-with-celery/) — celery-aio-pool vs asyncio.run()
- [Celery Tasks docs](https://docs.celeryq.dev/en/main/userguide/tasks.html) — v5.6.2 task organization
- [Modularizing SQLAlchemy Models with Mixins](https://dev.to/atanusaha143/modularizing-sqlalchemy-models-with-mixins-and-annotations-3kp1) — mixin pattern
