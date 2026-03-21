<!-- GSD:project-start source:PROJECT.md -->
## Project

**AI News Analyzer**

한국 뉴스 및 소셜 미디어 감성 분석 플랫폼. 네이버 뉴스, YouTube, Twitter, Instagram, DCInside에서 기사와 댓글을 수집하고, ML 모델(KcBERT/KoELECTRA)로 감성을 분석하며, Streamlit 대시보드로 시각화한다. 기존 news-sentiment-analyzer2(21K줄)를 FSD(Feature-Sliced Design) 아키텍처로 완전 재구조화하는 프로젝트.

**Core Value:** 5개 데이터 소스(뉴스/유튜브/트위터/인스타/커뮤니티)에서 수집한 한국어 콘텐츠의 감성을 분석하여 여론 동향을 한눈에 파악할 수 있어야 한다.

### Constraints

- **기술 스택**: Python 3.9+, Streamlit, SQLAlchemy, Celery, Playwright, HuggingFace — 변경 불가
- **DB 호환성**: 기존 PostgreSQL 테이블명/컬럼명 100% 유지 (운영 데이터 보존)
- **패키지 매니저**: pip + requirements.txt (기존 유지, 추후 poetry/uv 전환 고려)
- **배포**: Docker Compose 기반 자체 호스팅 (192.168.0.5)
- **FSD 레이어 규칙**: app → features → entities → shared (상위→하위만 참조)
<!-- GSD:project-end -->

<!-- GSD:stack-start source:research/STACK.md -->
## Technology Stack

## Context
- Python 3.9+ (existing), **upgrade target: Python 3.12** (current runtime is 3.12.3)
- Fixed libraries: Streamlit, SQLAlchemy, Celery, Playwright, HuggingFace
- PostgreSQL on 192.168.0.5:5433, Redis on 192.168.0.5:6380
- pip + requirements.txt (uv upgrade is a future option, not this refactor)
- `app/` → entrypoints (Streamlit, Celery, CLI)
- `features/` → domain-specific logic (naver, youtube, twitter, instagram, community, analysis, reporting)
- `entities/` → database models and repository abstractions per domain
- `shared/` → cross-cutting utilities (db session, rate limiter, async helpers, config)
## Recommended Stack
### Python Runtime
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Python | 3.12.x | Runtime | Already running 3.12.3 locally. BERTopic 0.17.4 requires >=3.10. Streamlit 1.55.0 requires >=3.10. 3.12 gives ~5% speedup over 3.11 and better GIL isolation for ML workers. Do NOT target 3.9 — that constraint is from the old project and several key libraries have dropped it. |
### Core Framework (Data Layer)
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| SQLAlchemy | 2.0.48 | ORM + query builder | Use **2.0-style** `Mapped[T]` + `mapped_column()` syntax throughout. The existing project uses 1.x-style `Column()` — migrating to 2.0 syntax during the refactor gives IDE completion, runtime type safety, and future-proofs for SQLAlchemy 3.x. |
| psycopg2-binary | 2.9.x | PostgreSQL driver | Keep as-is. psycopg3 (psycopg) is the future but introduces breaking changes; migration risk outweighs benefit for this refactor. |
| python-dotenv | 1.0.x | Env var loading | Minimal, works everywhere (Celery worker, Streamlit, CLI). No change needed. |
# shared/database/base.py
### Core Framework (Dashboard)
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Streamlit | 1.55.0 | Dashboard UI | Constrained. Use **`st.Page` + `st.navigation`** API (not the older `pages/` directory). This allows the entrypoint file to act as a shared layout frame and lets page files live in feature directories rather than a flat `pages/` folder. |
| Plotly | 5.x | Charts | Keep as-is. Works well with Streamlit. |
| wordcloud | 1.9.x | Word cloud visualization | Keep as-is. |
### Core Framework (Background Tasks)
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Celery | 5.6.2 | Task queue | Constrained. Keep on 5.x. Use **`include=` with per-domain task modules** rather than a single `tasks.py`. The existing 1,261-line `tasks.py` must be split by domain. |
| Redis (client) | 5.x | Celery broker + result backend | Keep as-is. Redis 5.x client works with the existing `news-prod-redis` container. |
# features/naver/tasks.py
### ML / Analysis Stack
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| transformers | 4.x | HuggingFace model loading | Constrained. KoELECTRA + KcBERT load via `AutoModelForSequenceClassification`. No version change. |
| torch | 2.x | Model inference backend | Constrained. torch 2.x is stable and required by transformers. |
| sentence-transformers | 3.x | KeyBERT + BERTopic embeddings | Required by BERTopic 0.17.4. |
| KeyBERT | 0.9.0 | Keyword extraction | Current PyPI version. Uses sentence-transformers internally; no Java dependency. |
| BERTopic | 0.17.4 | Topic modeling | Current version. Requires Python >=3.10. Verify Docker base image when deploying. |
| bertopic[visualization] | 0.17.4 | Plotly-based topic visualization | Install with extras: `pip install bertopic[visualization]` |
### Web Scraping Stack
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Playwright (Python) | 1.58.0 | Browser automation | Constrained. Current version. Use **sync API** inside Celery tasks (via `asyncio.run()` wrapping the async API) — this is already the pattern in the existing code. |
| playwright-stealth | 1.x | Anti-bot detection bypass | Keep as-is. |
| beautifulsoup4 | 4.x | HTML parsing | Keep as-is. |
| instagrapi | >=2.0.0 | Instagram private API | Keep as-is. Constrained by existing session management. |
### Data Processing
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| pandas | 2.x | DataFrames for dashboard queries | Keep as-is. pandas 2.x is stable; use `.copy()` to avoid SettingWithCopyWarning. |
| fpdf2 | 2.x | PDF report generation | Keep as-is. Used in `features/reporting/`. |
### Testing Stack
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| pytest | 8.x | Test runner | Current stable. Keep existing `pyproject.toml` config: `asyncio_mode = "auto"`, `pythonpath = ["."]`. |
| pytest-asyncio | 0.24.x | Async test support | Required for async crawler/collector tests. |
| pytest-mock | 3.x | Mocking | Keep as-is. Use for mocking Playwright, SQLAlchemy sessions, HuggingFace models. |
### Code Quality Stack
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| ruff | 0.6.x+ | Linting + formatting | Replaces flake8 + black + isort in one tool. Already partially configured in `pyproject.toml` (existing project uses ruff). Orders-of-magnitude faster than alternatives on the 21K LOC codebase. |
| mypy | 1.x | Type checking | Add incrementally — not required for the refactor to succeed, but `Mapped[T]` in SQLAlchemy 2.0 models enables mypy to catch real bugs. Configure with `ignore_missing_imports = true` initially for HuggingFace stubs. |
### Project Structure Tooling
| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| pyproject.toml | — | Single config file | Keep as single source of truth for pytest, ruff, mypy config. Do NOT split into setup.cfg + tox.ini. |
| pip + requirements.txt | — | Dependency management | Constrained. Keep for this refactor. Pin all versions with `pip freeze`. Consider splitting into `requirements/base.txt`, `requirements/ml.txt`, `requirements/dev.txt` to manage the heavy ML deps. |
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
## Installation
# Core runtime
# ML stack (heavy — separate requirements file recommended)
# Dev tooling
# Playwright browser binaries (run once per environment)
## Version Compatibility Matrix
| Python | SQLAlchemy | Streamlit | Celery | BERTopic | Playwright |
|--------|------------|-----------|--------|----------|------------|
| 3.12.x | 2.0.48 ✅ | 1.55.0 ✅ | 5.6.2 ✅ | 0.17.4 ✅ | 1.58.0 ✅ |
| 3.11.x | 2.0.48 ✅ | 1.55.0 ✅ | 5.6.2 ✅ | 0.17.4 ✅ | 1.58.0 ✅ |
| 3.10.x | 2.0.48 ✅ | 1.55.0 ✅ | 5.6.2 ✅ | 0.17.4 ✅ | 1.58.0 ✅ |
| 3.9.x  | 2.0.48 ✅ | 1.55.0 ❌ | 5.6.2 ✅ | 0.17.4 ❌ | 1.58.0 ✅ |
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
<!-- GSD:stack-end -->

<!-- GSD:conventions-start source:CONVENTIONS.md -->
## Conventions

Conventions not yet established. Will populate as patterns emerge during development.
<!-- GSD:conventions-end -->

<!-- GSD:architecture-start source:ARCHITECTURE.md -->
## Architecture

Architecture not yet mapped. Follow existing patterns found in the codebase.
<!-- GSD:architecture-end -->

<!-- GSD:workflow-start source:GSD defaults -->
## GSD Workflow Enforcement

Before using Edit, Write, or other file-changing tools, start work through a GSD command so planning artifacts and execution context stay in sync.

Use these entry points:
- `/gsd:quick` for small fixes, doc updates, and ad-hoc tasks
- `/gsd:debug` for investigation and bug fixing
- `/gsd:execute-phase` for planned phase work

Do not make direct repo edits outside a GSD workflow unless the user explicitly asks to bypass it.
<!-- GSD:workflow-end -->



<!-- GSD:profile-start -->
## Developer Profile

> Profile not yet configured. Run `/gsd:profile-user` to generate your developer profile.
> This section is managed by `generate-claude-profile` -- do not edit manually.
<!-- GSD:profile-end -->
